import { useAppStore } from "@/app/store";
import { useAppMenus } from "@/app/menus";
import { useSyncRuntime } from "@/features/sync";
import { MenuBar } from "@/ui";
import { AppToolbar } from "./AppToolbar";
import { DeckBrowserScreen } from "./DeckBrowserScreen";
import { StudyScreen } from "./StudyScreen";
import { SyncStatusIndicator } from "./StatusBar";
import "./shell.css";

/**
 * The Anki main window: menu bar (文件/编辑/视图/工具/帮助), centred navigation
 * pill (牌组/添加/浏览/统计/同步), and the routed content (deck browser,
 * overview, review). Child windows and dialogs are layered above by App.tsx.
 */
export function MainWindow() {
    const view = useAppStore((s) => s.view);
    const menus = useAppMenus();
    // Anki's application-modal sync progress blocks the main window while it
    // runs; the centred indicator itself stays outside the inert regions.
    const syncing = useSyncRuntime().syncing;

    return (
        <div className="main-window" data-testid="main-window" data-view={view}>
            <div className="main-window__menubar" data-testid="app-menubar" inert={syncing || undefined}>
                <MenuBar menus={menus} testId="menubar" />
            </div>
            <AppToolbar inert={syncing} />
            <main className="main-window__content" data-testid="main-content" data-view={view} inert={syncing || undefined}>
                {view === "decks" ? <DeckBrowserScreen /> : null}
                {view === "overview" || view === "review" ? <StudyScreen /> : null}
            </main>
            <SyncStatusIndicator />
        </div>
    );
}
