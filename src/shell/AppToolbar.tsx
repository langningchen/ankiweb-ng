import { zhCN, shortcutTip } from "@/locales";
import { useAppStore } from "@/app/store";
import { triggerSync } from "@/app/syncBridge";
import { RefreshIcon, ShortcutTooltip, cn } from "@/ui";

/**
 * Anki's centred top navigation pill: 牌组 / 添加 / 浏览 / 统计 / 同步.
 * Styled after the "fancy" Anki 25+ toolbar (white, rounded bottom corners).
 */
export function AppToolbar({ inert }: { inert?: boolean } = {}) {
    const setView = useAppStore((s) => s.setView);
    const openWindow = useAppStore((s) => s.openWindow);
    const syncStatus = useAppStore((s) => s.sync.status);

    const links = [
        { id: "decks", label: zhCN.actions.decks, shortcut: zhCN.actions.shortcuts.decks, run: () => setView("decks") },
        { id: "add", label: zhCN.actions.add, shortcut: zhCN.actions.shortcuts.add, run: () => openWindow("add") },
        { id: "browse", label: zhCN.actions.browse, shortcut: zhCN.actions.shortcuts.browse, run: () => openWindow("browse") },
        { id: "stats", label: zhCN.actions.stats, shortcut: zhCN.actions.shortcuts.stats, run: () => openWindow("stats") },
    ];

    return (
        <div className="top-toolbar" data-testid="top-toolbar" inert={inert || undefined}>
            <nav className="top-toolbar__bar" aria-label="主导航">
                {links.map((link) => (
                    <ShortcutTooltip key={link.id} shortcut={link.shortcut}>
                        <a
                            href="#"
                            className="top-toolbar__link"
                            data-testid={`toolbar-${link.id}`}
                            aria-label={link.label}
                            onClick={(e) => {
                                e.preventDefault();
                                link.run();
                            }}
                        >
                            {link.label}
                        </a>
                    </ShortcutTooltip>
                ))}
                <ShortcutTooltip shortcut={zhCN.actions.shortcuts.sync}>
                    <a
                        href="#"
                        className={cn(
                            "top-toolbar__link",
                            "top-toolbar__sync",
                            syncStatus === "normal" && "is-normal-sync",
                            (syncStatus === "full" || syncStatus === "error") && "is-full-sync",
                            syncStatus === "syncing" && "is-syncing",
                        )}
                        data-testid="toolbar-sync"
                        data-sync-status={syncStatus}
                        aria-label={zhCN.actions.sync}
                        aria-busy={syncStatus === "syncing" || undefined}
                        onClick={(e) => {
                            e.preventDefault();
                            triggerSync();
                        }}
                    >
                        {zhCN.actions.sync}
                        <RefreshIcon
                            size={14}
                            className={cn("top-toolbar__spinner", syncStatus === "syncing" && "is-spinning")}
                        />
                    </a>
                </ShortcutTooltip>
            </nav>
        </div>
    );
}

/** Toolbar tooltip text helper, exported for tests. */
export const toolbarSyncTip = () => shortcutTip(zhCN.actions.shortcuts.sync);
