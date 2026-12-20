/**
 * Simplified Chinese strings extracted from the official Anki FTL files:
 *   core/ftl/qt-repo/desktop/zh-CN/*.ftl
 *   core/ftl/core-repo/core/zh-CN/*.ftl
 * Only the subset used by the shell is listed here; keys mirror FTL ids so
 * later modules can extend this file or plug a full FTL loader.
 *
 * The exported `zhCN` object is wrapped with localize(): string properties are
 * translated through __t() on read, so existing `zhCN.actions.decks` call
 * sites render in the active language while this file stays the zh-CN source.
 */
import { __t, localize } from "@/i18n/runtime";

const zhCNSource = {
    appName: "Anki",

    // qt-accel.ftl / menus
    menu: {
        file: "文件",
        edit: "编辑",
        view: "视图",
        tools: "工具",
        help: "帮助",
    },
    menuItem: {
        switchProfile: { label: "切换账户", accel: "S" },
        import: { label: "导入", accel: "I" },
        export: { label: "导出", accel: "E" },
        createBackup: { label: "创建备份", accel: "B" },
        restoreBackup: { label: "恢复备份", accel: "R" },
        exit: { label: "退出", accel: "X" },
        undo: { label: "撤销", accel: "U" },
        redo: { label: "重做", accel: "R" },
        fullScreen: { label: "打开/关闭全屏显示", accel: "F" },
        zoomIn: { label: "放大", accel: "I" },
        zoomOut: { label: "缩小", accel: "O" },
        resetZoom: { label: "重置缩放", accel: "R" },
        studyDeck: { label: "选择牌组学习…" },
        createFiltered: { label: "创建筛选牌组…" },
        checkDatabase: { label: "检查数据库", accel: "C" },
        checkMedia: { label: "检查媒体", accel: "M" },
        emptyCards: { label: "清理空卡片…" },
        addons: { label: "插件" },
        installApp: { label: "安装应用…" },
        noteTypes: { label: "管理笔记模板" },
        checkUpdates: { label: "检查更新" },
        preferences: { label: "设置", accel: "P" },
        guide: { label: "帮助文档", accel: "G" },
        supportAnki: { label: "支持 Anki", accel: "S" },
        about: { label: "关于 Anki" },
    },

    // actions.ftl / qt-misc.ftl
    actions: {
        decks: "牌组",
        add: "添加",
        browse: "浏览",
        stats: "统计",
        sync: "同步",
        new: "未学习",
        learn: "学习中",
        review: "待复习",
        options: "选项",
        rename: "重命名",
        renameDeck: "重命名牌组",
        export: "导出",
        delete: "删除",
        studyNow: "开始学习",
        customStudy: "自定义学习",
        getShared: "获取牌组",
        createDeck: "创建牌组",
        importFile: "导入文件",
        addDeck: "添加牌组",
        description: "描述",
        rebuild: "重建",
        empty: "清空",
        unbury: "取消搁置",
        shortcuts: { decks: "D", add: "A", browse: "B", stats: "T", sync: "Y" },
    },

    // decks.ftl
    decks: {
        addNewDeck: "添加新的牌组",
        newDeckName: "新牌组名称：",
        newName: "新名称：",
        createDeck: "创建牌组",
        renameDeck: "重命名牌组",
        deleteDeck: "删除牌组",
        deleteConfirm: (name: string) => `确定要删除牌组「${name}」吗？`,
        deleteNote: "该牌组及其所有子牌组中的卡片都会被删除。",
        studyDeck: "学习牌组",
        filter: "筛选：",
        chooseDeck: "选择牌组",
        noDeck: "[无牌组]",
        deck: "牌组",
    },

    // studying.ftl
    studying: {
        studyNow: "开始学习",
        customStudy: "自定义学习",
        options: "选项",
        toReview: "待复习",
        learning: "学习中",
        newCards: "未学习",
        showAnswer: "显示答案",
        again: "重来",
        hard: "困难",
        good: "良好",
        easy: "简单",
        edit: "编辑",
        more: "更多",
        buryCard: "搁置卡片",
        suspendCard: "暂停卡片",
        flagCard: "旗标卡片",
        deleteNote: "删除笔记",
    },

    // statistics.ftl: studied today line
    studiedToday: (cards: number, seconds: number) => {
        const span = formatTimeSpan(seconds);
        const perCard = cards > 0 ? Math.round((seconds / cards) * 10) / 10 : 0;
        const perCardText = Number.isInteger(perCard) ? String(perCard) : perCard.toFixed(1);
        return __t("今天在 {span}学习了 {cards} 张卡片（平均每张卡片 {perCard} 秒）", {
            span,
            cards,
            perCard: perCardText,
        });
    },

    // qt-misc.ftl
    misc: {
        shortcutKey: (val: string) => __t("快捷键：{val}", { val }),
        chooseNoteType: "选择笔记模板",
        configure: "设置界面语言和选项",
        noUndo: "没有可撤销的操作",
        noRedo: "没有可恢复的操作",
        sync: "同步",
        stats: "统计",
        browse: "浏览",
    },

    // sync.ftl
    sync: {
        title: "同步",
        ankiwebId: "AnkiWeb 账号：",
        password: "密码：",
        signIn: "登录",
        accountRequired: "请登录 AnkiWeb 账户以在设备间同步卡片。",
        syncing: "正在同步…",
        synced: "已同步",
        notSynced: "尚未同步",
        syncRequired: "需要同步",
        fullSyncRequired: "需要完整同步",
        note: "同步功能将在接入 AnkiWeb 或自建同步服务器后可用。",
    },

    // dialogs / misc UI
    dialog: {
        ok: "确定",
        cancel: "取消",
        close: "关闭",
        save: "保存",
        delete: "删除",
        help: "帮助",
        name: "名称：",
        add: "添加",
    },

    tips: {
        previousCard: "快捷键：左方向键",
        nextCard: "快捷键：右方向键或 Enter 键",
    },
} as const;

/** The zhCN object, with strings translated through __t() at read time. */
export const zhCN = localize(zhCNSource);

function formatTimeSpan(seconds: number): string {
    if (seconds < 60) return __t("{n} 秒内", { n: Math.round(seconds) });
    if (seconds < 3600) return __t("{n} 分内", { n: Math.round(seconds / 60) });
    if (seconds < 86400) return __t("{n} 小时内", { n: Math.round(seconds / 3600) });
    if (seconds < 86400 * 30) return __t("{n} 天内", { n: Math.round(seconds / 86400) });
    if (seconds < 86400 * 365) return __t("{n} 个月内", { n: Math.round(seconds / (86400 * 30)) });
    return __t("{n} 年内", { n: Math.round(seconds / (86400 * 365)) });
}

/** Flattens a parenthesised mnemonic: ("文件", "F") -> "文件(F)". */
export function withAccel(label: string, accel?: string): string {
    return accel ? `${label}(${accel})` : label;
}

/** Formats a keyboard shortcut for tooltips, e.g. "快捷键：Ctrl+Shift+N". */
export function shortcutTip(shortcut: string): string {
    return __t("快捷键：{val}", { val: shortcut });
}
