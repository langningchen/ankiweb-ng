import { useState } from "react";
import { createRoot } from "react-dom/client";
import { anki } from "@/core";
import { useCallback } from "react";
import { AddCardsDialog, AddCardsPanel, CardPreviewDialog, CardTypesDialog, EditCurrentDialog, FieldsManagerDialog, NoteTypesDialog } from "./index";

type Mode = "none" | "panel" | "panelFull" | "addDialog" | "edit" | "noteTypes" | "fields" | "cardTypes" | "preview";

async function boot(): Promise<string | null> {
    try {
        await anki.init({ wasmUrl: "/anki_core.wasm", preferredLangs: ["zh-CN"] });
        const profiles = await anki.listProfiles();
        const profile = await anki.openProfile(profiles[0]?.id);
        (window as unknown as { __anki?: unknown }).__anki = anki;
        (window as unknown as { __profileId?: string }).__profileId = profile.id;
        return null;
    } catch (err) {
        return err instanceof Error ? err.message : String(err);
    }
}

function Harness({ defaultNotetypeId }: { defaultNotetypeId: number }) {
    const [mode, setMode] = useState<Mode>("none");
    const [log, setLog] = useState<string[]>([]);
    const [cardId, setCardId] = useState<number | null>(null);
    const [fieldsNotetypeId, setFieldsNotetypeId] = useState<number | null>(null);
    const [cardTypesNotetypeId, setCardTypesNotetypeId] = useState<number | null>(null);
    const [seeding, setSeeding] = useState(false);
    const [copyNoteId, setCopyNoteId] = useState<number | null>(null);
    const push = (line: string) => setLog((lines) => [...lines, line]);
    const previewRender = useCallback(async (_ord: number) => {
        return {
            questionHtml: '<div style="font-size:20px;text-align:center">「勉強」の意味は？</div><div style="text-align:center">[sound:sample.mp3]</div>',
            answerHtml: '<div style="font-size:20px;text-align:center">「勉強」の意味は？<hr id="answer">Study</div><div style="text-align:center">[sound:sample.mp3]</div>',
            css: ".card { font-family: arial; font-size: 20px; text-align: center; color: black; background-color: white; }",
            latexSvg: false,
            isEmpty: false,
        };
    }, []);

    const openCopy = async () => {
        if (seeding) return;
        setSeeding(true);
        try {
            const defaults = await anki.rpc<{ deckId: number; notetypeId: number }>("NotesService", "DefaultsForAdding", {});
            const note = await anki.rpc<Record<string, unknown>>("NotesService", "NewNote", { ntid: defaults.notetypeId });
            const nFields = Array.isArray(note.fields) ? note.fields.length : 2;
            note.id = 0;
            note.fields = Array.from({ length: nFields }, (_, i) => (i === 0 ? "複製テスト" : i === 1 ? "答え" : ""));
            note.tags = ["copy::tag"];
            const added = await anki.rpc<{ noteId: number }>("NotesService", "AddNote", { note, deckId: defaults.deckId });
            setCopyNoteId(added.noteId);
            push("seed-copy:" + added.noteId);
            setMode("panel");
        } catch (err) {
            push("seed-error:" + (err instanceof Error ? err.message : String(err)));
        } finally {
            setSeeding(false);
        }
    };

    const openEdit = async () => {
        if (seeding) return;
        setSeeding(true);
        try {
            let cid = cardId;
            if (cid == null) {
                const defaults = await anki.rpc<{ deckId: number; notetypeId: number }>("NotesService", "DefaultsForAdding", {});
                const note = await anki.rpc<Record<string, unknown>>("NotesService", "NewNote", { ntid: defaults.notetypeId });
                const nFields = Array.isArray(note.fields) ? note.fields.length : 2;
                note.id = 0;
                note.fields = Array.from({ length: nFields }, (_, i) => (i === 0 ? "日本の首都は？" : i === 1 ? "東京" : ""));
                note.tags = ["N2::词汇"];
                const added = await anki.rpc<{ noteId: number }>("NotesService", "AddNote", { note, deckId: defaults.deckId });
                const cards = await anki.rpc<{ cids: number[] }>("NotesService", "CardsOfNote", { nid: added.noteId });
                cid = cards.cids[0];
                setCardId(cid);
                push("seeded-card:" + cid);
            }
            setMode("edit");
        } catch (err) {
            push("seed-error:" + (err instanceof Error ? err.message : String(err)));
        } finally {
            setSeeding(false);
        }
    };

    return (
        <div style={{ padding: 8 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                <button data-testid="open-panel" onClick={() => { setCopyNoteId(null); setMode("panel"); }}>panel</button>
                <button data-testid="open-panel-full" onClick={() => { setCopyNoteId(null); setMode("panelFull"); }}>panel full</button>
                <button data-testid="open-preview" onClick={() => setMode("preview")}>preview</button>
                <button data-testid="open-panel-copy" onClick={() => void openCopy()}>panel copy</button>
                <button data-testid="open-add-dialog" onClick={() => setMode("addDialog")}>add dialog</button>
                <button data-testid="open-edit" onClick={() => void openEdit()}>edit current</button>
                <button data-testid="open-note-types" onClick={() => setMode("noteTypes")}>note types</button>
                <button
                    data-testid="open-fields"
                    onClick={() => {
                        setFieldsNotetypeId(defaultNotetypeId);
                        setMode("fields");
                    }}
                >
                    fields
                </button>
                <button
                    data-testid="open-card-types"
                    onClick={() => {
                        setCardTypesNotetypeId(defaultNotetypeId);
                        setMode("cardTypes");
                    }}
                >
                    card types
                </button>
                <button
                    data-testid="toggle-theme"
                    onClick={() => {
                        const root = document.documentElement;
                        root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
                    }}
                >
                    toggle theme
                </button>
            </div>
            <pre data-testid="log" style={{ fontSize: 11, maxWidth: 900, whiteSpace: "pre-wrap" }}>{log.join("\n")}</pre>

            {mode === "panelFull" ? (
                <div
                    data-testid="harness-panel-full"
                    style={{
                        position: "fixed",
                        inset: 0,
                        zIndex: 50,
                        display: "flex",
                        flexDirection: "column",
                        minHeight: 0,
                        background: "var(--canvas)",
                    }}
                >
                    <AddCardsPanel
                        key="full"
                        onClose={() => setMode("none")}
                        onAdded={(info) => push("added:" + JSON.stringify(info))}
                        onEditNote={(nid) => push("edit-note:" + nid)}
                        onStatus={(message, tone) => push("status:" + tone + ":" + message)}
                    />
                </div>
            ) : null}

            {mode === "panel" ? (
                <div
                    data-testid="harness-panel-frame"
                    style={{
                        position: "fixed",
                        left: 20,
                        top: 20,
                        width: 760,
                        height: 520,
                        display: "flex",
                        flexDirection: "column",
                        background: "#fff",
                        border: "1px solid #9d9d9d",
                        borderRadius: 7,
                        overflow: "hidden",
                        boxShadow: "0 12px 34px rgba(0,0,0,0.26)",
                        zIndex: 50,
                    }}
                >
                    <div
                        style={{
                            flex: "0 0 32px",
                            height: 32,
                            display: "flex",
                            alignItems: "center",
                            padding: "0 10px",
                            background: "#f3f3f3",
                            borderBottom: "1px solid #dedede",
                            fontSize: 12,
                        }}
                    >
                        添加
                    </div>
                    <div style={{ flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column" }}>
                        <AddCardsPanel
                            key={copyNoteId ? `copy-${copyNoteId}` : "plain"}
                            initialCopyNoteId={copyNoteId ?? undefined}
                            onClose={() => setMode("none")}
                            onAdded={(info) => push("added:" + JSON.stringify(info))}
                            onEditNote={(nid) => push("edit-note:" + nid)}
                            onStatus={(message, tone) => push("status:" + tone + ":" + message)}
                        />
                    </div>
                </div>
            ) : null}

            <AddCardsDialog
                open={mode === "addDialog"}
                onClose={() => setMode("none")}
                onAdded={(info) => push("added:" + JSON.stringify(info))}
                onEditNote={(nid) => push("edit-note:" + nid)}
            />

            <EditCurrentDialog
                open={mode === "edit"}
                cardId={cardId}
                onClose={() => setMode("none")}
                onSaved={(note) => push("saved-note:" + JSON.stringify({ id: note.id, fields: note.fields, tags: note.tags }))}
            />

            <NoteTypesDialog
                open={mode === "noteTypes"}
                onClose={() => setMode("none")}
                onChanged={(info) => push("notetypes:" + JSON.stringify(info))}
            />

            <FieldsManagerDialog
                open={mode === "fields"}
                notetypeId={fieldsNotetypeId}
                onClose={() => setMode("none")}
                onSaved={(nt) => push("fields-saved:" + JSON.stringify(nt.fields.map((f) => f.name)))}
            />

            <CardTypesDialog
                open={mode === "cardTypes"}
                notetypeId={cardTypesNotetypeId}
                onClose={() => setMode("none")}
                onSaved={(nt) => push("card-types-saved:" + JSON.stringify({ id: nt.id, templates: nt.templates.map((t) => t.name) }))}
            />

            <CardPreviewDialog
                open={mode === "preview"}
                notetypeName="サンプル"
                templates={[{ name: "卡片 1" }]}
                initialOrd={0}
                renderCard={previewRender}
                onClose={() => setMode("none")}
            />
        </div>
    );
}

const bootError = await boot();
const root = createRoot(document.getElementById("root")!);
if (bootError) {
    root.render(<pre data-testid="boot-error">{bootError}</pre>);
} else {
    let notetypeId = 0;
    try {
        const defaults = await anki.rpc<{ notetypeId: number }>("NotesService", "DefaultsForAdding", {});
        notetypeId = defaults.notetypeId;
    } catch {
        /* ignore */
    }
    root.render(<Harness defaultNotetypeId={notetypeId} />);
}
