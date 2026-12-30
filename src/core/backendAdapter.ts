// Real Anki adapter for the UI shell's CollectionBackend interface (src/app/backend.ts).
// Delegates to the wasm core through the AnkiClient RPC API.
import type { CollectionBackend, DeckBrowserData, DeckCounts, DeckTreeNode, OverviewData, SyncState } from '@/app/backend';
import { DEFAULT_DECK_ID } from '@/app/backend';
import type { AnkiApi, RpcEvent } from './types.ts';

interface WireDeckNode {
  deckId?: number;
  name?: string;
  level?: number;
  collapsed?: boolean;
  filtered?: boolean;
  reviewCount?: number;
  learnCount?: number;
  newCount?: number;
  children?: WireDeckNode[];
}

interface WireDeck {
  id?: number;
  name?: string;
  normal?: {
    description?: string;
    markdownDescription?: boolean;
  };
}

interface WireString {
  val?: string;
}

function countsOf(node: WireDeckNode | null | undefined): DeckCounts {
  return {
    new: node?.newCount ?? 0,
    learn: node?.learnCount ?? 0,
    review: node?.reviewCount ?? 0,
  };
}

// The wasm core's DeckTreeNode.name only carries the leaf segment (e.g. "词汇");
// the UI shell expects the full "::"-joined name (e.g. "日语::JLPT N2::词汇").
function toShellNode(node: WireDeckNode, parentName = '', depth = 0): DeckTreeNode {
  const leaf = node.name ?? '';
  const fullName = parentName && leaf ? parentName + '::' + leaf : leaf;
  const children = (node.children ?? []).map((child) => toShellNode(child, fullName, depth + 1));
  return {
    id: node.deckId ?? 0,
    name: fullName,
    level: node.level && node.level > 0 ? node.level : depth + 1,
    collapsed: !!node.collapsed,
    filtered: !!node.filtered,
    children,
    counts: countsOf(node),
  };
}

interface FoundDeck {
  node: WireDeckNode;
  fullName: string;
}

function findNode(root: WireDeckNode | null | undefined, deckId: number, parentName = ''): FoundDeck | null {
  if (!root) return null;
  const leaf = root.name ?? '';
  const fullName = parentName && leaf ? parentName + '::' + leaf : leaf;
  if (root.deckId === deckId) return { node: root, fullName };
  for (const child of root.children ?? []) {
    const found = findNode(child, deckId, fullName);
    if (found) return found;
  }
  return null;
}

interface OverviewCounts {
  new: number;
  learning: number;
  review: number;
}

function overviewCountsOf(node: WireDeckNode | null | undefined): OverviewCounts {
  return { new: node?.newCount ?? 0, learning: node?.learnCount ?? 0, review: node?.reviewCount ?? 0 };
}

function zeroOverviewCounts(): OverviewCounts {
  return { new: 0, learning: 0, review: 0 };
}

export interface AnkiBackendOptions {
  /** Optional listener for RPC events (e.g. to refresh views after mutations). */
  onRpc?: (event: RpcEvent) => void;
}

/** Creates the real CollectionBackend backed by the wasm Anki core. */
export function createAnkiBackend(client: AnkiApi, options: AnkiBackendOptions = {}): CollectionBackend {
  if (options.onRpc) client.onRpc(options.onRpc);

  // DeckTreeRequest.now is a seconds timestamp (Anki TimestampSecs), not milliseconds.
  async function deckTree(nowSec = Math.floor(Date.now() / 1000)): Promise<WireDeckNode> {
    return await client.rpc<WireDeckNode>('DecksService', 'DeckTree', { now: nowSec });
  }

  const backend: CollectionBackend & { readonly anki: AnkiApi } = {
    id: 'anki-core',
    anki: client,

    async getDeckBrowser(): Promise<DeckBrowserData> {
      const [tree, current, studied] = await Promise.all([
        deckTree(),
        client.rpc<WireDeck>('DecksService', 'GetCurrentDeck', {}),
        client.rpc<WireString>('SchedulerService', 'StudiedToday', {}).catch(() => ({ val: '' })),
      ]);
      // The wasm core returns the synthetic root node (deckId 0, empty name);
      // the UI expects only top-level decks.
      const roots = tree && tree.deckId === 0 ? (tree.children ?? []) : tree ? [tree] : [];
      return {
        decks: roots.map((node) => toShellNode(node)),
        currentDeckId: current && typeof current.id === 'number' && current.id > 0 ? current.id : DEFAULT_DECK_ID,
        // FTL wraps placeholders in Unicode bidi isolates; the desktop UI does
        // not show them, so strip them for clean text content and tests.
        studiedToday: (studied?.val ?? '').replace(/[\u2066\u2067\u2068\u2069]/g, ''),
      };
    },

    async getOverview(deckId: number): Promise<OverviewData> {
      const [tree, deck] = await Promise.all([
        deckTree(),
        client.rpc<WireDeck>('DecksService', 'GetDeck', { did: deckId }).catch(() => null),
      ]);
      const found = findNode(tree, deckId);
      if (!found) {
        return {
          deckId,
          deckName: deck?.name ?? '无此牌组',
          filtered: false,
          description: deck?.normal?.description ?? '',
          counts: zeroOverviewCounts(),
          buried: zeroOverviewCounts(),
          hasBuried: false,
        };
      }
      const node = found.node;
      return {
        deckId,
        deckName: found.fullName || deck?.name || '',
        filtered: !!node.filtered,
        // Deck description lives on Deck.Normal.description (fetched via GetDeck).
        description: (deck?.normal?.description ?? '').trim(),
        counts: overviewCountsOf(node),
        buried: zeroOverviewCounts(),
        hasBuried: false,
      };
    },

    async selectDeck(deckId: number): Promise<void> {
      await client.rpc('DecksService', 'SetCurrentDeck', { did: deckId });
    },

    async createDeck(name: string): Promise<number> {
      const trimmed = name.trim();
      if (!trimmed) throw new Error('牌组名称不能为空');
      const template = await client.rpc<Record<string, unknown>>('DecksService', 'NewDeck', {});
      template.name = trimmed;
      const result = await client.rpc<{ id?: number }>('DecksService', 'AddDeck', template);
      return result.id ?? 0;
    },

    async renameDeck(deckId: number, name: string): Promise<void> {
      const trimmed = name.trim();
      if (!trimmed) throw new Error('牌组名称不能为空');
      await client.rpc('DecksService', 'RenameDeck', { deckId, newName: trimmed });
    },

    async deleteDeck(deckId: number): Promise<void> {
      await client.rpc('DecksService', 'RemoveDecks', { dids: [deckId] });
    },

    async setDeckCollapsed(deckId: number, collapsed: boolean): Promise<void> {
      await client.rpc('DecksService', 'SetDeckCollapsed', { deckId, collapsed, scope: 'BROWSER' });
    },

    async reparentDeck(deckId: number, newParentId: number): Promise<void> {
      await client.rpc('DecksService', 'ReparentDecks', { deckIds: [deckId], newParent: newParentId });
    },

    async getSyncState(): Promise<SyncState> {
      return { status: 'idle' };
    },

    async sync(): Promise<SyncState> {
      return {
        status: 'error',
        message: '浏览器环境无法直接连接 AnkiWeb 同步服务器（跨域限制）；请使用导出/导入 .colpkg 备份迁移数据。',
      };
    },
  };
  return backend;
}

export default createAnkiBackend;
