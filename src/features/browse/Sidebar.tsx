import { useState } from "react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import {
    ChevronDownIcon,
    ChevronRightIcon,
    ClockIcon,
    DeckIcon,
    FilterIcon,
    FlagIcon,
    HeartIcon,
    NoteIcon,
    TagIcon,
} from "@/ui";
import { cn } from "@/ui";
import { deckSearch, flagLabel, notetypeSearch, tagSearch } from "./format";
import { NoFlagIcon, NoTagIcon } from "./icons";
import type { BrowseNotetypeName, DeckTreeNodeData, SavedSearch, TagTreeNodeData } from "./types";

export type SidebarContextTarget =
    | { type: "tag"; name: string; fullName: string }
    | { type: "deck"; deckId: number; name: string; fullName: string; filtered: boolean; current?: boolean }
    | { type: "saved"; name: string; search: string }
    | { type: "savedRoot" }
    | { type: "notetype"; id: number; name: string };

export interface SidebarProps {
    /** Last executed search, used to highlight the active sidebar item. */
    committedSearch: string;
    decks: DeckTreeNodeData[];
    tagTree: TagTreeNodeData[];
    notetypes: BrowseNotetypeName[];
    savedSearches: SavedSearch[];
    onSearch: (search: string) => void;
    loading?: boolean;
    /** Live filter for the sidebar tree (按名称过滤). */
    filter?: string;
    /** Active sidebar tool (toolbar.py): click-to-search or multi-select. */
    tool?: "search" | "select";
    /** Search strings of rows selected while the select tool is active. */
    selectedSearches?: Set<string>;
    onItemContextMenu?: (target: SidebarContextTarget, event: ReactMouseEvent) => void;
    onSectionContextMenu?: (section: string, event: ReactMouseEvent) => void;
}

interface TodayItem {
    label: string;
    search: string;
}

const TODAY_ITEMS: TodayItem[] = [
    { label: "今天到期的", search: "prop:due=0" },
    { label: "今天添加的", search: "added:1" },
    { label: "今天编辑的", search: "edited:1" },
    { label: "今天学习的", search: "rated:1" },
    { label: "首次复习的", search: "introduced:1" },
    { label: "已重新排程", search: "resched:1" },
    { label: "今天重来的", search: "rated:1:1" },
    { label: "逾期未复习", search: "is:due -prop:due=0" },
];

const FLAG_ITEMS: Array<{ flag: number; label: string }> = [
    { flag: 0, label: flagLabel(0) },
    { flag: 1, label: flagLabel(1) },
    { flag: 2, label: flagLabel(2) },
    { flag: 3, label: flagLabel(3) },
    { flag: 4, label: flagLabel(4) },
    { flag: 5, label: flagLabel(5) },
    { flag: 6, label: flagLabel(6) },
    { flag: 7, label: flagLabel(7) },
];

const CARD_STATE_ITEMS: Array<{ key: string; label: string; search: string }> = [
    { key: "new", label: "未学习", search: "is:new" },
    { key: "learn", label: "学习中", search: "is:learn" },
    { key: "review", label: "复习中", search: "is:review" },
    { key: "suspended", label: "已暂停", search: "is:suspended" },
    { key: "buried", label: "已搁置", search: "is:buried" },
];

function SidebarRow({
    depth = 0,
    expanded,
    onToggle,
    icon,
    label,
    active,
    selected,
    title,
    onClick,
    onContextMenu,
    testId,
}: {
    depth?: number;
    expanded?: boolean;
    onToggle?: () => void;
    icon?: ReactNode;
    label: ReactNode;
    active?: boolean;
    selected?: boolean;
    title?: string;
    onClick?: () => void;
    onContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void;
    testId?: string;
}) {
    return (
        <div
            className={cn("bp-side-row", active && "is-active", selected && "is-selected")}
            style={{ paddingLeft: 4 + depth * 10 }}
            data-testid={testId}
            onContextMenu={onContextMenu}
        >
            {onToggle ? (
                <button
                    type="button"
                    className="bp-side-row__chevron"
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggle();
                    }}
                    aria-label={expanded ? "折叠" : "展开"}
                    aria-expanded={expanded}
                    tabIndex={-1}
                >
                    {expanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                </button>
            ) : (
                <span className="bp-side-row__chevron bp-side-row__chevron--empty" aria-hidden="true" />
            )}
            <button
                type="button"
                className="bp-side-row__main"
                onClick={onClick}
                title={title}
                data-testid={testId ? `${testId}-btn` : undefined}
            >
                {icon ? <span className="bp-side-row__icon">{icon}</span> : null}
                <span className="bp-side-row__label">{label}</span>
            </button>
        </div>
    );
}

function Section({
    id,
    title,
    icon,
    open,
    onToggle,
    empty,
    onContextMenu,
    children,
}: {
    id: string;
    title: string;
    icon: ReactNode;
    open: boolean;
    onToggle: () => void;
    empty?: boolean;
    onContextMenu?: (e: ReactMouseEvent) => void;
    children: ReactNode;
}) {
    return (
        <div className="bp-side-section" data-testid={`sidebar-section-${id}`}>
            <div className="bp-side-section__header" onContextMenu={onContextMenu}>
                <button
                    type="button"
                    className={cn("bp-side-section__toggle", empty && "is-empty")}
                    onClick={onToggle}
                    aria-expanded={open}
                    data-testid={`sidebar-section-${id}-toggle`}
                >
                    {empty ? null : open ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                    <span className="bp-side-section__icon">{icon}</span>
                    <span className="bp-side-section__title">{title}</span>
                </button>
            </div>
            {open && !empty ? <div className="bp-side-section__body">{children}</div> : null}
        </div>
    );
}

function flagIcon(flag: number) {
    if (flag === 0) {
        return <NoFlagIcon size={13} className="bp-flag-icon--none" />;
    }
    return <FlagIcon size={13} className={`bp-flag-icon bp-flag-icon--${flag}`} />;
}

export function Sidebar({
    committedSearch,
    decks,
    tagTree,
    notetypes,
    savedSearches,
    onSearch,
    filter = "",
    tool = "search",
    selectedSearches,
    onItemContextMenu,
    onSectionContextMenu,
}: SidebarProps) {
    const active = committedSearch.trim();
    const filterText = filter.trim().toLowerCase();
    const filtering = filterText.length > 0;
    const matches = (...texts: string[]) => !filtering || texts.some((t) => t.toLowerCase().includes(filterText));
    const [sections, setSections] = useState<Record<string, boolean>>({
        saved: true,
        today: true,
        flags: true,
        states: true,
        decks: true,
        notetypes: true,
        tags: true,
    });
    const [deckCollapsed, setDeckCollapsed] = useState<Record<number, boolean>>({});
    const [tagCollapsed, setTagCollapsed] = useState<Record<string, boolean>>({});

    const toggleSection = (id: string) => setSections((prev) => ({ ...prev, [id]: !prev[id] }));
    const sectionOpen = (id: string) => (filtering ? true : sections[id]);
    const isActive = (search: string) => active !== "" && active === search;

    const deckMatches = (node: DeckTreeNodeData): boolean =>
        matches(node.name, node.localName) || node.children.some(deckMatches);
    const tagMatches = (node: TagTreeNodeData): boolean =>
        matches(node.name, node.localName) || node.children.some(tagMatches);

    const renderDeckNode = (node: DeckTreeNodeData, depth: number, ancestorMatched = false): ReactNode => {
        if (filtering && !ancestorMatched && !deckMatches(node)) return null;
        const selfMatched = ancestorMatched || matches(node.name, node.localName);
        const childNodes = node.children
            .map((child) => renderDeckNode(child, depth + 1, selfMatched))
            .filter((child) => child !== null && child !== undefined && child !== false);
        const collapsed = filtering ? false : deckCollapsed[node.deckId] ?? node.collapsed;
        const hasChildren = childNodes.length > 0;
        const search = deckSearch(node.name);
        return (
            <div key={node.deckId}>
                <SidebarRow
                    depth={depth}
                    expanded={!collapsed}
                    onToggle={hasChildren ? () => setDeckCollapsed((prev) => ({ ...prev, [node.deckId]: !collapsed })) : undefined}
                    icon={node.filtered ? <FilterIcon size={13} /> : <DeckIcon size={13} />}
                    label={node.localName}
                    active={isActive(search)}
                    selected={tool === "select" && !!selectedSearches?.has(search)}
                    title={search}
                    onClick={() => onSearch(search)}
                    onContextMenu={
                        onItemContextMenu
                            ? (e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  onItemContextMenu(
                                      {
                                          type: "deck",
                                          deckId: node.deckId,
                                          name: node.localName,
                                          fullName: node.name,
                                          filtered: node.filtered,
                                      },
                                      e,
                                  );
                              }
                            : undefined
                    }
                    testId={`sidebar-deck-${node.deckId}`}
                />
                {hasChildren && !collapsed ? childNodes : null}
            </div>
        );
    };

    const renderTagNode = (node: TagTreeNodeData, depth: number, ancestorMatched = false): ReactNode => {
        if (filtering && !ancestorMatched && !tagMatches(node)) return null;
        const selfMatched = ancestorMatched || matches(node.name, node.localName);
        const childNodes = node.children
            .map((child) => renderTagNode(child, depth + 1, selfMatched))
            .filter((child) => child !== null && child !== undefined && child !== false);
        const collapsed = filtering ? false : tagCollapsed[node.name] ?? node.collapsed;
        const hasChildren = childNodes.length > 0;
        const search = tagSearch(node.name);
        return (
            <div key={node.name}>
                <SidebarRow
                    depth={depth}
                    expanded={!collapsed}
                    onToggle={hasChildren ? () => setTagCollapsed((prev) => ({ ...prev, [node.name]: !collapsed })) : undefined}
                    icon={<TagIcon size={13} />}
                    label={node.localName}
                    active={isActive(search)}
                    selected={tool === "select" && !!selectedSearches?.has(search)}
                    title={search}
                    onClick={() => onSearch(search)}
                    onContextMenu={
                        onItemContextMenu
                            ? (e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  onItemContextMenu({ type: "tag", name: node.localName, fullName: node.name }, e);
                              }
                            : undefined
                    }
                    testId={`sidebar-tag-${node.name}`}
                />
                {hasChildren && !collapsed ? childNodes : null}
            </div>
        );
    };

    const visibleSaved = savedSearches.filter((s) => matches(s.name, s.search));
    const visibleToday = TODAY_ITEMS.filter((t) => matches(t.label, t.search));
    const visibleFlags = FLAG_ITEMS.filter((f) => matches(f.label, `flag:${f.flag}`, String(f.flag)));
    const visibleStates = CARD_STATE_ITEMS.filter((s) => matches(s.label, s.search));
    const visibleNotetypes = notetypes.filter((nt) => matches(nt.name));
    const deckNodes = decks.map((node) => renderDeckNode(node, 1)).filter((n) => n !== null && n !== undefined && n !== false);
    const deckCurrentVisible = matches("当前牌组", "deck:current");
    const hasDeckItems = deckCurrentVisible || deckNodes.length > 0;
    const tagNoneVisible = matches("无标签", "tag:none");
    const tagNodes = tagTree.map((node) => renderTagNode(node, 1)).filter((n) => n !== null && n !== undefined && n !== false);
    const hasTagItems = tagNoneVisible || tagNodes.length > 0;

    return (
        <nav className="bp-sidebar" aria-label="侧边栏" data-testid="browse-sidebar">
            {(!filtering || visibleSaved.length > 0) && (
                <Section
                    id="saved"
                    title="已保存的搜索条件"
                    icon={<HeartIcon size={13} />}
                    open={sectionOpen("saved")}
                    onToggle={() => toggleSection("saved")}
                    empty={visibleSaved.length === 0}
                    onContextMenu={
                        onSectionContextMenu || onItemContextMenu
                            ? (e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (onSectionContextMenu) onSectionContextMenu("saved", e);
                                  else onItemContextMenu?.({ type: "savedRoot" }, e);
                              }
                            : undefined
                    }
                >
                    {visibleSaved.map((item) => (
                        <SidebarRow
                            key={item.name}
                            depth={1}
                            icon={<HeartIcon size={13} />}
                            label={item.name}
                            active={isActive(item.search)}
                            selected={tool === "select" && !!selectedSearches?.has(item.search)}
                            title={item.search}
                            onClick={() => onSearch(item.search)}
                            onContextMenu={
                                onItemContextMenu
                                    ? (e) => {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          onItemContextMenu({ type: "saved", name: item.name, search: item.search }, e);
                                      }
                                    : undefined
                            }
                            testId={`sidebar-saved-${item.name}`}
                        />
                    ))}
                </Section>
            )}

            {(!filtering || visibleToday.length > 0) && (
                <Section
                    id="today"
                    title="今天"
                    icon={<ClockIcon size={13} />}
                    open={sectionOpen("today")}
                    onToggle={() => toggleSection("today")}
                >
                    {visibleToday.map((item) => (
                        <SidebarRow
                            key={item.search}
                            depth={1}
                            icon={<ClockIcon size={13} />}
                            label={item.label}
                            active={isActive(item.search)}
                            selected={tool === "select" && !!selectedSearches?.has(item.search)}
                            title={item.search}
                            onClick={() => onSearch(item.search)}
                            testId={`sidebar-today-${item.label}`}
                        />
                    ))}
                </Section>
            )}

            {(!filtering || visibleFlags.length > 0) && (
                <Section
                    id="flags"
                    title="旗标"
                    icon={<FlagIcon size={13} />}
                    open={sectionOpen("flags")}
                    onToggle={() => toggleSection("flags")}
                >
                    {visibleFlags.map((item) => {
                        const search = `flag:${item.flag}`;
                        return (
                            <SidebarRow
                                key={item.flag}
                                depth={1}
                                icon={flagIcon(item.flag)}
                                label={item.label}
                                active={isActive(search)}
                                selected={tool === "select" && !!selectedSearches?.has(search)}
                                title={search}
                                onClick={() => onSearch(search)}
                                testId={`sidebar-flag-${item.flag}`}
                            />
                        );
                    })}
                </Section>
            )}

            {(!filtering || visibleStates.length > 0) && (
                <Section
                    id="states"
                    title="卡片状态"
                    icon={<span className="bp-state-dot bp-state-dot--outline" aria-hidden="true" />}
                    open={sectionOpen("states")}
                    onToggle={() => toggleSection("states")}
                >
                    {visibleStates.map((item) => (
                        <SidebarRow
                            key={item.key}
                            depth={1}
                            icon={<span className={`bp-state-dot bp-state-dot--${item.key}`} aria-hidden="true" />}
                            label={item.label}
                            active={isActive(item.search)}
                            selected={tool === "select" && !!selectedSearches?.has(item.search)}
                            title={item.search}
                            onClick={() => onSearch(item.search)}
                            testId={`sidebar-state-${item.key}`}
                        />
                    ))}
                </Section>
            )}

            {(!filtering || hasDeckItems) && (
                <Section
                    id="decks"
                    title="牌组"
                    icon={<DeckIcon size={13} />}
                    open={sectionOpen("decks")}
                    onToggle={() => toggleSection("decks")}
                >
                    {deckCurrentVisible ? (
                        <SidebarRow
                            depth={1}
                            icon={<DeckIcon size={13} />}
                            label="当前牌组"
                            active={isActive("deck:current")}
                            selected={tool === "select" && !!selectedSearches?.has("deck:current")}
                            title="deck:current"
                            onClick={() => onSearch("deck:current")}
                            onContextMenu={
                                onItemContextMenu
                                    ? (e) => {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          onItemContextMenu(
                                              { type: "deck", deckId: 0, name: "当前牌组", fullName: "", filtered: false, current: true },
                                              e,
                                          );
                                      }
                                    : undefined
                            }
                            testId="sidebar-deck-current"
                        />
                    ) : null}
                    {deckNodes}
                </Section>
            )}

            {(!filtering || visibleNotetypes.length > 0) && (
                <Section
                    id="notetypes"
                    title="笔记模板"
                    icon={<NoteIcon size={13} />}
                    open={sectionOpen("notetypes")}
                    onToggle={() => toggleSection("notetypes")}
                >
                    {visibleNotetypes.map((nt) => {
                        const search = notetypeSearch(nt.name);
                        return (
                            <SidebarRow
                                key={nt.id}
                                depth={1}
                                icon={<NoteIcon size={13} />}
                                label={nt.name}
                                active={isActive(search)}
                                selected={tool === "select" && !!selectedSearches?.has(search)}
                                title={search}
                                onClick={() => onSearch(search)}
                                onContextMenu={
                                    onItemContextMenu
                                        ? (e) => {
                                              e.preventDefault();
                                              e.stopPropagation();
                                              onItemContextMenu({ type: "notetype", id: nt.id, name: nt.name }, e);
                                          }
                                        : undefined
                                }
                                testId={`sidebar-notetype-${nt.id}`}
                            />
                        );
                    })}
                </Section>
            )}

            {(!filtering || hasTagItems) && (
                <Section
                    id="tags"
                    title="标签"
                    icon={<TagIcon size={13} />}
                    open={sectionOpen("tags")}
                    onToggle={() => toggleSection("tags")}
                >
                    {tagNoneVisible ? (
                        <SidebarRow
                            depth={1}
                            icon={<NoTagIcon size={13} />}
                            label="无标签"
                            active={isActive("tag:none")}
                            selected={tool === "select" && !!selectedSearches?.has("tag:none")}
                            title="tag:none"
                            onClick={() => onSearch("tag:none")}
                            testId="sidebar-tag-none"
                        />
                    ) : null}
                    {tagNodes}
                </Section>
            )}
        </nav>
    );
}
