# 网页版复刻插件（非官方 · 用户自制）

> **免责声明（请先阅读）**
>
> 本页列出的 8 个浏览器 JS 插件是**用户自制的网页版复刻**，仅用于 `ankiweb-ng` 这个浏览器版 Anki 项目；它们**与 Anki 官方（Ankitects）、AnkiWeb，以及下列原桌面插件的作者均无任何关联，也未获其认可、授权或背书**。
>
> - 原桌面插件的名称、创意、界面与代码版权归各自原作者所有；这里只按网页版能力做了近似重写，并非官方移植，也不是原插件的 `.ankiaddon` 桌面插件（那些无法在浏览器中运行，详见 [PLUGINS.md](./PLUGINS.md)）。
> - 功能与交互可能与原插件不同，部分桌面端能力受浏览器/核心接口限制未实现；每个插件的面板或元信息中也会标注「非官方自制 · 与官方无关」。
> - 所有插件以单文件 ES module 形式放在 `public/plugins/`，拥有与页面相同的 JavaScript 权限；请只安装你信任的代码。

## 安装与使用

1. 启动本项目（`pnpm dev`，或访问部署后的站点）。
2. 打开主窗口菜单 **工具 → 插件**（快捷键 `Ctrl+Shift+A`）。
3. 插件管理窗口按桌面原版布局：左侧为已安装插件列表，右侧为按钮列（获取插件… / 本地安装… / 从 URL 安装… / 插件设置 / 重新加载 / 启用/禁用 / 删除）。安装方式：
   - **获取插件…**：打开一个**新的独立浏览器窗口**（`/plugin-catalog?popup=1`，不是应用内弹窗），即「Anki Web NG 插件」窗口；由本项目维护的 `src/features/plugins/catalog.ts` 列出下列 8 个非官方自制网页版插件，点击「安装」即可；已安装的条目显示「已安装」。其他同源窗口通过 `storage` 事件自动同步插件列表。它们**不是** Anki 官方插件，与 Anki 官方及原作者无关。原「安装示例插件」及两个示例插件已被移除；
   - **从 URL 安装…**：在弹出的小窗口中填入 `<站点地址>/plugins/<文件名>.js`（例如 `http://127.0.0.1:5173/plugins/review-heatmap.js`）；
   - **本地安装…**：直接选择仓库里的 `public/plugins/<文件名>.js`。
4. 右侧还提供**检查更新**（`data-testid="plugin-check-updates"`）：刷新已安装内置插件（`public/plugins/*.js` 当前版本）与从 URL 安装的插件（保存的源地址），更新后保留启用状态与设置，并提示更新数量或「没有可用更新。」。
5. 安装后插件立即生效；刷新页面会自动恢复。在左侧列表选中插件后，可在右侧启用/禁用、重新加载、删除，或点击**插件设置**（仅对有设置界面的插件可用）打开**宿主统一的设置弹窗**（`dialog-plugin-settings`：标题=插件名、关闭/底部/外框由宿主控制；插件只能自定义弹窗内部内容）。有 Tools 菜单项的插件由宿主归类为 **工具 → <插件名> → 子项**；插件不再在主界面绘制自己的按钮/徽标/悬浮按钮（如 Auto Sync 徽标、FSRS/SwiftAnki FAB、Progress Bar 主窗口入口、Hide Mouse Cursor 左下按钮等均已移除，相关设置仍可从 Add-ons → 插件设置或 Tools 子菜单打开）。
6. 插件 manifest 名称/作者/描述、插件内全部文案与注释均为**英文优先**（英文原名，如 `Auto Sync`、`Enhance main window`、`FSRS Helper`、`Hide Mouse Cursor`、`Progress Bar`、`Review Heatmap`、`SwiftAnki`、`Toggle front and back card`）；插件管理/自制插件列表的界面文字仍随应用语言本地化。已安装的旧版内置插件（旧中文名称/旧源码，或媒体同步带来的旧记录）会在启动/应用远端媒体后按 `public/plugins/*.js` 当前版本自动迁移更新（保留 id、启用状态与 `ankiweb-ng.plugin.*` 设置），不再残留旧中文界面。

也可以运行静态校验：`node scripts/check-web-plugins.mjs`。

## 媒体同步：插件列表与设置

> 注意：这是 `ankiweb-ng` 自行实现的**非官方**同步方案，不是 Anki 官方插件生态功能；数据通过用户自己的 AnkiWeb 账号（或所配置的同步服务器）的官方**媒体同步**通道保存，本项目的 relay 仍然无状态、不存储任何数据。

已安装插件列表与设置会镜像到当前 profile 的 `collection.media` 目录中的两个 JSON 文件，并跟随官方媒体同步跨设备同步：

| 文件 | 内容 |
| --- | --- |
| `collection.media/_ankiweb_ng_plugins.json` | 已安装插件记录（id/name/version/author/description/源码/启用状态/安装时间） |
| `collection.media/_ankiweb_ng_settings.json` | 设置快照：全部插件设置 `ankiweb-ng.plugin.*`，以及网页外观/使用偏好的白名单（主题、语言、复习面板偏好、去干扰、缩放、检查更新、同步偏好、`ankiweb-ng.browse.*`） |

- 文件名以下划线开头：既会参与媒体同步，又不会被 Anki 的「检查媒体」列为未使用文件（core 的媒体检查忽略 `_` 前缀文件）。
- **拉取**：应用启动、加载插件之前读取上述媒体文件；若媒体文件更新（`updatedAt` 更新）则应用：插件列表被采用（新增/删除/启停/源码变更会即时加载或卸载插件），设置写入 localStorage 并重新加载已加载插件，主题立即应用；语言等需刷新页面后生效。
- **推送**：安装/启停/删除插件或修改插件/网页设置后自动写入媒体文件（防抖；同一文件两次写入至少间隔约 1 秒，避免媒体同步的秒级 mtime 比较跳过更新）。每次点击同步前还会先 flush 未写入的本地变更；同步完成后（含后台媒体同步结束）重新读取媒体文件以应用其他设备带来的更新。
- **冲突**：基于文件内 `updatedAt` 的 last-write-wins；本地未推送的较新改动优先推送，否则采用远端快照。建议同一时间只在一台设备编辑插件列表/设置。
- **前提**：同步偏好中的「同时同步音频和图片」（`syncMedia`，默认开启）必须开启，且需要已登录 AnkiWeb（或自建/自配置同步服务器）。媒体同步完成前，改动只存在本机。
- **隐私**：同步账号凭据（`ankiweb-ng.sync.<profileId>` 等）与自定义同步地址不会被写入设置文件；但插件源码与插件设置会随媒体文件保存到 AnkiWeb 的媒体存储中，其他能访问该账号的客户端可见。
- 同步相关元数据（每个 profile 的 `base/localUpdatedAt/dirty`）保存在本地 `localStorage["ankiweb-ng.mediaSync.<profileId>.plugins|settings"]`，不会同步。

## 插件清单

| 原 addon ID | 原桌面插件 | 原作者/来源 | 网页版文件 | 网页版还原内容 |
| --- | --- | --- | --- | --- |
| 501542723 | Auto Sync | Robin Haupt（Auto-Sync-Anki-Addon） | `public/plugins/auto-sync.js` | 原版配置/状态机、syncNow 触发、设置内行内日志、Tools 子菜单项（无主界面徽标）、Worker/可见性补触发 |
| 877182321 | Enhance main window | Arthur Milchior | `public/plugins/enhance-main-window.js` | 41 项目录列 + 选项组 + 进度条列、逐列配置（含拖拽重排）、配置 JSON 编辑/导入导出、只读 SQL 原版精确统计（倒计时/subdeck=false/repeated 等）、原默认 14 列可套用 |
| 759844606 | FSRS Helper（Postpone & Advance & Easy Days & Disperse Siblings 等） | open-spaced-repetition/fsrs4anki-helper | `public/plugins/fsrs-helper.js` | Postpone/Advance/Disperse/Easy Days/Flatten/Future Due/Reschedule/Schedule Break/Steps Stats/Remedy/Reset + 统计页注入、Browser Target R 列、fsrs-D/S/R 模板过滤器、Tools 菜单、外链与数据集导出 |
| 694959714 | Hide Mouse Cursor | AnkiWeb 原作者（见目录页） | `public/plugins/hide-mouse-cursor.js` | 按原版：状态变化立即隐藏指针（无定时器）、移动显示、隐藏时全局拦截鼠标事件 + 复习区 CSS 盾 + hover 清理、Tools 菜单入口；`only_review`、`only_fullscreen` |
| 1708250053 | Progress Bar for Anki（Shige 修复版） | Shigeyuki（shigeyukey） | `public/plugins/progress-bar.js` | 复习/牌组浏览/概览停靠条、Waiting 状态、V1/V2/V3/V3-All（只读 SQL/Graphs 降级）、21 套渐变主题、反向进度、双文字色、style 近似、五标签设置/日志/链接 |
| 1771074083 | Review Heatmap | Glutanimate | `public/plugins/review-heatmap.js` | 主/牌组/统计三屏注入、年历/连续时间线、全历史、未来到期预测、只读 SQL limcdel/limresched 过滤、贡献弹窗/外链、Snanki 小游戏、cal-heatmap 风格视觉与完整设置 |
| 1467361433 | SwiftAnki: Quick Anki Navigation | DerDemystifier | `public/plugins/swiftanki.js` | 牌组列表键盘导航/展开折叠、打开牌组、O 齿轮菜单、选项/添加/浏览/统计/同步；主内容焦点/焦点重定向/Enter 接管/行变化重滚（无主界面 FAB/面板） |
| 1240106570 | Toggle front and back card in Anki 2.1 | AnkiWeb 原作者（见目录页） | `public/plugins/toggle-front-back.js` | 复习时 `c` / `Ctrl+;` 真实在问题/答案状态间切换（宿主 reviewerShowQuestion 钩子；旧宿主回退正面快照） |

> 这里列出的作者/来源仅用于说明原桌面插件的出处，不代表他们参与、认可或支持本网页版复刻。

## 各插件说明

### Auto Sync（501542723）

- 对齐原插件配置与状态机：`Sync after`（默认 1 分钟）、空闲时同步间隔（默认 10 分钟）、`Strictly avoid interruptions`（默认开启）、配置版本号与旧字段迁移；0.2 分钟倒计时后进入同步定时器，活动/空闲计时与原版一致。
- 严格模式会检查并跳过：同步进行中、主窗口处于聚焦状态、打开了对话/辅助窗口、主窗口不在牌组浏览/概览页（含复习）；会记录原因并按 12 秒重试。
- 同步通过宿主新入口 `window.__ankiUi.syncNow()` 触发（走正常同步流程/登录提示/事件；主窗口被 `screen-layer` 覆盖、工具栏按钮不存在时也可用），旧宿主才回退点击工具栏同步按钮；监听 `sync:finished` 记录日志与上次结果（`Syncing`/`Sync completed` 等原版文本）；未登录时挂起等待登录而不是反复点击。
- 入口：**无主界面徽标/按钮**；通过 工具 → Auto Sync → Options…（`data-testid="menu-auto-sync-options"`）或 Show log…，或 工具 → 插件 → 选中 Auto Sync → 插件设置 打开宿主统一设置弹窗。设置内容含原版标签、`Show log ...` 行内只读日志（保留最近 100000 行，仅内存）、网页版附加高级选项；底部单行 unofficial 声明。
- 后台标签页：使用 Web Worker 唤醒定时器（不可用时退回主线程定时器），并在 `visibilitychange`/`focus`/`online`/`pageshow` 时立即补触发过期任务。
- 真正剩余限制：无法做 8.8.8.8 裸 TCP 联网探测（改用 `navigator.onLine` 与同步结果兜底，用户已认可不可行）；浏览器整体冻结/极端节流下定时仍可能延迟；未登录挂起属网页版防刷屏适配。

### Enhance main window（877182321）

- 完整列目录（41 项目录列 + 选项组单元格，覆盖原插件 34 项配置列）：牌组树列（today、cards seen today、learning now、review due/today/later、review、unseen、unseen later、unseen new、new today、cards…）；搜索列（learning card/later/all/today、buried、suspended、buried/suspended、mature、young、mature/young、undue、due tomorrow、reviewed today、flags、all flags、flag 0–4）；笔记列（notes、notes/cards、marked、leech）；统计列（repeated today、repeated）；进度条（Today/Total 预设，自定义 names 与预设按钮）；选项组（牌组预设名称，过滤牌组显示 Filtered）。基础数据来自核心 RPC，缺失时按可用接口近似并降级。
- 逐列配置：显示开关、顺序（**拖拽把手 + 上移/下移按钮**）、绝对数字/百分比/混合、是否含子牌组、自定义表头（支持 `<br>`）、颜色与默认列颜色、悬浮说明（默认/自定义/关闭）、复制列、恢复此列默认、删除列、添加目录列；表头 `th[data-awp-emw-col]` 也支持拖拽重排；可一键「套用原插件默认列」（原 14 个可见列与配置顺序）。
- **配置 JSON**：设置面板含配置 JSON 编辑区（`textarea[data-awp-json-input]`）：查看当前 v2 配置、应用（语法/未知列/重复/类型校验，失败不破坏当前配置）、格式化、复制、下载配置 JSON、下载桌面版 `config.json` 格式、从本地文件导入、重置编辑区；兼容 v1 迁移与原桌面 `config.json` 格式。
- **精确 SQL 统计（默认开启 `useSql`）**：通过只读 `AnkidroidService.RunDbCommand`（纯 SELECT）移植原版 `tree.py`/`node.py` 的查询与派生公式（cards 聚合、revlog 今日/全历史、notes/marked/leech、flags/due tomorrow/learning 拆分/mature/young/unseen/buried/suspended/cards/undue 等），`learning now=0` 恢复原版 `[Xm]/[Xs]` 倒计时（1s tick），`subdeck=false` 亦为精确统计；可选查询按需触发（默认只跑 cards + marked，repeated/notes/leech 等启用时才查询）；SQL 失败/无核心/mock 自动回退 RPC 搜索方案并提示，面板显示降级状态。
- 全局设置：cap value（数字上限/`+`/`N+`）、dot in numbers（默认开）、color zero（默认隐藏）、隐藏父牌组数值（及仅子牌组展开时）、option 开关、允许扩展列搜索、自动刷新间隔（默认 30s）、空牌组/含空子牌组/标记/结束等牌组名着色与修饰符号、原插件默认列复原等。
- 性能与降级：默认仅显示 5 个牌组树列（today、learning now、review、new today、cards），搜索/笔记/统计列按需启用；只查询可见行，并发 ≤2，带缓存 TTL 与失败冷却；可见行 >120 或连续失败时自动隐藏对应来源并在面板提示；`book symbol` 同原版保留但不生效。
- 宿主能力：桌面 Anki 原生的**牌组行拖拽改父牌组**现由网页宿主提供（`tr.deck-row[draggable]` 拖到其他牌组行或顶部 `deck-top-level-drop`，调用 `DecksService.ReparentDecks` 并刷新）；本插件表头列拖拽与其互不冲突。原版样式的 HTML 多行悬浮说明（表头/单元格/进度条分段，支持 `<br>` 与安全内联标签、自动定位、Esc/滚动/点击隐藏）已实现，以自定义浮层替代原生 `title` 拍平。
- 仍剩余：无核心/mock 或 SQL 不可用回退时倒计时与 revlog 列为近似并提示；原 README 之外的自定义 CSS 配置键（不在原 config.schema/config.json 中）未实现；`book symbol` 同原版不生效；选项组以带表头独立列呈现；悬浮说明仅支持安全内联排版标签（属性/链接/图片/脚本被剔除）。默认设置保存在 `localStorage["ankiweb-ng.plugin.enhance-main-window"]`（v1 配置自动迁移）。

### FSRS Helper（759844606）

- 入口：右下角 `FSRS Helper` 悬浮按钮打开面板（面板分节：Reschedule、Schedule Break、Postpone、Advance、Disperse Siblings、Easy Days、Flatten、Future Due、Steps Stats、Remedy、Reset、设置/说明），Esc 关闭、Tab 焦点循环并隔离应用快捷键。
- **Reschedule**：逐卡通过 `SchedulerService.ComputeMemoryState` 按完整复习历史重算 S/D/decay，再按原版间隔公式与期望保留率计算新间隔，支持 `days_to_reschedule`/阈值/覆盖手动到期日、模糊与负载均衡/轻松日重排；复习卡更新间隔与到期日，非复习卡只更新记忆状态；预览→确认→分批 `CardsService.UpdateCards`→刷新。
- **Schedule Break**：按原版窗口与分配算法把休息日到期卡均摊到分散日并平衡既有卡片；预览确认，写自定义数据 `v=reschedule`，可 Ctrl+Z。
- **Postpone/Advance**：按天数走 `SchedulerService.SetDueDate`；原版按卡片数按 FSRS 保留率损失排序后走 `UpdateCards`。**Disperse Siblings** 用原版模糊区间/最大最小间隔；**Flatten** 把积压/超限卡填到每日上限。
- **Easy Days**：星期权重默认跟随牌组预设 `easyDaysPercentages`，支持特定日期列表（`YYYY-MM-DD`，拒绝过去日期）、原版「重算未来 35 天到期卡」与「特定日期避开」语义，以及简化「仅移动」模式。
- **Steps Stats**：只读 `RunDbCommand` 查询 revlog，按原版 4 条统计计算 Q1/Q2/Q3、R1–R4、总保留率与拟合稳定性，按原版阈值推荐学习/重新学习步骤（支持全部/一年/一月范围与当前牌组预设聚合）。
- **Remedy Hard Misuse**：按日期/作用范围查找 `ease=2` 的 revlog，经 `AnkidroidService.RunDbCommand` 事务改为 `ease=1, usn=-1`；强确认 + 勾选确认，记录最近一次可反向恢复（`undo remedy`）；失败自动 rollback。**Reset**：清除卡片自定义数据（可撤销）或按原版条件事务删除手动改期 revlog（不可撤销，强确认）。
- **模板字段过滤器 `fsrs-D` / `fsrs-S` / `fsrs-R`**：通过宿主 `api.registerFieldFilter` / `api.registerFieldFilterPreparer` 实现（支持 `{{text:Field|fsrs-D}}` 与空字段 `{{fsrs-D}}`；渲染前按 cardId 预取 `CardsService.GetCard` 的 memory_state/ivl 与 `SchedTimingToday`，按原版 `dsr_state.py` 输出 S、D、R；无 memory_state 输出空串；旧宿主无该 API 自动跳过；覆盖复习渲染与 Browse 预览）。答题后 `display_memory_state` 仍以 D/S/R 浮层显示。
- **统计页注入**：在统计窗口 `.stats-scroll` 内注入 `[data-testid="awp-fsrs-helper-stats"]`：True Retention、FSRS Stats（卡片数/总时间/知识获取率）、保留率 SVG 图表、Steps Stats（`show_steps_stats` 控制；默认未启用时显示提示）；遵循 `show_true_retention`/`fsrs_stats`/`show_steps_stats`/`mature_ivl` 与统计范围/搜索/牌组，统计页交互、切屏/同步后防抖重算；只读 SQL，核心不支持时显示不可用卡。
- **Browser Target R 列**：在浏览窗口结果表注入 `Target R` 表头/列与每行单元格（卡片模式按 cardId、笔记模式按 noteId 首张有效卡；按 `power_forgetting_curve(ivl, memory_state.stability, -decay)` 显示百分比；未启用 FSRS/ivl<1/无 memory_state 显示不可用文本；12s 缓存上限 2500；虚拟滚动重绘自动补列；卸载移除列并恢复表宽）。**支持点击表头排序**：通过宿主 `api.registerBrowserSortValue("targetRetrievability", handler)` 注册客户端排序值，点击表头（或 Enter/Space）派发 `ankiweb-ng:browse-sort` 请求宿主排序（首点降序、再点切换升/降），监听 `ankiweb-ng:browse-sort-changed` 显示/清除 `data-awp-fsrs-sorted="asc|desc"` 与 ▲/▼ 指示，重排/重绘后自动恢复列与指示；N/A 按 -1 排序（降序排最后）。
- **Tools 菜单与链接**：在 Tools 菜单注入 FSRS Helper 平铺入口（打开面板、Reschedule、Schedule Break、Postpone、Advance、Flatten、Disperse、Easy Days、Steps Stats、Remedy/Undo、各自动开关、联系作者/评价/可视化/导出/推荐插件等）；所有外部链接仅在用户点击时 `window.open(..., "noopener,noreferrer")`，无静默请求；可视化 URL 带当前牌组 FSRS 参数与期望保留率。
- **ExportDataset**：调用 `SchedulerService.ExportDataset` 并用 VFS 读取生成文件后 Blob 下载，失败时回退只读 SQL 生成 CSV 数据集并提示差异；面板新增「工具」区。
- 自动化开关（同步后自动重算/分散、复习后自动分散、自动分散兄弟卡等）与自定义数据标记 `v=postpone/advance/disperse/easy_days/flatten/reschedule` 按原插件实现；设置存 `localStorage["ankiweb-ng.plugin.fsrs-helper"]`。
- 仍剩余/注意：`campaign`（原版 2026 版通过 `aqt.donation_campaign` 接入桌面捐赠活动/数据上传）依赖桌面框架与外部服务，网页版未包含且无静默上报；Remedy/清除手动改期依赖 `RunDbCommand` 写入 revlog，操作前请确认并做好备份；`remedyRecord` 也存于设置对象中并会随设置同步；Target R 排序缓存 12s、为 DOM 追加列（不进入宿主列菜单；笔记模式取第一张有效卡排序）。

### Hide Mouse Cursor（694959714）

- 按原插件行为实现：**没有定时器**；在适用范围内（`only_review` 时仅复习界面、`only_fullscreen` 时仅全屏/网页版全屏标记）每次复习状态变化（显示答案、切卡、进入复习）立即隐藏鼠标指针，并在隐藏瞬间清理 hover/tooltip。
- 隐藏状态下首次 `mousemove`/`pointermove` 在页面任意位置立即恢复显示并正常传递事件，之后保持可见，直到下一次复习状态变化；隐藏期间按原版 `QApplication` 事件过滤器语义**全局**拦截鼠标按下/释放/双击/滚轮/hover/触摸/右键菜单等事件（`click detail=0` 的键盘激活与插件自身 UI 放行，键盘快捷键完全不拦截），同时在复习区域保留 `pointer-events:none` CSS 盾并在隐藏瞬间清理 hover/tooltip；浏览器原生 UI（地址栏/标签栏）不可控。
- 模态弹窗/窗口/菜单/同步阻塞层打开时显示指针，关闭后不会自动重新隐藏（同原插件 `_apply_scope_change` 语义）。
- 设置：`Only on the Review screen`（默认开）、`Only when fullscreen`（默认开），通过 工具 → Hide Mouse Cursor → `Hide Cursor Settings…`（`data-testid="menu-hide-cursor-settings"`）或 插件设置 打开宿主统一设置弹窗（无左下角自绘按钮/面板）；配置保存在 `localStorage["ankiweb-ng.plugin.hide-mouse-cursor"]`；全屏判断使用浏览器 Fullscreen API 或网页版全屏标记 `.app-root.is-fullscreen`。
- 其余说明：设置面板为即时保存 + 关闭（非原版 OK/Cancel 模态，保持现有选择器与即时生效）；Tools 菜单项由宿主 React 菜单渲染为 Hide Mouse Cursor 子菜单（支持鼠标与键盘导航）。

### Progress Bar for Anki（1708250053）

- 进度条显示在**复习页、牌组浏览页与概览页**（单实例节点在 `[data-testid="reviewer"]`、`[data-testid="deck-browser"]`、`[data-testid="overview-view"]` 之间按视图移动；**默认顶部停靠**（`position=top`，与原版 `show_progress_bar_on_bottom=false` 一致），可在设置切换底部；顶部/底部均以绝对定位覆盖在顶部留白/底部按钮上方区域，不占用牌组列表流式布局，因此注入时不产生 layout shift，也不遮挡牌组表/概览/评分栏）；牌组浏览显示全部牌组，概览/复习按原版 `del_deck_id`/`set_deck_id`/`update_all_decks` 语义显示当前牌组或全部牌组；Statistics/Browse 等子窗口不显示。默认显示原版默认项：剩余卡片数、预计剩余时间（`Left N cards | Est. … min left`）；计数/百分比默认关闭可开启。
- **Waiting...** 状态：数据加载/初始化/重置/手动刷新期间显示 `Waiting...`（`data-waiting="true"`），就绪或兜底超时后恢复。
- 计数方式：`type_A` / `type_B` / `type_V3` / `type_V3_all_deck`。优先使用只读 `AnkidroidService.RunDbCommand` SQL 获取今日复习数（V2 `ease>=1`、V3 `ease>0 AND time>=1`、V3 单牌组 `JOIN cards` 范围、筛选牌组含 `revlog.type=3`）与近 N 天平均耗时；SQL 不可用/失败回退 `StatsService.Graphs`，再回退页面 DOM 计数/本次会话统计，并提示降级；`DecksService.DeckTree/GetCurrentDeck` 为牌组计数主来源。权重 `weight_new=2 / review=1 / learn=1`、`includeNew/include_review/include_learn/include_new_after_revs`、耗时参数 `sec_min_per_card=3`/`max=60`/`days_to_consider=4` 与原版一致。
- 外观与选项：原版 21 套渐变主题与自定义三色渐变、前景/背景色与透明度、文字内外双色（`text_color_light/dark` 自动明暗）、反向进度、圆角 0–9、厚度 4–50、整体不透明度、显示项开关、重置会话/牌组累计、恢复默认等；`style_name` 提供原版风格名（Default/Fusion/Windows/WindowsVista/macOS）的 CSS 近似（非 Qt 原生控件，面板注明）。面板分为 `1 显示`/`2 外观/时间`/`3 计数方式`/`日志`/`链接` 五个标签页：日志页显示数据源（SQL/Graphs/DOM/会话）、最近错误、更新记录、致谢与许可；链接页提供 RateThis/Patreon/Report/Shige Add-ons 按钮（仅点击时 `window.open(..., "noopener,noreferrer")`，不自动联网/弹窗）。配置存 `localStorage["ankiweb-ng.plugin.progress-bar"]`（兼容旧字段）。
- 入口：点击进度条或右键进度条、工具 → Progress Bar → Options…、或 插件设置 打开宿主统一设置弹窗；无主窗口入口按钮、无进度条齿轮、无 Shift+P（保持原版风格与宿主统一外框）。
- 撤销/重做：监听宿主 `undo:done` / `redo:done` 事件（payload `{scope:"app"|"review", direction, operation}`），按原版 `on_undo_done` 思路弹出答题批次并回退 V1/V2 牌组累计与无核心会话计数（按权重增量，不低于 0）；V2/V3 今日计数由 revlog 刷新校正；redo 恢复无核心会话最近撤销的答题记录；非答题撤销/无历史只刷新。
- 仍剩余：`style_name` 为 CSS 近似而非真实系统控件；原版 addons 远程网页未内嵌（以链接替代），自动评分/更新弹窗不自动弹出（改为日志与链接入口）；插件加载前/刷新前的答题历史没有本地内存记录可回退；同一刷新周期内连续多张答题合并为一个快照批次时单次撤销按批次总增量回退；极少数未覆盖语言的 app-scope 非标准 operation 可能只刷新不回退。

### Review Heatmap（1771074083）

- 三个注入位置：牌组浏览页（全库，应用排除牌组等设置；热力图插入在**牌组列表与 studied-today 下方**，与原版 `content.stats += heatmap_html` 一致，不占用列表上方空间）、概览页（当前牌组 `deck:"<名称>"`，标题未就绪回退 `deck:current`）、统计页面（跟随统计窗口的牌组/集合/搜索与近一年/全部范围）；可在设置中分别开关显示。
- 显示模式对齐原版：**年历概览**（按日历年以周为列、星期为行，可跨年翻页）与**连续时间线**（9 个月块），配合导航按钮 `[data-awp-rh="nav-prev|nav-home|nav-next"]` 与 Shift 行为（翻页最早/最晚、切换模式、循环配色）。
- 数据：优先通过只读 `AnkidroidService.RunDbCommand` 按原版 `activity.py` 语义查询 `revlog`（**`limcdel` 排除已删除卡片**、**`limresched` 排除手动改期 `ease>=1`**、牌组/排除牌组/历史起点等真正生效；针对 wasm 核心 SQLite 的 `localtime` 恒为 UTC 问题，用 JS 计算用户时区（含 DST）偏移区间并以 `UNION ALL` SQL 分桶，已用真实核心验证 Asia/Shanghai 与 America/New_York）；SQL 不可用/无核心/失败时回退 `StatsService.Graphs { search, days: 0 }` 并提示过滤开关不生效。支持历史限制 `limhist`、忽略此前日期、排除牌组（`DecksService.DeckTree` 含子牌组展开）；**未来到期预测**仍来自 `futureDue`（灰阶 q1–q10，受 `limfcst` 限制，点击 `prop:due=N`）。
- 配色/视觉贴近原版 cal-heatmap：格子 10px + padding 2px（步长 12）、方形、10px 标签、今天红描边、悬停描边 1px、深色 tooltip；保留原版 5 主题 10 色阶与暗色反转、动态阈值、空格色、预测灰阶；统计条按原版阈值着色（日均/学习天数/最长连续/当前连续/总复习）；点击复习日打开 Browse 查询（`prop:rated=0/-N`）。浏览器已打开时：in-app 窗口宿主合并 params 触发搜索，弹窗模式宿主通过 `postMessage` 转发新搜索并重新查询。
- **支持/贡献与 Snanki**：恢复心形贡献按钮（`[data-awp-rh="contrib"]`）打开「支持与贡献」弹窗（原插件页/评价、Patreon、bePatron、Ko-fi、Twitter、YouTube、帮助 Wiki、更新日志、仓库、署名与 Snanki 入口；仅点击时 `window.open`）；**Shift+点击心形按钮**打开移植自原版 `gui/extra.py` 的 **Snanki 小游戏**（canvas 300×300、原版配色/网格、分数/生命/最高分、按连续天数计算每日生命、目标提示、方向键/WASD、P 暂停、空格重开、Esc/关闭退出、游戏期间隔离宿主快捷键，状态存于设置对象的 `snanki` 字段并在 dispose 时清理）。
- 设置面板：宿主统一设置弹窗内按原版 General / Fine Tuning / About 三页组织：配色风格、日历模式、三屏可见性、连续统计显示、历史/预测限制、忽略日期、排除已删除/手动改期、排除牌组、恢复默认；配置存 `localStorage["ankiweb-ng.plugin.review-heatmap"]`（兼容旧字段）。
- 仍剩余：SQL 过滤依赖核心 `RunDbCommand`（不可用时回退 Graphs、过滤失效并提示）；统计窗口任意自定义搜索（非全库/`deck:current`/`deck:"名称"`）走 Graphs 回退；SQL 日界按浏览器本地时区（核心时区配置不一致时以浏览器为准，`rolloverHour` 来自 Graphs，失败时默认 4）；Snanki 与桌面原版在「生命耗尽/目标不足」时打开时机略有放宽并额外支持 WASD；SVG 重写未打包 d3/cal-heatmap，不保证逐像素一致；预测显示范围取决于核心 `futureDue`。

### SwiftAnki（1467361433）

- 牌组浏览页快捷键：`↑`/`Numpad8`/`K` 上一个牌组，`↓`/`Numpad2`/`J` 下一个牌组，`←`/`Numpad4`/`H` 与 `→`/`Numpad6`/`L` 折叠/展开当前牌组，`S`/`Enter`/`NumpadEnter` 打开当前牌组，`D` 回到牌组列表，`A` 添加笔记，`B` 浏览当前牌组，`T` 统计，`Y` 同步；`O` 与桌面版 `td.opts > a` 对齐，打开当前牌组的齿轮菜单（重命名/选项/导出/删除，方向键+Enter 可用）。`B`/`T` 在选中确认后分别使用 `deck:current` 查询（失败时退回按牌组名）。
- 当前行与网页版选中牌组同步（`SetCurrentDeck`/高亮 `.is-current`），选中行平滑滚动到可视区域（±3 行范围，进入/D/行集变化后延迟 500ms 重滚）；越界时滚动 ±20；进入牌组浏览页把焦点放到主内容区（对应原版 `mw.web.setFocus()`），`focusin` 会把工具栏/底栏/菜单栏/状态栏焦点移回主内容区，Enter/S 等由插件统一处理不再触发网页原生链接/按钮激活；输入框、对话框、其他窗口或菜单打开时自动禁用；与宿主已有快捷键在 capture 阶段协调避免双触发。
- 无主界面 FAB/面板；通过 插件设置 打开宿主统一设置弹窗（启用/禁用开关 + 快捷键列表）；配置保存在 `localStorage["ankiweb-ng.plugin.swiftanki"]`。
- 固有差异：浏览器保留键（Ctrl/Alt/Meta/Shift 与 IME 组合）不触发；网页版没有 Qt 独立 toolbar webview，以焦点容器与 `focusin` 重定向等效；原版顶部/底部负索引滚动 bug 未复刻。

### Toggle front and back card in Anki 2.1（1240106570）

- 仅在复习界面生效：按 `c`（大小写不敏感）或 `Ctrl+;`/`Cmd+;`，问题阶段显示答案，答案阶段**真实切换回问题状态**（对齐原插件 `_showAnswer` / `_showQuestion`）。
- 宿主页为插件提供了回到问题侧的动作：`window.__ankiUi.reviewerShowQuestion()` 或窗口事件 `ankiweb-ng:reviewer-show-question`；插件优先调用宿主钩子并确认 `data-phase` 回到 `question`，此时不显示额外 UI。
- 若宿主钩子不可用（旧宿主）才回退到「正面 HTML 快照临时替换」方案并显示「仅正面」小角标；无快照时降级隐藏 `#answer` 之后内容，仍不可用则轻提示，不报错。
- 保留输入框/弹窗/菜单/修饰键/IME 忽略、切卡与阶段变化清理和完整 dispose。

## 宿主为插件补齐的桌面能力

为尽量贴近桌面 Anki/原插件体验，网页宿主补充了以下非官方能力（详见 [PLUGINS.md](./PLUGINS.md)）：
- **牌组拖拽改父牌组**：牌组浏览页 `tr.deck-row` 可拖到另一牌组（成为子牌组）或顶部放置行（移到顶层），调用 `DecksService.ReparentDecks`；Enhance main window 的列拖拽与宿主行拖拽互不冲突。
- **撤销/重做插件事件**：`undo:done` / `redo:done`（`{scope:"app"|"review", direction, operation}`），供 Progress Bar 等插件对齐桌面 `state_did_undo` 行为。
- **模板字段过滤器与预取器**：`api.registerFieldFilter` / `api.registerFieldFilterPreparer`，支持 FSRS 的 `fsrs-D/S/R` 等自定义模板过滤器（复习与 Browse 预览渲染）。
- **Browser 插件排序列**：`api.registerBrowserSortValue` 与 `ankiweb-ng:browse-sort` / `browse-sort-changed` 事件，供 FSRS Target R 等插件追加列实现客户端排序。
- **同步触发入口**：`window.__ankiUi.syncNow()`，Auto Sync 在主窗口被覆盖/无工具栏按钮时也可触发正常同步流程。
- **统一设置弹窗与 Tools 分组**：`api.registerSettingsPanel(renderer)` 只渲染宿主弹窗内部内容（外框/标题/关闭/底栏由宿主控制），`api.openSettings()` 从 Tools 子项打开；`api.registerToolsMenu(items)` 渲染为 工具 → 插件名 → 子项；Add-ons→插件设置 与 API 使用同一个宿主弹窗 `dialog-plugin-settings`。Toggle front and back card 无设置界面，按钮禁用。
- **内置插件迁移与跨窗口同步**：启动/应用远端媒体后自动将旧版内置插件（旧名称/版本）更新为 `public/plugins/*.js` 当前英文版本，保留设置与启用状态；同源窗口通过 `storage` 事件同步插件安装/启停变化。
- **Get Add-ons 独立浏览器窗口**：`pluginCatalog` 窗口（`/plugin-catalog?popup=1`）强制以真实浏览器窗口打开并按插件清单安装。
- **弹窗复用查询**：已打开的 Browse 弹窗通过 `postMessage` 接收新搜索参数（热力图点击日期等）。

这些均为本项目自行实现/扩展，不属于 Anki 官方插件生态。

## 已知通用限制

- 所有插件都是网页版插件：单文件 ES module、无外部依赖与网络请求（除访问本应用自身接口）、通过 `localStorage` 保存配置；禁止出现桌面插件标记，不能安装 `.ankiaddon/.zip/.py`。
- 页面没有把 React/zustand 内部状态直接暴露给插件；插件只通过公开 DOM、宿主事件和 `window.__anki.rpc(...)` 等接口工作，因此界面细节可能随网页版更新而变化。
- 这些插件**不是**官方 Anki 插件，也不受 AnkiWeb 插件生态支持；请勿将本页内容误解为 Anki 官方功能。

## 验证

- 静态/导入检查：`node scripts/check-web-plugins.mjs`（检查大小上限、禁用桌面插件标记、单文件、manifest/setup、英文非官方声明、manifest 英文名、无中文字符（英文优先），并实际导入模块）。
- 真实浏览器集成测试：`pnpm exec playwright test e2e/web-plugins.spec.ts`（通过「从 URL 安装…」小窗口从 `/plugins/*.js` 安装全部 8 个插件，验证设置面板/热力图/增强列/快捷键/进度条/正反面切换/隐藏指针/FSRS 统计页与 Target R 排序/Snanki 等且无控制台报错）；`e2e/backup-plugins.spec.ts`（原版布局插件管理窗口、独立自制插件窗口、插件设置按钮、启用/禁用/删除与持久化）；`e2e/deck-drag.spec.ts`（宿主牌组拖拽改父牌组，并验证与 Enhance main window 插件共存）。
- 媒体同步集成测试：`pnpm exec playwright test e2e/plugin-media-sync.spec.ts`（验证插件列表与设置写入媒体文件、远端媒体快照在同步/启动时应用，以及主题/插件热加载）。
- 相关单元测试：`tests/core/vfs.test.ts`（目录 mtime 随子项变化，供媒体同步变更检测）、`src/features/plugins/__tests__/plugins.test.ts`、`src/features/sync/__tests__/sync-controller.test.ts`。

## 文件位置

- 源码/可安装文件：`public/plugins/*.js`（构建后位于 `dist/plugins/*.js`，即站点的 `/plugins/*.js`）。
- 公共常量与接口说明：[docs/PLUGINS.md](./PLUGINS.md)。
- 静态检查：`node scripts/check-web-plugins.mjs`。
- 集成测试：[e2e/web-plugins.spec.ts](../e2e/web-plugins.spec.ts)。
