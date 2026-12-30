/**
 * Anki Web NG built-in plugin catalog.
 *
 * These are unofficial, user-made web recreations of popular desktop add-ons,
 * maintained by the Anki Web NG project. They are NOT Anki official plugins and
 * are not affiliated with Anki or the original add-on authors.
 *
 * Each entry maps to a single-file ES module shipped in `public/plugins/`.
 * The `name` field must match the `manifest.name` exported by that file so the
 * Add-ons dialog can detect an already-installed copy.
 */

export interface BuiltinPluginEntry {
    /** Stable short id (also the file basename without `.js`). */
    slug: string;
    /** Script file name under `public/plugins/`. */
    file: string;
    /** Display name; must equal the plugin module's manifest.name. */
    name: string;
    /** Short Chinese description (translated via __t in the dialog). */
    description: string;
    /** Reference to the desktop add-on this is an unofficial recreation of. */
    original: string;
}

export const BUILTIN_PLUGINS: BuiltinPluginEntry[] = [
    {
        slug: "auto-sync",
        file: "auto-sync.js",
        name: "Auto Sync（自动同步）",
        description: "按原 Auto Sync 逻辑自动同步：操作后等待、空闲时后台同步、复习/打开窗口时避开打断；提供选项、可拖动日志窗口与 Tools 菜单入口。",
        original: "Auto Sync（501542723）",
    },
    {
        slug: "enhance-main-window",
        file: "enhance-main-window.js",
        name: "Enhance main window（网页版复刻 · 非官方）",
        description: "在牌组浏览页追加统计列（今日待学、各状态复习/学习/新卡、到期、成熟/年轻、旗标、进度条等），支持逐列显示、拖拽排序、子牌组范围、颜色与悬浮说明、JSON 配置编辑导出。",
        original: "Enhance main window（877182321）",
    },
    {
        slug: "fsrs-helper",
        file: "fsrs-helper.js",
        name: "FSRS Helper（网页版复刻）",
        description: "重算、推迟/提前、分散兄弟卡、轻松日、休息日、待学分布、统计页注入、fsrs-D/S/R 模板过滤器、Browser Target R 列（可排序）、Tools 菜单与外链等。",
        original: "FSRS Helper（open-spaced-repetition/fsrs4anki-helper）",
    },
    {
        slug: "hide-mouse-cursor",
        file: "hide-mouse-cursor.js",
        name: "隐藏鼠标指针（Hide Mouse Cursor）",
        description: "复习或全屏时自动隐藏鼠标指针，移动鼠标即恢复；隐藏时吞掉点击/悬停/滚轮并清除悬停提示，可在左下角按钮或 Tools 菜单设置。",
        original: "Hide Mouse Cursor（694959714）",
    },
    {
        slug: "progress-bar",
        file: "progress-bar.js",
        name: "Progress Bar（复习进度条，非官方网页版复刻）",
        description: "复习页进度条：已通过/总数、百分比、剩余张数、预计剩余时间；支持 V1/V2/V3 计数、渐变主题、反向进度、颜色与权重，并随撤销/重做回退。",
        original: "Progress Bar for Anki（Shige 修改版）",
    },
    {
        slug: "review-heatmap",
        file: "review-heatmap.js",
        name: "Review Heatmap（非官方网页版复刻）",
        description: "牌组浏览、概览与统计窗口中的 GitHub 风格复习热力图与未来到期预测，支持年历/时间线、连续天数统计、主题配色、忽略日期、排除牌组、SQL 过滤与 Snanki 小游戏。",
        original: "Review Heatmap（1771074083）",
    },
    {
        slug: "swiftanki",
        file: "swiftanki.js",
        name: "SwiftAnki 快捷键复刻（非官方）",
        description: "牌组浏览快捷键：↑/↓ 切换牌组、←/→ 折叠或展开、O 打开选项菜单、S/Enter 打开、D 返回、A 添加、B 浏览、T 统计、Y 同步，并附快捷键说明面板。",
        original: "SwiftAnki",
    },
    {
        slug: "toggle-front-back",
        file: "toggle-front-back.js",
        name: "Toggle front and back card（网页版复刻）",
        description: "复习界面按 c 或 Ctrl+; 在问题（正面）与答案（背面）之间真实切换，可再次按键恢复。",
        original: "Toggle front and back card（1240106570）",
    },
];

/** Absolute URL of a built-in plugin script for the given app origin/base URL. */
export function builtinPluginUrl(entry: BuiltinPluginEntry, origin: string, baseUrl = "/"): string {
    const base = baseUrl && baseUrl.endsWith("/") ? baseUrl : `${baseUrl || "/"}/`;
    return new URL(`${base}plugins/${entry.file}`, origin).toString();
}

/** Whether an installed plugin record corresponds to this catalog entry. */
export function isBuiltinPluginInstalled(
    entry: BuiltinPluginEntry,
    installed: Array<{ name: string }>,
): boolean {
    return installed.some((plugin) => plugin.name === entry.name);
}
