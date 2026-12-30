import { useRef, useState } from "react";
import type { DragEvent, MouseEvent, ReactNode } from "react";
import type { DeckTreeNode } from "@/app/backend";
import { __tEn } from "@/i18n";
import { zhCN } from "@/locales";
import { cn, GearIcon } from "@/ui";

export interface DeckBrowserProps {
    /** Top-level decks of the collection (children of the hidden root). */
    decks: DeckTreeNode[];
    /** Deck highlighted as the current deck (Anki's grey pill row). */
    currentDeckId: number | null;
    /** "今天在 … 学习了 … 张卡片（…）" line, pre-formatted by the backend. */
    studiedToday: string;
    loading?: boolean;
    /** Open the deck (click on the deck name). */
    onOpenDeck: (deckId: number) => void;
    /** Expand/collapse a deck with children. */
    onToggleCollapse: (deckId: number) => void;
    /** Shift+click on a deck name. */
    onSelectDeck?: (deckId: number) => void;
    /** Drag a deck onto another deck (or the top-level drop row) to reparent it. */
    onReparentDeck?: (deckId: number, newParentId: number) => void;
    /** Gear button or right-click on a row; coordinates are viewport-relative. */
    onDeckMenu: (deckId: number, position: { x: number; y: number }) => void;
    /** Bottom bar actions. */
    onGetShared: () => void;
    onCreateDeck: () => void;
    onImportFile: () => void;
    /** Optional status node anchored to the bottom-right corner (e.g. sync state). */
    statusSlot?: ReactNode;
}

interface FlatRow {
    node: DeckTreeNode;
    parent: DeckTreeNode | null;
}

function flatten(decks: DeckTreeNode[], out: FlatRow[] = [], parent: DeckTreeNode | null = null): FlatRow[] {
    for (const node of decks) {
        out.push({ node, parent });
        if (!node.collapsed && node.children.length > 0) {
            flatten(node.children, out, node);
        }
    }
    return out;
}

function countClass(value: number, kind: "new" | "learn" | "review"): string {
    return value > 0 ? `deck-row__count-value is-${kind}` : "deck-row__count-value is-zero";
}

/**
 * Pure presentation of the Anki deck browser: the centred glass table with
 * 牌组 / 未学习 / 学习中 / 待复习 columns, collapse markers, hover pill and gear
 * options button, followed by the "studied today" line. Data comes in via
 * props; wire it to the store in DeckBrowserScreen or to real Anki data.
 */
export function DeckBrowser({
    decks,
    currentDeckId,
    studiedToday,
    loading,
    onOpenDeck,
    onToggleCollapse,
    onSelectDeck,
    onReparentDeck,
    onDeckMenu,
    onGetShared,
    onCreateDeck,
    onImportFile,
    statusSlot,
}: DeckBrowserProps) {
    const rows = flatten(decks);
    const [draggingDeckId, setDraggingDeckId] = useState<number | null>(null);
    const [dragOverDeckId, setDragOverDeckId] = useState<number | null>(null);
    const [dragOverTop, setDragOverTop] = useState(false);
    const draggingDeckIdRef = useRef<number | null>(null);

    const clearDeckDrag = (): void => {
        draggingDeckIdRef.current = null;
        setDraggingDeckId(null);
        setDragOverDeckId(null);
        setDragOverTop(false);
    };

    const readDraggedDeckId = (event: DragEvent<HTMLElement>): number | null => {
        try {
            const raw =
                event.dataTransfer?.getData("application/x-anki-deck-id") ||
                event.dataTransfer?.getData("text/plain") ||
                "";
            const parsed = Number(raw);
            if (Number.isFinite(parsed) && parsed > 0) return parsed;
        } catch {
            /* dataTransfer may be unavailable */
        }
        return draggingDeckIdRef.current;
    };

    const openMenuFromEvent = (deckId: number, event: MouseEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();
        onDeckMenu(deckId, { x: event.clientX, y: event.clientY });
    };

    return (
        <div className="deck-browser" data-testid="deck-browser">
            <div className="deck-browser__scroll">
                <table className="deck-table" data-testid="deck-table" cellSpacing={0} cellPadding={0}>
                    <caption className="anki-sr-only">牌组列表</caption>
                    <colgroup>
                        <col className="deck-table__col-deck" />
                        <col className="deck-table__col-count" />
                        <col className="deck-table__col-count" />
                        <col className="deck-table__col-count" />
                        <col className="deck-table__col-opts" />
                    </colgroup>
                    <thead>
                        <tr className="deck-table__head">
                            <th className="deck-table__th-deck" scope="col">
                                {__tEn(zhCN.decks.deck, "Deck")}
                            </th>
                            <th className="deck-table__th-count" scope="col">
                                {zhCN.actions.new}
                            </th>
                            <th className="deck-table__th-count" scope="col">
                                {zhCN.actions.learn}
                            </th>
                            <th className="deck-table__th-count" scope="col">
                                {zhCN.actions.review}
                            </th>
                            <th className="deck-table__th-opts" scope="col">
                                <span className="anki-sr-only">{zhCN.actions.options}</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            className={cn("deck-table__spacer", "top-level-drag-row", dragOverTop && "is-drag-over")}
                            data-testid="deck-top-level-drop"
                            onDragOver={(e) => {
                                if (draggingDeckIdRef.current === null) return;
                                e.preventDefault();
                                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                if (!dragOverTop) {
                                    setDragOverTop(true);
                                    setDragOverDeckId(null);
                                }
                            }}
                            onDragLeave={() => setDragOverTop(false)}
                            onDrop={(e) => {
                                e.preventDefault();
                                const sourceId = readDraggedDeckId(e);
                                if (sourceId !== null && sourceId !== 0) onReparentDeck?.(sourceId, 0);
                                clearDeckDrag();
                            }}
                        >
                            <td colSpan={5} />
                        </tr>
                        {rows.map(({ node }) => {
                            const isCurrent = node.id === currentDeckId;
                            const hasChildren = node.children.length > 0;
                            return (
                                <tr
                                    key={node.id}
                                    className={cn(
                                        "deck-row",
                                        isCurrent && "is-current",
                                        draggingDeckId === node.id && "is-dragging",
                                        dragOverDeckId === node.id && "drag-hover is-drag-over",
                                    )}
                                    data-deck-id={node.id}
                                    data-testid={`deck-row-${node.id}`}
                                    draggable={onReparentDeck !== undefined}
                                    onDragStart={(e) => {
                                        if (onReparentDeck === undefined) return;
                                        draggingDeckIdRef.current = node.id;
                                        setDraggingDeckId(node.id);
                                        setDragOverDeckId(null);
                                        setDragOverTop(false);
                                        try {
                                            e.dataTransfer?.setData("application/x-anki-deck-id", String(node.id));
                                            e.dataTransfer?.setData("text/plain", String(node.id));
                                            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                                        } catch {
                                            /* ignore */
                                        }
                                    }}
                                    onDragEnd={() => clearDeckDrag()}
                                    onDragOver={(e) => {
                                        const draggedId = draggingDeckIdRef.current;
                                        if (draggedId === null || draggedId === node.id) return;
                                        e.preventDefault();
                                        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                        if (dragOverDeckId !== node.id) {
                                            setDragOverDeckId(node.id);
                                            setDragOverTop(false);
                                        }
                                    }}
                                    onDragLeave={(e) => {
                                        const related = e.relatedTarget as Node | null;
                                        if (related && e.currentTarget.contains(related)) return;
                                        if (dragOverDeckId === node.id) setDragOverDeckId(null);
                                    }}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        const sourceId = readDraggedDeckId(e);
                                        if (sourceId !== null && sourceId !== node.id) onReparentDeck?.(sourceId, node.id);
                                        clearDeckDrag();
                                    }}
                                    onContextMenu={(e) => openMenuFromEvent(node.id, e)}
                                >
                                    <td className="deck-row__deck">
                                        <span
                                            className="deck-row__indent"
                                            style={{ width: (node.level - 1) * 22 }}
                                            aria-hidden="true"
                                        />
                                        {hasChildren ? (
                                            <button
                                                type="button"
                                                className="deck-row__collapse"
                                                data-testid={`deck-collapse-${node.id}`}
                                                aria-expanded={!node.collapsed}
                                                aria-label={`${node.collapsed ? "展开" : "折叠"} ${node.name}`}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onToggleCollapse(node.id);
                                                }}
                                            >
                                                {node.collapsed ? "+" : "−"}
                                            </button>
                                        ) : (
                                            <span className="deck-row__collapse is-empty" aria-hidden="true" />
                                        )}
                                        <a
                                            href="#"
                                            className={cn("deck-row__name", node.filtered && "is-filtered")}
                                            data-testid={`deck-link-${node.id}`}
                                            title={node.name}
                                            onClick={(e) => {
                                                e.preventDefault();
                                                if (e.shiftKey) {
                                                    onSelectDeck?.(node.id);
                                                    return;
                                                }
                                                onOpenDeck(node.id);
                                            }}
                                        >
                                            {node.name.split("::").filter(Boolean).pop() ?? node.name}
                                        </a>
                                    </td>
                                    <td className="deck-row__count">
                                        <span className={countClass(node.counts.new, "new")} data-testid={`deck-count-new-${node.id}`}>
                                            {node.counts.new}
                                        </span>
                                    </td>
                                    <td className="deck-row__count">
                                        <span className={countClass(node.counts.learn, "learn")} data-testid={`deck-count-learn-${node.id}`}>
                                            {node.counts.learn}
                                        </span>
                                    </td>
                                    <td className="deck-row__count">
                                        <span className={countClass(node.counts.review, "review")} data-testid={`deck-count-review-${node.id}`}>
                                            {node.counts.review}
                                        </span>
                                    </td>
                                    <td className="deck-row__opts">
                                        <button
                                            type="button"
                                            className="deck-row__gear"
                                            data-testid={`deck-gear-${node.id}`}
                                            aria-label={`${node.name} ${zhCN.actions.options}`}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                const rect = e.currentTarget.getBoundingClientRect();
                                                onDeckMenu(node.id, { x: rect.left, y: rect.bottom + 2 });
                                            }}
                                        >
                                            <GearIcon size={15} />
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>

                {loading && rows.length === 0 ? (
                    <div className="deck-browser__loading" role="status">
                        正在加载…
                    </div>
                ) : null}

                <div className="deck-browser__today" id="studiedToday" data-testid="studied-today">
                    {studiedToday}
                </div>
            </div>

            <div className="deck-browser__bottom" data-testid="deck-browser-bottom">
                <div className="deck-browser__actions">
                    <button type="button" className="pill-btn" data-testid="deck-get-shared" onClick={onGetShared}>
                        {zhCN.actions.getShared}
                    </button>
                    <button type="button" className="pill-btn" data-testid="deck-create" onClick={onCreateDeck}>
                        {zhCN.actions.createDeck}
                    </button>
                    <button
                        type="button"
                        className="pill-btn"
                        data-testid="deck-import"
                        title="快捷键：Ctrl+Shift+I"
                        onClick={onImportFile}
                    >
                        {zhCN.actions.importFile}
                    </button>
                </div>
                {statusSlot}
            </div>
        </div>
    );
}
