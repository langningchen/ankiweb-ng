import { useMemo, useState } from "react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { cn } from "./cn";
import { ChevronDownIcon } from "./icons";

export interface Column<T> {
    key: string;
    header: ReactNode;
    render?: (row: T, index: number) => ReactNode;
    width?: number | string;
    align?: "left" | "center" | "right";
    className?: string;
    /** Enables client-side sorting on this column. */
    sortable?: boolean;
    sortValue?: (row: T) => string | number;
}

export interface DataTableProps<T> {
    columns: Column<T>[];
    rows: T[];
    rowKey: (row: T) => string | number;
    selectedKey?: string | number | null;
    onRowSelect?: (row: T) => void;
    onRowDoubleClick?: (row: T) => void;
    onRowContextMenu?: (row: T, event: MouseEvent<HTMLTableRowElement>) => void;
    empty?: ReactNode;
    className?: string;
    ariaLabel?: string;
    /** Extra class for each row. */
    rowClassName?: (row: T) => string | undefined;
    style?: CSSProperties;
}

interface SortState {
    key: string;
    dir: "asc" | "desc";
}

/**
 * Windows/Qt style list view with sortable columns, single selection and
 * optional context menu. Used by the browser and stats placeholders.
 */
export function DataTable<T>({
    columns,
    rows,
    rowKey,
    selectedKey,
    onRowSelect,
    onRowDoubleClick,
    onRowContextMenu,
    empty = "没有可显示的内容。",
    className,
    ariaLabel,
    rowClassName,
    style,
}: DataTableProps<T>) {
    const [sort, setSort] = useState<SortState | null>(null);

    const sortedRows = useMemo(() => {
        if (!sort) return rows;
        const col = columns.find((c) => c.key === sort.key);
        if (!col) return rows;
        const getValue = col.sortValue ?? ((row: T) => String((row as Record<string, unknown>)[col.key] ?? ""));
        return [...rows].sort((a, b) => {
            const va = getValue(a);
            const vb = getValue(b);
            let result: number;
            if (typeof va === "number" && typeof vb === "number") result = va - vb;
            else result = String(va).localeCompare(String(vb), "zh-CN", { numeric: true });
            return sort.dir === "asc" ? result : -result;
        });
    }, [rows, sort, columns]);

    const toggleSort = (key: string) => {
        setSort((prev) => {
            if (!prev || prev.key !== key) return { key, dir: "asc" };
            if (prev.dir === "asc") return { key, dir: "desc" };
            return null;
        });
    };

    return (
        <div className={cn("ui-table-wrap", className)} style={style}>
            <table className="ui-table" aria-label={ariaLabel}>
                <thead>
                    <tr>
                        {columns.map((col) => {
                            const active = sort?.key === col.key;
                            const ariaSort = active ? (sort!.dir === "asc" ? "ascending" : "descending") : col.sortable ? "none" : undefined;
                            return (
                                <th
                                    key={col.key}
                                    scope="col"
                                    aria-sort={ariaSort}
                                    className={cn(
                                        `is-${col.align ?? "left"}`,
                                        col.sortable && "is-sortable",
                                        col.className,
                                    )}
                                    style={{ width: col.width }}
                                >
                                    {col.sortable ? (
                                        <button type="button" className="ui-table__sort" onClick={() => toggleSort(col.key)}>
                                            <span>{col.header}</span>
                                            <ChevronDownIcon
                                                size={12}
                                                className={cn("ui-table__sort-icon", active && "is-active", active && sort!.dir === "desc" && "is-desc")}
                                            />
                                        </button>
                                    ) : (
                                        col.header
                                    )}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {sortedRows.length === 0 ? (
                        <tr className="ui-table__empty-row">
                            <td colSpan={columns.length}>{empty}</td>
                        </tr>
                    ) : (
                        sortedRows.map((row, index) => {
                            const key = rowKey(row);
                            const selected = selectedKey != null && key === selectedKey;
                            return (
                                <tr
                                    key={key}
                                    className={cn("ui-table__row", selected && "is-selected", rowClassName?.(row))}
                                    aria-selected={onRowSelect ? selected : undefined}
                                    onClick={onRowSelect ? () => onRowSelect(row) : undefined}
                                    onDoubleClick={onRowDoubleClick ? () => onRowDoubleClick(row) : undefined}
                                    onContextMenu={
                                        onRowContextMenu
                                            ? (e) => {
                                                  e.preventDefault();
                                                  onRowContextMenu(row, e);
                                              }
                                            : undefined
                                    }
                                >
                                    {columns.map((col) => (
                                        <td
                                            key={col.key}
                                            className={cn(`is-${col.align ?? "left"}`, col.className)}
                                            style={{ width: col.width }}
                                        >
                                            {col.render ? col.render(row, index) : String((row as Record<string, unknown>)[col.key] ?? "")}
                                        </td>
                                    ))}
                                </tr>
                            );
                        })
                    )}
                </tbody>
            </table>
        </div>
    );
}
