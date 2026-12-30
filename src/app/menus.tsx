import { useEffect, useMemo, useState } from "react";
import { zhCN } from "@/locales";
import type { MenuBarMenu, MenuEntry } from "@/ui";
import { useAppStore } from "./store";
import * as actions from "./actions";
import { getUndoStatus } from "@/features/study";
import { getPluginToolsMenuGroups, subscribePlugins } from "@/features/plugins/runtime";
import type { PluginMenuGroup } from "@/features/plugins/runtime";

/**
 * Edit menu state, matching AnkiQt.update_undo_actions() (aqt/main.py +
 * aqt/undo.py): the undo label names the last operation ("撤销回答卡片"), is
 * disabled when there is nothing to undo, and the redo item is only shown once
 * the undo history has steps (status.lastStep > 0). Initial state (fresh
 * profile) therefore shows a single disabled "撤销" item, like Anki 26.11.
 */
export interface UndoMenuState {
    canUndo: boolean;
    canRedo: boolean;
    showRedo: boolean;
    undoLabel: string;
    redoLabel: string;
}

const INITIAL_UNDO: UndoMenuState = {
    canUndo: false,
    canRedo: false,
    showRedo: false,
    undoLabel: "撤销",
    redoLabel: "恢复",
};

function undoMenuState(status: { undo?: string; redo?: string; lastStep?: number }): UndoMenuState {
    const undoAction = typeof status.undo === "string" ? status.undo : "";
    const redoAction = typeof status.redo === "string" ? status.redo : "";
    return {
        canUndo: !!undoAction,
        canRedo: !!redoAction,
        showRedo: Number(status.lastStep ?? 0) > 0,
        // FTL undo-undo-action = "撤销{val}", undo-redo-action = "恢复{action}".
        undoLabel: undoAction ? `撤销${undoAction}` : "撤销",
        redoLabel: redoAction ? `恢复${redoAction}` : "恢复",
    };
}

function sameUndo(a: UndoMenuState, b: UndoMenuState): boolean {
    return a.canUndo === b.canUndo && a.canRedo === b.canRedo && a.showRedo === b.showRedo && a.undoLabel === b.undoLabel && a.redoLabel === b.redoLabel;
}

/**
 * Builds the real Anki menu structure (文件 / 编辑 / 视图 / 工具 / 帮助) with
 * zh-CN labels and shortcuts taken from core/ftl and core/qt/aqt/forms/main.ui.
 * Widths are measured from Anki 26.11 reference screenshots.
 */
export function buildAppMenus(undo: UndoMenuState = INITIAL_UNDO, pluginGroups: PluginMenuGroup[] = []): MenuBarMenu[] {
    const store = useAppStore.getState();
    const m = zhCN.menuItem;
    const sep: MenuEntry = { type: "separator" };

    const fileItems: MenuEntry[] = [
        { id: "switchProfile", label: m.switchProfile.label, accel: m.switchProfile.accel, shortcut: "Ctrl+Shift+P", testId: "menu-switch-profile", onSelect: () => store.openDialog("switchProfile") },
        sep,
        { id: "import", label: m.import.label, accel: m.import.accel, shortcut: "Ctrl+Shift+I", testId: "menu-import", onSelect: () => store.openDialog("import") },
        { id: "export", label: m.export.label, accel: m.export.accel, shortcut: "Ctrl+E", testId: "menu-export", onSelect: () => store.openDialog("export") },
        sep,
        { id: "createBackup", label: m.createBackup.label, accel: m.createBackup.accel, testId: "menu-create-backup", onSelect: () => store.openDialog("createBackup") },
        { id: "restoreBackup", label: m.restoreBackup.label, accel: m.restoreBackup.accel, testId: "menu-restore-backup", onSelect: () => store.openDialog("restoreBackup") },
        sep,
        { id: "exit", label: m.exit.label, accel: m.exit.accel, shortcut: "Ctrl+Q", testId: "menu-exit", onSelect: actions.exitAction },
    ];

    // Labels come from the undo status (no "(&U)" / "(&R)" mnemonic: Qt
    // replaces the action text in update_undo_actions), so no accel here.
    const editItems: MenuEntry[] = [
        {
            id: "undo",
            label: undo.undoLabel,
            disabled: !undo.canUndo,
            shortcut: "Ctrl+Z",
            testId: "menu-undo",
            onSelect: actions.undoAction,
        },
    ];
    if (undo.showRedo) {
        editItems.push({
            id: "redo",
            label: undo.redoLabel,
            disabled: !undo.canRedo,
            shortcut: "Ctrl+Shift+Z",
            testId: "menu-redo",
            onSelect: actions.redoAction,
        });
    }

    const viewItems: MenuEntry[] = [
        { id: "fullScreen", label: m.fullScreen.label, accel: m.fullScreen.accel, shortcut: "F11", testId: "menu-fullscreen", onSelect: actions.toggleFullscreen },
        sep,
        { id: "zoomIn", label: m.zoomIn.label, accel: m.zoomIn.accel, testId: "menu-zoom-in", onSelect: actions.zoomIn },
        { id: "zoomOut", label: m.zoomOut.label, accel: m.zoomOut.accel, testId: "menu-zoom-out", onSelect: actions.zoomOut },
        { id: "resetZoom", label: m.resetZoom.label, accel: m.resetZoom.accel, shortcut: "Ctrl+0", testId: "menu-reset-zoom", onSelect: actions.resetZoom },
    ];

    const toolsItems: MenuEntry[] = [
        { id: "studyDeck", label: m.studyDeck.label, shortcut: "/", testId: "menu-study-deck", onSelect: () => store.openDialog("studyDeck") },
        { id: "createFiltered", label: m.createFiltered.label, shortcut: "F", testId: "menu-create-filtered", onSelect: () => store.openDialog("createFiltered") },
        sep,
        { id: "checkDatabase", label: m.checkDatabase.label, accel: m.checkDatabase.accel, testId: "menu-check-database", onSelect: () => store.openDialog("checkDatabase") },
        { id: "checkMedia", label: m.checkMedia.label, accel: m.checkMedia.accel, testId: "menu-check-media", onSelect: () => store.openDialog("checkMedia") },
        { id: "emptyCards", label: m.emptyCards.label, testId: "menu-empty-cards", onSelect: () => store.openDialog("emptyCards") },
        sep,
        { id: "addons", label: m.addons.label, shortcut: "Ctrl+Shift+A", testId: "menu-addons", onSelect: () => store.openDialog("addons") },
        sep,
        { id: "noteTypes", label: m.noteTypes.label, shortcut: "Ctrl+Shift+N", testId: "menu-note-types", onSelect: () => store.openDialog("noteTypes") },
        { id: "checkUpdates", label: m.checkUpdates.label, testId: "menu-check-updates", onSelect: () => store.openDialog("checkUpdates") },
        { id: "preferences", label: m.preferences.label, accel: m.preferences.accel, shortcut: "Ctrl+P", testId: "menu-preferences", onSelect: () => store.openDialog("preferences") },
    ];
    if (pluginGroups.length > 0) {
        toolsItems.push(sep);
        for (const group of pluginGroups) {
            toolsItems.push({
                id: `plugin:${group.pluginId}`,
                label: group.pluginName,
                testId: `menu-plugin-${group.pluginId}`,
                submenu: group.items.map((item) => ({
                    id: item.id,
                    label: item.label,
                    checked: item.checked,
                    disabled: item.disabled,
                    testId: item.testId,
                    onSelect: item.onSelect,
                })),
            });
        }
    }

    const helpItems: MenuEntry[] = [
        { id: "guide", label: m.guide.label, accel: m.guide.accel, shortcut: "F1", testId: "menu-guide", onSelect: actions.openHelp },
        { id: "installApp", label: m.installApp.label, testId: "menu-install-app", onSelect: () => void actions.installAppAction() },
        sep,
        { id: "support", label: m.supportAnki.label, accel: m.supportAnki.accel, testId: "menu-support", onSelect: actions.openSupport },
        { id: "about", label: m.about.label, testId: "menu-about", onSelect: () => store.openDialog("about") },
    ];

    return [
        { id: "file", label: zhCN.menu.file, accel: "F", items: fileItems, minWidth: 190, testId: "menubar-file" },
        { id: "edit", label: zhCN.menu.edit, accel: "E", items: editItems, minWidth: 150, testId: "menubar-edit" },
        { id: "view", label: zhCN.menu.view, accel: "V", items: viewItems, minWidth: 204, testId: "menubar-view" },
        { id: "tools", label: zhCN.menu.tools, accel: "T", items: toolsItems, minWidth: 210, testId: "menubar-tools" },
        { id: "help", label: zhCN.menu.help, accel: "H", items: helpItems, minWidth: 170, testId: "menubar-help" },
    ];
}

/**
 * Memoised menu definitions; items read the store lazily via getState().
 * Undo/redo status is refreshed (debounced) whenever the store changes or the
 * window regains focus; a failure (e.g. the ?mock backend) keeps the defaults.
 */
export function useAppMenus(): MenuBarMenu[] {
    const [undo, setUndo] = useState<UndoMenuState>(INITIAL_UNDO);
    const [pluginTick, setPluginTick] = useState(0);
    const view = useAppStore((s) => s.view);

    useEffect(() => subscribePlugins(() => setPluginTick((n) => n + 1)), []);
    const pluginGroups = useMemo(() => getPluginToolsMenuGroups(), [pluginTick]);

    useEffect(() => {
        let cancelled = false;
        let timer: number | null = null;
        const refresh = () => {
            if (timer != null) window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                timer = null;
                getUndoStatus()
                    .then((status) => {
                        if (!cancelled) {
                            const next = undoMenuState(status);
                            setUndo((prev) => (sameUndo(prev, next) ? prev : next));
                        }
                    })
                    .catch(() => {
                        /* backend not ready (?mock) — keep the initial disabled state */
                    });
            }, 120);
        };
        refresh();
        const unsubscribe = useAppStore.subscribe(refresh);
        window.addEventListener("focus", refresh);
        return () => {
            cancelled = true;
            if (timer != null) window.clearTimeout(timer);
            unsubscribe();
            window.removeEventListener("focus", refresh);
        };
    }, [view]);

    return useMemo(() => buildAppMenus(undo, pluginGroups), [undo, pluginGroups]);
}
