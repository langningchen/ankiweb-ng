import { useId } from "react";
import { Button, Input, Select } from "@/ui";
import { __t, __tEn } from "@/i18n";
import type { SelectOption } from "@/ui";
import { LoadingPane, Spinner, StatusBanner } from "./common";
import { HelpBadge, TagGlyph, TransferSwitch } from "./controls";
import {
    CSV_DELIMITER_OPTIONS,
    CSV_DUPE_OPTIONS,
    CSV_MATCH_SCOPE_OPTIONS,
    buildColumnOptions,
    previewHeaders,
} from "./csv";
import type { CsvImportController } from "./useCsvImport";

export interface CsvImportSectionsProps {
    csv: CsvImportController;
}

/**
 * CSV/text import form: file options + preview, import options and field
 * mapping. Mirrors the official 26.11 import-csv page (FileOptions,
 * ImportOptions, FieldMapper) inside the 800x800 import page.
 */
export function CsvImportSections({ csv }: CsvImportSectionsProps) {
    const baseId = useId();
    const meta = csv.metadata;
    const busy = csv.loading || csv.refreshing || csv.importing;

    return (
        <div className="transfer-csv" data-testid="csv-panel">
            {csv.loading && !meta ? <LoadingPane label="正在读取文件…" /> : null}

            {meta ? (
                <>
                    {csv.refreshing ? (
                        <div className="transfer-csv__refreshing">
                            <Spinner label="正在更新预览…" />
                        </div>
                    ) : null}

                    <section className="transfer-card">
                        <div className="transfer-card__head">
                            <div className="transfer-card__title">文件</div>
                            <HelpBadge help="设置字段分隔符、HTML 解析，并预览文件中的数据。" />
                        </div>
                        <div className="transfer-row">
                            <label className="transfer-row__label" htmlFor={`${baseId}-delimiter`}>
                                {meta.forceDelimiter ? "字段分隔符" : "字段分隔符（自动检测）"}
                            </label>
                            <Select
                                id={`${baseId}-delimiter`}
                                value={meta.delimiter ?? "TAB"}
                                options={CSV_DELIMITER_OPTIONS}
                                disabled={busy || !!meta.forceDelimiter}
                                onChange={(e) => csv.setDelimiter(e.target.value)}
                                data-testid="csv-delimiter"
                            />
                        </div>
                        <div className="transfer-row transfer-row--end">
                            <label className="transfer-row__label" htmlFor={`${baseId}-html`}>
                                允许在字段中使用 HTML
                            </label>
                            <TransferSwitch
                                label="允许在字段中使用 HTML"
                                checked={!!meta.isHtml}
                                disabled={busy || !!meta.forceIsHtml}
                                onChange={(checked) => csv.setHtml(checked)}
                                testId="csv-html"
                            />
                        </div>
                        <div className="transfer-row transfer-row--end transfer-row--compact">
                            <label
                                className="transfer-row__label"
                                htmlFor={`${baseId}-header`}
                                title="首行数据将作为列名，不会作为笔记导入。"
                            >
                                第一行为表头
                            </label>
                            <TransferSwitch
                                label="第一行为表头"
                                checked={csv.firstRowHeader}
                                disabled={busy}
                                onChange={(checked) => csv.setFirstRowHeader(checked)}
                                testId="csv-header"
                            />
                        </div>
                        <CsvPreview meta={meta} />
                    </section>

                    <section className="transfer-card">
                        <div className="transfer-card__head">
                            <div className="transfer-card__title">导入选项</div>
                            <HelpBadge help="设置笔记模板、牌组、重复项处理、匹配范围以及标签。" />
                        </div>
                        {meta.globalNotetype ? (
                            <div className="transfer-row">
                                <label className="transfer-row__label" htmlFor={`${baseId}-notetype`}>
                                    笔记模板
                                </label>
                                <Select
                                    id={`${baseId}-notetype`}
                                    value={String(meta.globalNotetype.id ?? "")}
                                    options={notetypeOptions(csv)}
                                    disabled={busy}
                                    onChange={(e) => csv.setNotetype(Number(e.target.value))}
                                    data-testid="csv-notetype"
                                />
                            </div>
                        ) : meta.notetypeColumn ? (
                            <div className="transfer-hint">笔记模板由文件中的列指定，字段按列顺序对应。</div>
                        ) : null}
                        {meta.deckId != null || (meta.deckName != null && meta.deckName !== "") ? (
                            <div className="transfer-row">
                                <label className="transfer-row__label" htmlFor={`${baseId}-deck`}>
                                    {__tEn(__t("牌组"), "Deck")}
                                </label>
                                <Select
                                    id={`${baseId}-deck`}
                                    value={deckValue(meta.deckId, meta.deckName)}
                                    options={deckOptions(csv)}
                                    disabled={busy}
                                    onChange={(e) => csv.setDeck(e.target.value)}
                                    data-testid="csv-deck"
                                />
                            </div>
                        ) : meta.deckColumn ? (
                            <div className="transfer-hint">牌组由文件中的列指定。</div>
                        ) : null}
                        {meta.deckName && (meta.deckId == null || meta.deckId === 0) ? (
                            <div className="transfer-hint transfer-hint--indent">
                                {`一个新的牌组将会被创建：${meta.deckName}`}
                            </div>
                        ) : null}
                        <div className="transfer-row">
                            <label className="transfer-row__label" htmlFor={`${baseId}-dupe`}>
                                现有笔记
                            </label>
                            <Select
                                id={`${baseId}-dupe`}
                                value={meta.dupeResolution ?? "UPDATE"}
                                options={CSV_DUPE_OPTIONS}
                                disabled={busy}
                                onChange={(e) => csv.setDupeResolution(e.target.value)}
                                data-testid="csv-dupe"
                            />
                        </div>
                        <div className="transfer-row">
                            <label className="transfer-row__label" htmlFor={`${baseId}-match-scope`}>
                                匹配范围
                            </label>
                            <Select
                                id={`${baseId}-match-scope`}
                                value={meta.matchScope ?? "NOTETYPE"}
                                options={CSV_MATCH_SCOPE_OPTIONS}
                                disabled={busy}
                                onChange={(e) => csv.setMatchScope(e.target.value)}
                                data-testid="csv-match-scope"
                            />
                        </div>
                        <div className="transfer-row">
                            <label className="transfer-row__label" htmlFor={`${baseId}-global-tags`}>
                                标记所有笔记
                            </label>
                            <div className="transfer-tag-input">
                                <TagGlyph />
                                <Input
                                    id={`${baseId}-global-tags`}
                                    value={csv.globalTagsText}
                                    disabled={busy}
                                    aria-label="标记所有笔记"
                                    onChange={(e) => csv.setGlobalTagsText(e.target.value)}
                                    data-testid="csv-global-tags"
                                />
                            </div>
                        </div>
                        <div className="transfer-row">
                            <label className="transfer-row__label" htmlFor={`${baseId}-updated-tags`}>
                                标记已更新的笔记
                            </label>
                            <div className="transfer-tag-input">
                                <TagGlyph />
                                <Input
                                    id={`${baseId}-updated-tags`}
                                    value={csv.updatedTagsText}
                                    disabled={busy}
                                    aria-label="标记已更新的笔记"
                                    onChange={(e) => csv.setUpdatedTagsText(e.target.value)}
                                    data-testid="csv-updated-tags"
                                />
                            </div>
                        </div>
                    </section>

                    <section className="transfer-card">
                        <div className="transfer-card__head">
                            <div className="transfer-card__title">字段匹配</div>
                            <HelpBadge help="将笔记模板字段对应到文件中的列。第一个字段必须对应一列。" />
                        </div>
                        {meta.globalNotetype ? (
                            <FieldMapping csv={csv} baseId={baseId} />
                        ) : meta.notetypeColumn ? (
                            <div className="transfer-hint">笔记模板由文件中的列指定，字段按列顺序对应。</div>
                        ) : null}
                    </section>
                </>
            ) : null}

            {csv.importing ? <Spinner label="正在导入文件…" /> : null}

            {csv.error ? (
                <StatusBanner tone="error" testId="import-error">
                    {csv.error}
                </StatusBanner>
            ) : null}

            {!csv.loading && !csv.metadata ? (
                <div className="transfer-csv__retry">
                    <Button size="sm" onClick={csv.reload} disabled={csv.loading} data-testid="csv-retry">
                        重新读取
                    </Button>
                </div>
            ) : null}
        </div>
    );
}

function notetypeOptions(csv: CsvImportController): SelectOption[] {
    const meta = csv.metadata;
    const options: SelectOption[] = csv.notetypes.map((entry) => ({ value: String(entry.id), label: entry.name }));
    const id = meta?.globalNotetype?.id;
    if (id != null && !csv.notetypes.some((entry) => entry.id === id)) {
        options.push({ value: String(id), label: `笔记模板 #${id}` });
    }
    return options;
}

function deckValue(deckId: number | undefined, deckName: string | undefined): string {
    if (deckId != null && deckId !== 0) return String(deckId);
    if (deckName) return `name:${deckName}`;
    return "";
}

function deckOptions(csv: CsvImportController): SelectOption[] {
    const meta = csv.metadata;
    const options: SelectOption[] = csv.decks.map((entry) => ({ value: String(entry.id), label: entry.name }));
    if (meta?.deckId != null && meta.deckId !== 0 && !csv.decks.some((entry) => entry.id === meta.deckId)) {
        options.push({ value: String(meta.deckId), label: `牌组 #${meta.deckId}` });
    }
    if (meta?.deckName) {
        const value = `name:${meta.deckName}`;
        if (!options.some((option) => option.value === value)) {
            options.push({ value, label: `${meta.deckName}（新牌组）` });
        }
    }
    return options;
}

function FieldMapping({ csv, baseId }: { csv: CsvImportController; baseId: string }) {
    const meta = csv.metadata;
    const notetype = meta?.globalNotetype;
    if (!meta || !notetype) return null;
    const columnOptions = buildColumnOptions(meta);
    const fieldColumnOptions = columnOptions.map((option) => ({
        value: String(option.value),
        label: option.label,
        disabled: option.disabled,
    }));
    const tagColumnOptions = columnOptions.map((option) => ({
        value: String(option.value),
        label: option.label,
        disabled: option.disabled,
    }));
    const fieldColumns = notetype.fieldColumns ?? [];
    return (
        <div className="transfer-csv__mapping">
            {csv.fieldNames.map((name, index) => (
                <div className="transfer-row" key={index}>
                    <label
                        className="transfer-row__label transfer-csv__field-label"
                        htmlFor={`${baseId}-field-${index}`}
                        title={name}
                    >
                        {name}
                    </label>
                    <Select
                        id={`${baseId}-field-${index}`}
                        value={String(fieldColumns[index] ?? 0)}
                        options={index === 0 ? fieldColumnOptions.slice(1) : fieldColumnOptions}
                        disabled={csv.loading || csv.refreshing || csv.importing}
                        onChange={(e) => csv.setFieldColumn(index, Number(e.target.value))}
                        data-testid={`csv-field-${index}`}
                    />
                </div>
            ))}
            <div className="transfer-row">
                <label className="transfer-row__label" htmlFor={`${baseId}-tags-column`}>
                    标签
                </label>
                <Select
                    id={`${baseId}-tags-column`}
                    value={String(meta.tagsColumn ?? 0)}
                    options={tagColumnOptions}
                    disabled={csv.loading || csv.refreshing || csv.importing}
                    onChange={(e) => csv.setTagsColumn(Number(e.target.value))}
                    data-testid="csv-tags-column"
                />
            </div>
        </div>
    );
}

function CsvPreview({ meta }: { meta: NonNullable<CsvImportController["metadata"]> }) {
    const headers = previewHeaders(meta);
    const rows = meta.preview ?? [];
    if (headers.length === 0) {
        return (
            <div className="transfer-csv__preview" data-testid="csv-preview">
                <div className="transfer-hint">没有可预览的数据。</div>
            </div>
        );
    }
    return (
        <div className="transfer-csv__preview" data-testid="csv-preview">
            <table className="transfer-csv__table">
                <thead>
                    <tr>
                        {headers.map((header, index) => (
                            <th key={index}>{header}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row, rowIndex) => {
                        const cells = Array.from({ length: headers.length }, (_, colIndex) => row?.vals?.[colIndex] ?? "");
                        return (
                            <tr key={rowIndex}>
                                {cells.map((cell, colIndex) => (
                                    <td key={colIndex} title={cell}>
                                        {cell}
                                    </td>
                                ))}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
