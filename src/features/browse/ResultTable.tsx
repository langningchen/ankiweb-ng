import { memo, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import { Button, ChevronDownIcon, cn, PlusIcon, RefreshIcon, WarningIcon } from "@/ui";
import { COLUMN_BY_KEY, columnLabel, isColumnSortable } from "./columns";
import type { BrowseMode, ColumnKey, RowModel, SortState } from "./types";

export interface ResultTableProps {
    rows: RowModel[];
    mode: BrowseMode;
    columns: ColumnKey[];
    sort: SortState;
    onSort: (key: ColumnKey) => void;
    selected: Set<number>;
    currentKey: number | null;
    loading: boolean;
    error: string | null;
    /** Committed search text (used in the empty state). */
    search: string;
    onClearSearch: () => void;
    onAddNote?: () => void;
    onRetry: () => void;
    onRowClick: (key: number, event: ReactMouseEvent<HTMLTableRowElement>) => void;
    onRowDoubleClick: (row: RowModel) => void;
    onRowContextMenu: (row: RowModel, event: ReactMouseEvent<HTMLTableRowElement>) => void;
    onHeaderContextMenu: (event: ReactMouseEvent) => void;
    scrollRef: RefObject<HTMLDivElement | null>;
}

export function cellText(row: RowModel, key: ColumnKey): string {
    switch (key) {
        case "sortField":
            return row.sortField;
        case "question":
            return row.questionText ?? (row.card ? "…" : "");
        case "answer":
            return row.answerText ?? (row.card ? "…" : "");
        case "template":
            return row.templateName;
        case "deck":
            return row.deckName;
        case "due":
            return row.dueText;
        case "interval":
            return row.intervalText;
        case "ease":
            return row.easeText;
        case "reps":
            return row.repsText;
        case "lapses":
            return row.lapsesText;
        case "notetype":
            return row.notetype?.name ?? "";
        case "tags":
            return row.tagsText;
        case "modified":
            return row.modifiedText;
        case "cardModified":
            return row.cardModifiedText;
        case "created":
            return row.createdText;
        case "stability":
            return row.stabilityText;
        case "difficulty":
            return row.difficultyText;
        case "originalPosition":
            return row.originalPositionText;
        case "retrievability":
            return row.retrievabilityText;
        default:
            return "";
    }
}

interface RowViewProps {
    row: RowModel;
    columns: ColumnKey[];
    isSelected: boolean;
    isCurrent: boolean;
    onRowClick: (key: number, event: ReactMouseEvent<HTMLTableRowElement>) => void;
    onRowDoubleClick: (row: RowModel) => void;
    onRowContextMenu: (row: RowModel, event: ReactMouseEvent<HTMLTableRowElement>) => void;
}

/** Memoised row: scrolling only renders rows entering the virtual window. */
const RowView = memo(function RowView({
    row,
    columns,
    isSelected,
    isCurrent,
    onRowClick,
    onRowDoubleClick,
    onRowContextMenu,
}: RowViewProps) {
    return (
        <tr
            data-row-key={row.key}
            aria-selected={isSelected}
            className={cn("bp-table__row", isSelected && "is-selected", isCurrent && "is-current", row.colorClass)}
            onClick={(e) => onRowClick(row.key, e)}
            onDoubleClick={() => onRowDoubleClick(row)}
            onContextMenu={(e) => {
                e.preventDefault();
                onRowContextMenu(row, e);
            }}
            data-testid={`browse-row-${row.key}`}
        >
            {columns.map((key) => {
                const text = cellText(row, key);
                const def = COLUMN_BY_KEY[key];
                return (
                    <td
                        key={key}
                        className={cn(`is-${def.align}`, def.key === "sortField" && "bp-table__cell-sortfield")}
                        title={text || undefined}
                    >
                        {text}
                    </td>
                );
            })}
        </tr>
    );
});

export function ResultTable({
    rows,
    mode,
    columns,
    sort,
    onSort,
    selected,
    currentKey,
    loading,
    error,
    search,
    onClearSearch,
    onAddNote,
    onRetry,
    onRowClick,
    onRowDoubleClick,
    onRowContextMenu,
    onHeaderContextMenu,
    scrollRef,
}: ResultTableProps) {
    const rawWidths = columns.map((key) => COLUMN_BY_KEY[key].width);
    const rawTotal = rawWidths.reduce((sum, w) => sum + w, 0);
    const [viewportWidth, setViewportWidth] = useState(0);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const update = () => setViewportWidth(Math.round(el.clientWidth));
        update();
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
    }, [scrollRef]);
    // Fill the available width when the configured columns are narrower than
    // the viewport (wide / maximised windows); keep the fixed widths and let
    // the table scroll horizontally otherwise.
    const scale = viewportWidth > 0 && rawTotal < viewportWidth ? viewportWidth / rawTotal : 1;
    const fillWidths = rawWidths.map((w) => Math.floor(w * scale));
    if (fillWidths.length > 0 && scale > 1) {
        fillWidths[fillWidths.length - 1] += Math.max(0, viewportWidth - fillWidths.reduce((s, w) => s + w, 0));
    }
    const totalWidth = Math.max(rawTotal, viewportWidth);
    const hasRows = rows.length > 0;
    // Virtualise the table body: official collections can have 10k+ search
    // results; only render the visible window (+ overscan) and use spacer rows
    // so the scrollbar still represents every row.
    const ROW_HEIGHT = 22;
    const HEADER_HEIGHT = 22;
    const OVERSCAN = 12;
    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(0);
    const scrollRafRef = useRef<number | null>(null);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const update = () => {
            setScrollTop(el.scrollTop);
            setViewportHeight(el.clientHeight);
        };
        const onScroll = () => {
            if (scrollRafRef.current != null) return;
            scrollRafRef.current = window.requestAnimationFrame(() => {
                scrollRafRef.current = null;
                setScrollTop(el.scrollTop);
            });
        };
        update();
        el.addEventListener("scroll", onScroll, { passive: true });
        let ro: ResizeObserver | undefined;
        if (typeof ResizeObserver !== "undefined") {
            ro = new ResizeObserver(update);
            ro.observe(el);
        }
        return () => {
            el.removeEventListener("scroll", onScroll);
            if (scrollRafRef.current != null) window.cancelAnimationFrame(scrollRafRef.current);
            ro?.disconnect();
        };
    }, [scrollRef]);
    const totalRows = rows.length;
    const windowStart =
        totalRows === 0
            ? 0
            : Math.min(
                  Math.max(0, Math.floor((scrollTop - HEADER_HEIGHT) / ROW_HEIGHT) - OVERSCAN),
                  Math.max(0, totalRows - 1),
              );
    const windowEnd = Math.min(totalRows, windowStart + Math.ceil((viewportHeight || 700) / ROW_HEIGHT) + OVERSCAN * 2 + 1);
    const topPad = windowStart * ROW_HEIGHT;
    const bottomPad = Math.max(0, (totalRows - windowEnd) * ROW_HEIGHT);
    const visibleRows = rows.slice(windowStart, windowEnd);
    const showInitialLoading = loading && !hasRows;
    const showErrorPanel = !!error && !hasRows;
    const showEmpty = !loading && !error && !hasRows;
    const isNotes = mode === "notes";

    return (
        <div className="bp-table" data-testid="browse-table-area">
            {error && hasRows ? (
                <div className="bp-inline-error" role="alert" data-testid="browse-error-banner">
                    <WarningIcon size={14} />
                    <span className="bp-inline-error__text">搜索条件无效：{error}</span>
                    <Button size="sm" variant="ghost" onClick={onRetry}>
                        重试
                    </Button>
                    <Button size="sm" variant="ghost" onClick={onClearSearch}>
                        清除搜索
                    </Button>
                </div>
            ) : null}
            <div className="bp-table__scroll" ref={scrollRef} tabIndex={0} data-testid="browse-table-scroll">
                <table
                    className="ui-table bp-table__grid"
                    style={{ width: totalWidth, minWidth: "100%" }}
                    aria-label={isNotes ? "笔记列表" : "卡片列表"}
                    role="grid"
                    aria-rowcount={rows.length}
                >
                    <colgroup>
                        {columns.map((key, index) => (
                            <col key={key} style={{ width: fillWidths[index] ?? COLUMN_BY_KEY[key].width }} />
                        ))}
                    </colgroup>
                    <thead onContextMenu={onHeaderContextMenu}>
                        <tr>
                            {columns.map((key) => {
                                const def = COLUMN_BY_KEY[key];
                                const active = sort.key === key;
                                const label = columnLabel(key, mode);
                                const sortable = isColumnSortable(key, mode);
                                return (
                                    <th
                                        key={key}
                                        scope="col"
                                        aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : sortable ? "none" : undefined}
                                        className={cn(`is-${def.align}`, sortable && "is-sortable")}
                                        title={def.tooltip ? `${def.tooltip}（右键选择列）` : "右键选择列"}
                                        onContextMenu={(e) => {
                                            e.preventDefault();
                                            onHeaderContextMenu(e);
                                        }}
                                        data-testid={`browse-col-${key}`}
                                    >
                                        {sortable ? (
                                            <button
                                                type="button"
                                                className="ui-table__sort"
                                                onClick={() => onSort(key)}
                                                title={def.tooltip}
                                            >
                                                <span className="bp-table__th-label">{label}</span>
                                                <ChevronDownIcon
                                                    size={12}
                                                    className={cn(
                                                        "ui-table__sort-icon",
                                                        active && "is-active",
                                                        active && sort.dir === "asc" && "is-desc",
                                                    )}
                                                />
                                            </button>
                                        ) : (
                                            <span className="bp-table__th-label">{label}</span>
                                        )}
                                    </th>
                                );
                            })}
                        </tr>
                    </thead>
                    <tbody>
                        {topPad > 0 ? (
                            <tr className="bp-table__spacer" aria-hidden="true">
                                <td colSpan={columns.length} style={{ height: topPad, padding: 0, border: 0 }} />
                            </tr>
                        ) : null}
                        {visibleRows.map((row) => (
                            <RowView
                                key={row.key}
                                row={row}
                                columns={columns}
                                isSelected={selected.has(row.key)}
                                isCurrent={currentKey === row.key}
                                onRowClick={onRowClick}
                                onRowDoubleClick={onRowDoubleClick}
                                onRowContextMenu={onRowContextMenu}
                            />
                        ))}
                        {bottomPad > 0 ? (
                            <tr className="bp-table__spacer" aria-hidden="true">
                                <td colSpan={columns.length} style={{ height: bottomPad, padding: 0, border: 0 }} />
                            </tr>
                        ) : null}
                    </tbody>
                </table>

                {showInitialLoading ? (
                    <div className="bp-table__state" role="status" data-testid="browse-loading">
                        <RefreshIcon size={20} spin />
                        <div className="bp-table__state-title">正在加载…</div>
                        <div className="bp-table__state-text">正在从 Anki 核心读取卡片信息</div>
                    </div>
                ) : null}

                {showErrorPanel ? (
                    <div className="bp-table__state bp-table__state--error" role="alert" data-testid="browse-error">
                        <WarningIcon size={22} />
                        <div className="bp-table__state-title">无法完成搜索</div>
                        <div className="bp-table__state-text">{error}</div>
                        <div className="bp-table__state-actions">
                            <Button size="sm" onClick={onRetry}>
                                重试
                            </Button>
                            <Button size="sm" onClick={onClearSearch}>
                                清除搜索条件
                            </Button>
                        </div>
                    </div>
                ) : null}

                {showEmpty ? (
                    <div className="bp-table__state" data-testid="browse-empty">
                        {search.trim() === "" ? (
                            <>
                                <div className="bp-table__state-title">{isNotes ? "暂无笔记" : "暂无卡片"}</div>
                                <div className="bp-table__state-text">
                                    {isNotes ? "集合中还没有笔记。" : "集合中还没有卡片。"}
                                </div>
                                {onAddNote ? (
                                    <div className="bp-table__state-actions">
                                        <Button size="sm" variant="primary" icon={<PlusIcon size={12} />} onClick={onAddNote}>
                                            添加笔记
                                        </Button>
                                    </div>
                                ) : null}
                            </>
                        ) : (
                            <>
                                <div className="bp-table__state-title">
                                    {isNotes ? "没有符合搜索条件的笔记" : "没有符合搜索条件的卡片"}
                                </div>
                                <div className="bp-table__state-text bp-table__state-query">{search}</div>
                                <div className="bp-table__state-actions">
                                    <Button size="sm" onClick={onClearSearch} data-testid="browse-clear-search">
                                        清除搜索条件
                                    </Button>
                                </div>
                            </>
                        )}
                    </div>
                ) : null}
            </div>
            {loading && hasRows ? (
                <div className="bp-table__loading-bar" role="progressbar" aria-label="正在加载">
                    <span />
                </div>
            ) : null}
        </div>
    );
}
