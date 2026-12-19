import { useAppStore } from "@/app/store";
import { useAppMenus } from "@/app/menus";
import { MenuBar } from "@/ui";
import { AppToolbar } from "./AppToolbar";
import { DeckBrowserScreen } from "./DeckBrowserScreen";
import { StudyScreen } from "./StudyScreen";
import "./shell.css";

/**
 * The Anki main window: menu bar (文件/编辑/视图/工具/帮助), centred navigation
 * pill (牌组/添加/浏览/统计/同步), and the routed content (deck browser,
 * overview, review). Child windows and dialogs are layered above by App.tsx.
 */
export function MainWindow() {
    const view = useAppStore((s) => s.view);
    const menus = useAppMenus();

    return (
        <div className="main-window" data-testid="main-window" data-view={view}>
            <div className="main-window__menubar" data-testid="app-menubar">
                <MenuBar menus={menus} testId="menubar" />
            </div>
            <AppToolbar />
            <main className="main-window__content" data-testid="main-content" data-view={view}>
                {view === "decks" ? <DeckBrowserScreen /> : null}
                {view === "overview" || view === "review" ? <StudyScreen /> : null}
            </main>
        </div>
    );
}
