import { __tEn } from "@/i18n";
import { CheckGlyph } from "./common";

/* ==========================================================================
 * Import response types + result summary shared by the package (.apkg/.colpkg)
 * and CSV/text import flows. The result page follows the 26.11 ImportLogPage
 * (core/ts/routes/import-page): an "Overview" card with the queue summaries
 * and a "Details" card with the per-note table.
 * ========================================================================== */

export interface ImportLogNoteWire {
    id?: { nid?: number } | number;
    fields?: string[];
}

export interface ImportLogWire {
    new?: ImportLogNoteWire[];
    updated?: ImportLogNoteWire[];
    duplicate?: ImportLogNoteWire[];
    conflicting?: ImportLogNoteWire[];
    firstFieldMatch?: ImportLogNoteWire[];
    missingNotetype?: ImportLogNoteWire[];
    missingDeck?: ImportLogNoteWire[];
    emptyFirstField?: ImportLogNoteWire[];
    dupeResolution?: string;
    foundNotes?: number;
}

export interface ImportResponseWire {
    changes?: Record<string, unknown>;
    log?: ImportLogWire;
}

export interface ImportSummary {
    foundNotes: number;
    dupeResolution: string;
    added: ImportLogNoteWire[];
    updated: ImportLogNoteWire[];
    duplicate: ImportLogNoteWire[];
    firstFieldMatch: ImportLogNoteWire[];
    conflicting: ImportLogNoteWire[];
    missingNotetype: ImportLogNoteWire[];
    missingDeck: ImportLogNoteWire[];
    emptyFirstField: ImportLogNoteWire[];
}

function asNotes(value: unknown): ImportLogNoteWire[] {
    return Array.isArray(value) ? (value as ImportLogNoteWire[]) : [];
}

export function summarizeImport(res: ImportResponseWire | null | undefined): ImportSummary {
    const log = res?.log ?? {};
    const summary: ImportSummary = {
        // "new" is the wire field name for newly added notes.
        added: asNotes(log.new),
        updated: asNotes(log.updated),
        duplicate: asNotes(log.duplicate),
        firstFieldMatch: asNotes(log.firstFieldMatch),
        conflicting: asNotes(log.conflicting),
        missingNotetype: asNotes(log.missingNotetype),
        missingDeck: asNotes(log.missingDeck),
        emptyFirstField: asNotes(log.emptyFirstField),
        dupeResolution: typeof log.dupeResolution === "string" ? log.dupeResolution : "UPDATE",
        foundNotes: 0,
    };
    const totalEntries =
        summary.added.length +
        summary.updated.length +
        summary.duplicate.length +
        summary.firstFieldMatch.length +
        summary.conflicting.length +
        summary.missingNotetype.length +
        summary.missingDeck.length +
        summary.emptyFirstField.length;
    summary.foundNotes = typeof log.foundNotes === "number" ? log.foundNotes : totalEntries;
    return summary;
}

function noteFields(note: ImportLogNoteWire): string[] {
    return Array.isArray(note.fields) ? note.fields.map((field) => String(field ?? "")) : [];
}

export type ImportSummaryMode = "package" | "csv";

export interface ImportResultViewProps {
    /** Note summary; omit when `note` is used instead. */
    summary?: ImportSummary;
    /** Kept for backwards compatibility; both modes share the official log layout. */
    mode?: ImportSummaryMode;
    /** Plain message shown instead of a note summary (e.g. collection package replaced). */
    note?: string;
}

interface ResultRow {
    action: string;
    reason: string;
    fields: string[];
}

interface ResultSection {
    key: string;
    summary: string;
    rows: ResultRow[];
}

function rowsFor(notes: ImportLogNoteWire[], action: string, reason: string): ResultRow[] {
    return notes.map((note) => ({ action, reason, fields: noteFields(note) }));
}

/**
 * Queue grouping from core/ts/routes/import-page/lib.ts getSummaries():
 *  - new + firstFieldMatch (dupe=DUPLICATE)  -> Added
 *  - duplicate + firstFieldMatch (PRESERVE)  -> Skipped
 *  - updated + firstFieldMatch (UPDATE)      -> Updated
 *  - conflicting/missingNotetype/missingDeck/emptyFirstField -> Skipped (failed)
 */
function buildSections(summary: ImportSummary): { sections: ResultSection[]; rows: ResultRow[] } {
    const dupe = summary.dupeResolution || "UPDATE";
    const firstToAdded = dupe === "DUPLICATE";
    const firstToSkipped = dupe === "PRESERVE";
    const firstToUpdated = !firstToAdded && !firstToSkipped;

    const addedRows: ResultRow[] = [
        ...rowsFor(summary.added, "已添加", "新笔记已添加"),
        ...(firstToAdded ? rowsFor(summary.firstFieldMatch, "已添加", "重复笔记已添加") : []),
    ];
    const skippedRows: ResultRow[] = [
        ...rowsFor(summary.duplicate, "已跳过", "笔记被跳过，因为您集合中已存在最新的副本。"),
        ...(firstToSkipped
            ? rowsFor(summary.firstFieldMatch, "已跳过", "笔记被跳过，因为您集合中已存在最新的副本。")
            : []),
    ];
    const updatedRows: ResultRow[] = [
        ...rowsFor(summary.updated, "已更新", "笔记已更新，因为文件中有较新的版本"),
        ...(firstToUpdated ? rowsFor(summary.firstFieldMatch, "已更新", "笔记已更新，因为文件中有较新的版本") : []),
    ];
    const failedRows: ResultRow[] = [
        ...rowsFor(
            summary.conflicting,
            "已跳过",
            "笔记未更新，因为自您首次导入此笔记以来笔记模板已被修改",
        ),
        ...rowsFor(summary.missingNotetype, "已跳过", "笔记被跳过，因为缺少其笔记模板"),
        ...rowsFor(summary.missingDeck, "已跳过", "笔记被跳过，因为缺少其牌组"),
        ...rowsFor(summary.emptyFirstField, "已跳过", "笔记被跳过，因为其首字段为空"),
    ];

    const sections: ResultSection[] = [];
    if (addedRows.length) {
        sections.push({ key: "added", summary: `已导入 ${addedRows.length} 条新笔记。`, rows: addedRows });
    }
    if (skippedRows.length) {
        sections.push({ key: "skipped", summary: `有 ${skippedRows.length} 条笔记已在您的集合中。`, rows: skippedRows });
    }
    if (updatedRows.length) {
        sections.push({ key: "updated", summary: `已更新 ${updatedRows.length} 条现有笔记。`, rows: updatedRows });
    }
    if (failedRows.length) {
        sections.push({ key: "failed", summary: `有 ${failedRows.length} 张笔记无法导入。`, rows: failedRows });
    }
    const rows = sections.flatMap((section) => section.rows);
    return { sections, rows };
}

/** Result page shown after a successful import: Overview + Details cards. */
export function ImportResultView({ summary, note }: ImportResultViewProps) {
    // Both importing-status ("Status") and the stats review-log column ("Type")
    // share the zh key 状态; the global FTL dictionary resolves it to "Type", so
    // pin the import log header to the official importing-status English.
    const statusLabel = __tEn("状态", "Status");
    if (note != null) {
        return (
            <div className="transfer-result" data-testid="import-result">
                <section className="transfer-card">
                    <div className="transfer-result__title">
                        <CheckGlyph size={16} />
                        <span>导入成功。</span>
                    </div>
                    <div className="transfer-result__note">{note}</div>
                </section>
            </div>
        );
    }
    if (!summary) return null;
    const { sections, rows } = buildSections(summary);
    const noNotes = summary.foundNotes === 0 && rows.length === 0;
    return (
        <div className="transfer-result" data-testid="import-result">
            <section className="transfer-card transfer-result__overview">
                <div className="transfer-card__head">
                    <div className="transfer-card__title">概览</div>
                </div>
                <div className="transfer-result__title">
                    <CheckGlyph size={16} />
                    <span>导入成功。</span>
                </div>
                {noNotes ? (
                    <div className="transfer-result__note">未在文件中找到笔记。</div>
                ) : (
                    <>
                        <p className="transfer-result__note">
                            {`在文件中找到 ${summary.foundNotes} 条笔记。其中：`}
                        </p>
                        {sections.length > 0 ? (
                            <ul className="transfer-summary">
                                {sections.map((section) => (
                                    <li key={section.key}>{section.summary}</li>
                                ))}
                            </ul>
                        ) : (
                            <div className="transfer-result__note">没有笔记被添加或更新。</div>
                        )}
                    </>
                )}
            </section>
            <section className="transfer-card transfer-result__details">
                <div className="transfer-card__head">
                    <div className="transfer-card__title">详细情况</div>
                </div>
                <div className="transfer-result__table-wrap" data-testid="import-log">
                    {rows.length > 0 ? (
                        <table className="transfer-result__table">
                            <thead>
                                <tr>
                                    <th className="transfer-result__idx">#</th>
                                    <th className="transfer-result__status">{statusLabel}</th>
                                    <th>字段</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row, index) => {
                                    const joined = row.fields.join(",");
                                    return (
                                        <tr key={index}>
                                            <td className="transfer-result__idx">{index + 1}</td>
                                            <td className="transfer-result__status" title={row.reason}>
                                                {row.action}
                                            </td>
                                            <td className="transfer-result__fields" title={joined}>
                                                {joined || "（空字段）"}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    ) : (
                        <div className="transfer-result__note">未在文件中找到笔记。</div>
                    )}
                </div>
            </section>
        </div>
    );
}
