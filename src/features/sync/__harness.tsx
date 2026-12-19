/**
 * Real-core integration harness for SyncDialog (not part of the production
 * bundle). Boots the wasm core against the shared browser storage and renders
 * SyncDialog wired to the real AnkiClient, so the full sync flow can be tested
 * through the UI without touching src/app.
 *
 * Open /src/features/sync/__harness.html with the vite dev server.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { anki } from "@/core";
import { SyncDialog } from "./SyncDialog";
import { SyncOverlay } from "./SyncOverlay";
import {
  autoSyncOnOpen,
  openMediaLog,
  subscribeSyncEvents,
  syncAction,
  useSyncRuntime,
} from "./index";
import type { SyncSyncedInfo } from "./types";

const g = globalThis as any;

interface HarnessState {
  status: "booting" | "ready" | "error";
  profileId: string | null;
  error: string | null;
  cards: number;
  decks: string[];
  mediaExists: boolean | null;
}

interface WireDeckNode {
  deckId?: number;
  name?: string;
  newCount?: number;
  learnCount?: number;
  reviewCount?: number;
  children?: WireDeckNode[];
}

const MEDIA_NAME = "_sync_e2e.png";
// 1x1 transparent PNG.
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function pngBytes(): Uint8Array {
  const bin = atob(PNG_BASE64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function countNode(node: WireDeckNode): number {
  return (node.newCount ?? 0) + (node.learnCount ?? 0) + (node.reviewCount ?? 0);
}

/** The wasm DeckTree root (deckId 0) aggregates its children, so only sum top-level decks. */
function sumCards(tree: WireDeckNode | null | undefined): number {
  if (!tree) return 0;
  const top = tree.deckId === 0 ? (tree.children ?? []) : [tree];
  return top.reduce((sum, node) => sum + countNode(node), 0);
}

function deckNames(node: WireDeckNode | null | undefined, out: string[] = []): string[] {
  if (!node) return out;
  if (node.name) out.push(node.name);
  for (const child of node.children ?? []) deckNames(child, out);
  return out;
}

const EMPTY_STATE: HarnessState = {
  status: "booting",
  profileId: null,
  error: null,
  cards: 0,
  decks: [],
  mediaExists: null,
};

function Harness() {
  const [state, setState] = useState<HarnessState>(EMPTY_STATE);
  const [log, setLog] = useState<string[]>([]);
  const [front, setFront] = useState("同步测试问题");
  const [back, setBack] = useState("同步测试答案");
  const [open, setOpen] = useState(false);
  const [closingInfo, setClosingInfo] = useState<string>("");
  const [syncedInfo, setSyncedInfo] = useState<SyncSyncedInfo | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const pushLog = useCallback((line: string) => {
    setLog((lines) => [...lines.slice(-29), line]);
  }, []);

  const refreshSummary = useCallback(
    async (pid?: string | null): Promise<HarnessState> => {
      const profileId = pid ?? stateRef.current.profileId;
      if (!profileId) return stateRef.current;
      try {
        const tree = await anki.rpc<WireDeckNode>("DecksService", "DeckTree", {
          now: Math.floor(Date.now() / 1000),
        });
        const cards = sumCards(tree);
        const decks = deckNames(tree);
        const mediaExists = await anki.fileExists(
          "/anki/profiles/" + profileId + "/collection.media/" + MEDIA_NAME,
        );
        const next: HarnessState = {
          status: "ready",
          profileId,
          error: null,
          cards,
          decks,
          mediaExists,
        };
        setState(next);
        g.__harness = { ...(g.__harness ?? {}), summary: next, profileId };
        return next;
      } catch (err) {
        pushLog("summary error: " + (err instanceof Error ? err.message : String(err)));
        return stateRef.current;
      }
    },
    [pushLog],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await anki.init({ wasmUrl: "/anki_core.wasm", preferredLangs: ["zh-CN"] });
        const profiles = await anki.listProfiles();
        let profile = profiles.length ? profiles[0] : null;
        const opened = await anki.openProfile(profile?.id);
        profile = opened;
        if (cancelled) return;
        g.__anki = anki;
        g.__profileId = opened.id;
        g.__harness = { anki, profileId: opened.id };
        setState({ ...EMPTY_STATE, status: "ready", profileId: opened.id });
        await refreshSummary(opened.id);
        pushLog("core ready, profile=" + opened.id);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!cancelled) setState({ ...EMPTY_STATE, status: "error", error: message });
        pushLog("boot error: " + message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pushLog, refreshSummary]);

  const addBasicNote = useCallback(
    async (frontText: string, backText: string): Promise<void> => {
      const defaults = await anki.rpc<{ deckId?: number; notetypeId?: number }>(
        "NotesService",
        "DefaultsForAdding",
        { homeDeckOfCurrentReviewCard: 0 },
      );
      const note = await anki.rpc<Record<string, unknown>>("NotesService", "NewNote", {
        ntid: defaults.notetypeId,
      });
      note.fields = [frontText, backText];
      note.tags = ["sync-e2e"];
      const res = await anki.rpc<{ noteId?: number }>("NotesService", "AddNote", {
        note,
        deckId: defaults.deckId,
      });
      if (typeof res.noteId === "number") {
        g.__harness = {
          ...(g.__harness ?? {}),
          lastNoteId: res.noteId,
          noteIds: [...(((g.__harness ?? {}).noteIds as number[] | undefined) ?? []), res.noteId],
        };
      }
      pushLog("added note " + String(res.noteId));
    },
    [pushLog],
  );

  const handleAddNote = useCallback(async () => {
    try {
      await addBasicNote(front, back);
      await refreshSummary();
      g.__harness.action = "add-note";
    } catch (err) {
      pushLog("add-note error: " + (err instanceof Error ? err.message : String(err)));
    }
  }, [addBasicNote, back, front, pushLog, refreshSummary]);

  const handleAddMedia = useCallback(async () => {
    try {
      // Add through the core's media service (like the editor does) so the media
      // DB registers the file and the next media sync uploads it.
      const added = await anki.rpc<{ val?: string }>("MediaService", "AddMediaFile", {
        desiredName: MEDIA_NAME,
        data: pngBytes(),
      });
      const name = added && typeof added.val === "string" && added.val ? added.val : MEDIA_NAME;
      await addBasicNote('<img src="' + name + '">', "媒体测试答案");
      await refreshSummary();
      g.__harness.action = "add-media";
    } catch (err) {
      pushLog("add-media error: " + (err instanceof Error ? err.message : String(err)));
    }
  }, [addBasicNote, pushLog, refreshSummary]);

  const handleSummary = useCallback(async () => {
    const next = await refreshSummary();
    g.__harness.action = "summary";
    g.__harness.lastSummary = next;
  }, [refreshSummary]);

  const handleSynced = useCallback(
    async (info: SyncSyncedInfo) => {
      setSyncedInfo(info);
      g.__synced = info;
      pushLog("onSynced " + JSON.stringify(info));
      // Let the reopen settle and report the collection state the UI would show.
      await refreshSummary();
    },
    [pushLog, refreshSummary],
  );

  // Global-flow events (syncAction / auto sync): capture for assertions and
  // refresh the summary after a successful background sync.
  useEffect(() => {
    return subscribeSyncEvents((event) => {
      const record =
        event.type === "started"
          ? { type: event.type, source: event.source }
          : {
              type: event.type,
              source: event.source,
              status: event.result.status,
              message: event.result.message ?? null,
              fullSync: event.result.fullSync === true,
              auth: event.result.auth === true,
            };
      g.__events = [...(g.__events ?? []), record];
      pushLog("event " + record.type + ":" + record.source + (event.type === "started" ? "" : ":" + event.result.status));
      if (event.type === "synced") {
        const info: SyncSyncedInfo = {
          fullSync: event.result.fullSync === true,
          status: event.result.status === "no-changes" ? "no-changes" : "synced",
          ...(event.result.media ? { mediaSynced: event.result.media.synced } : {}),
          ...(event.result.reopened ? { reopened: true } : {}),
        };
        setSyncedInfo(info);
        g.__synced = info;
        void refreshSummary();
      }
    });
  }, [pushLog, refreshSummary]);

  const runtime = useSyncRuntime();
  const profileId = state.profileId;

  return (
    <div style={{ padding: 16, fontFamily: "system-ui, sans-serif", minHeight: "100vh" }}>
      <h1 style={{ fontSize: 16, margin: "0 0 8px" }}>sync harness（真实 wasm 核心 + SyncDialog）</h1>
      <div data-testid="harness-status" data-status={state.status} data-profile={profileId ?? ""}>
        {state.status === "booting" ? "正在初始化核心…" : state.status === "error" ? "初始化失败：" + state.error : "核心就绪，账户：" + profileId}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
        <input
          data-testid="harness-front"
          value={front}
          onChange={(e) => setFront(e.target.value)}
          style={{ width: 150 }}
        />
        <input
          data-testid="harness-back"
          value={back}
          onChange={(e) => setBack(e.target.value)}
          style={{ width: 150 }}
        />
        <button type="button" data-testid="harness-add-note" onClick={() => void handleAddNote()} disabled={state.status !== "ready"}>
          添加卡片
        </button>
        <button type="button" data-testid="harness-add-media" onClick={() => void handleAddMedia()} disabled={state.status !== "ready"}>
          添加带图片卡片
        </button>
        <button type="button" data-testid="harness-refresh" onClick={() => void handleSummary()} disabled={state.status !== "ready"}>
          刷新状态
        </button>
        <button type="button" data-testid="harness-open" onClick={() => setOpen(true)}>
          打开同步窗口
        </button>
        <button
          type="button"
          data-testid="harness-sync-action"
          onClick={() => {
            g.__events = [];
            void syncAction();
          }}
        >
          同步（syncAction）
        </button>
        <button
          type="button"
          data-testid="harness-auto-open"
          onClick={() => {
            g.__events = [];
            void autoSyncOnOpen({ force: true });
          }}
        >
          autoSyncOnOpen
        </button>
        <button type="button" data-testid="harness-media-log" onClick={() => openMediaLog()}>
          媒体日志
        </button>
      </div>
      <div data-testid="harness-runtime" data-phase={runtime.phase} data-syncing={String(runtime.syncing)} style={{ fontSize: 12, margin: "4px 0" }}>
        运行态：phase={runtime.phase}；syncing={String(runtime.syncing)}；message={runtime.message}；prompt={runtime.fullSyncPrompt ?? "-"}；choice={runtime.fullSyncChoice ?? "-"}；mediaLog={runtime.mediaLog.length}
      </div>
      <div
        data-testid="harness-summary"
        data-cards={state.cards}
        data-media={state.mediaExists === null ? "" : String(state.mediaExists)}
        data-decks={state.decks.join("|")}
        style={{ fontSize: 13, margin: "4px 0" }}
      >
        卡片数：{state.cards}；牌组：{state.decks.join(", ") || "（无）"}；媒体文件：{state.mediaExists === null ? "未知" : state.mediaExists ? "存在" : "不存在"}
      </div>
      <div data-testid="harness-synced" data-full={syncedInfo ? String(syncedInfo.fullSync) : ""} style={{ fontSize: 13, margin: "4px 0" }}>
        {syncedInfo ? "onSynced: " + JSON.stringify(syncedInfo) : "onSynced: （尚未调用）"}
      </div>
      {closingInfo ? <div data-testid="harness-closed">{closingInfo}</div> : null}
      <pre data-testid="harness-log" style={{ fontSize: 11, background: "#eee", padding: 8, maxHeight: 160, overflow: "auto" }}>
        {log.join("\n")}
      </pre>
      <SyncDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setClosingInfo("SyncDialog 已关闭");
          g.__syncDialogClosed = true;
        }}
        onSynced={handleSynced}
      />
      <SyncOverlay />
    </div>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(<Harness />);
