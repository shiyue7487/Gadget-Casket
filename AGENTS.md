# Gadget-Casket（万物匣子）· 协作协议

独立 SillyTavern 前端扩展：统一输入区快捷入口，提供全局/角色快捷输入、隐藏楼层、间隔执行指令和头像图像增强。不依赖 Server Plugin，不修改其他扩展的源码或 manifest。

## 新会话必读项

1. 每次新会话先读本文件和同目录 `进度表.md`，以两者的当前事实、待办和协同锁为准。
2. 默认不读取项目记忆或通用记忆；只有用户明确要求回顾记忆时才读取相关条目。
3. 阅读 `manifest.json`、`dist/index.js`、`index.html`；按本次任务定位，不要无目的通读酒馆源码。
4. 修改前核对当前分支、工作区状态及进度表协同锁，保留已有未提交或未跟踪内容。

## 分支与版本（铁律）

- `main` = 正式版：`display_name: 万物匣子`，版本如 `1.0.0`。
- `dev` = 测试版：`display_name: 万物匣子(测试版)`，版本如 `0.1.0-dev.N`，面板标注「测试版」。
- **平时只做测试版**：每次改动（功能、修复、界面、文档）完成后，必须 commit 并 push 到 `dev`，不要攒着等下次。
- **只有用户明确说「更新正式版 / 合 main / 转正」时，才动 `main`**：届时把 `dev` 合入 `main`，去掉「(测试版)」标记，版本号转正式，再 push。用户没开口就绝不碰 `main`。
- 每次 push 后在下方「签名」记一条：日期、改了什么、dev 版本号、是否已实测。
- 远端：`origin` = `https://github.com/shiyue7487/Gadget-Casket`，`dev` 已跟踪 `origin/dev`；新改动直接 `git push` 即可，不要 force push。

## 项目事实

- 本地：`d:\tavern_extension_template-main\万物匣子Gadget-Casket`
- 预期酒馆安装目录：`third-party/Gadget-Casket`
- 当前版本：`0.1.0-dev.40`；`loading_order: 20`（在原生 Quick Reply 的 12 之后初始化）
- 文件：`manifest.json` / `index.html`（主题跟随样式与管理面板、原生皮肤弹层 DOM）/ `dist/index.js`（全部行为）
- 配置：`extension_settings.gadgetCasket`，结构版本 `schemaVersion: 2`，通过 `saveSettingsDebounced()` 保存。原生 QR 默认全部合并，`qrBindings` 按 QR 组名绑定角色；魔法棒逐项使用 `wandTucked` / `wandHidden`，悬浮按钮逐项使用 `fabTucked` / `fabQr` / `fabHidden`，旧 `entries.mode` 只用于首次迁移。自有全局/角色回复在 `quickReplies`，自动指令在 `automations`，隐藏旧楼层配置在 `floorShortcut`。顶部版本行依次为版本号、导入、导出、更新；支持完整 JSON 备份或旧版原始配置，旧配置由 `normalizeSettings` 自动兼容，不提供手动迁移按钮。备份不包含聊天日志与角色一次性执行状态。快捷回复与提示词均支持勾选后批量启停、删除。工具箱位置存 `toolPlacement`：`hideFloors`（隐藏楼层）默认 `quick`，`refreshTheme`（刷新主题）默认 `wand`；每项可在拓展栏 / 快捷回复 / 悬浮窗之间切换，旧配置缺失时由 `normalizeSettings` 补默认值。
- 设置面板 `#gc-panel` 从 dev.34 起为**独立弹窗** `#gc-settings-modal`（普通 `section`，非 `dialog`，避免原生 `::backdrop` 变暗遮罩），`position: fixed !important; top:0 !important; bottom:0 !important; left:auto !important; margin:0 !important; transform:none !important`（上下顶满视口即「顶天立地」）、`box-shadow:none !important`（无阴影无变暗遮罩）；定位与外观用 `!important` 锁死防止主题 CSS 挤居中；断点 `1000px` 与酒馆 `mobile-styles.css` 一致：电脑端（>1000px）`right:calc((100vw - var(--sheldWidth, 50vw)) / 2) !important` 让右边缘紧贴聊天框 `#sheld` 右边缘，`width:clamp(340px,30vw,400px); min-width:340px; max-width:min(400px,100vw)`（比手机屏更窄、绝不超出聊天框），四边 1px 边框 + `border-radius:14px !important` 弧角；手机/平板（≤1000px）`right:0 !important; width:100vw; min-width:0; max-width:100vw; border-width:0 0 0 1px; border-radius:0 !important`（全屏自适应、不设最小宽度与弧角）；`#gc-panel` 内部滚动，底栏 `.gc-bottom-nav` 固定不随滚动。标题栏为「万物匣子·测试版」+「皮肤 / 设置 / ✕」：皮肤、设置各切一个页面，✕ 与 Escape 关闭；设置页含版本号/导入/导出/更新、功能开关、外观（高清头像/保色）、QR 聚焦。底栏五页为「指令 / 工具箱 / QR / 悬浮球 / 魔法棒」，共 7 个 `[data-gc-panel]` section（settings / quick / toolbox / qr / fab / wand / skin），由 `switchPanelTab()` 统一切换并同步标题栏与底栏按钮 active。扩展设置页 `extensions_settings2` 入口 `#gc-extension-controls` 从 dev.40 起为两行：标题行只放总开关 +「万物匣子 · 测试版」，下一行 `.gc-ext-footer` 放版本号、更新、打开设置按钮，由 `openSettingsModal()` / `closeSettingsModal()` 控制弹窗，版本号两处同步由 `loadManifestVersion` 更新。dev.34 曾用 `top/right:12px`+阴影+圆角+内容自适应高度，dev.35~dev.39 曾强制直角贴浏览器右边缘，dev.40 按用户要求改回电脑端弧角并改为贴聊天框边缘、缩窄。
- **dev.36 页面归类**：「指令」页＝原快速回复改名（全局/角色回复，角色下拉默认当前卡）+ 自动指令（原「提示词」）+ 隐藏楼层（保留最近 N 层、执行前编辑、手动隐藏/恢复）；「工具箱」页＝剧情推动选项 + 日程表两组指令（`settings.trayItems.plot` / `.schedule`，每项走 `normalizeQuick`，由 `createTrayCard` / `renderTrayManage` / `addTrayItem` 管理）+ 工具位置折叠组；「QR」页＝原生 QR 三态表格；「悬浮球」页＝第三方悬浮按钮两态表格；「魔法棒」页＝收纳/隐藏两态表格（魔法棒与原生工具栏两个独立表格，同网格定义）。
- **三处动作边界（dev.36）**：魔法棒只能「收纳 / 隐藏」；悬浮球只能「收纳到 QR / 隐藏」（旧「收进胶囊」取消，旧 `fabTucked` 在 `normalizeSettings` 一次性迁到 `fabQr`）；QR 按组（set 名）三态「显示 / 收纳 / 隐藏」，存 `settings.qrModes`（默认 `tuck`）。显示＝原位显示（`gc-qr-show` 覆盖 QR 助手隐藏 + 把 `QRV2::<setName>` 加入 QR 助手 `extension_settings["qr-assistant"].whitelist`）、收纳＝收进卡面匣子（`gc-qr-tucked`）、隐藏＝彻底不显示（`gc-qr-hidden`）；`qrTuckedRecords()` 只列 tuck 模式的组。QR 助手当前关闭时靠万物匣子自身 class 控制，开启时同步白名单。三张表默认只读，点「编辑」操作 `tableDrafts.{fab,qr,wand}`，可逐点或按住下滑连续勾选同列，「确定」统一保存并应用，「取消」放弃草稿；不得恢复成每次 change 立即保存和应用。列表只采用可见文本或 title/aria-label，空预留容器与内部 ID 不作为按钮名显示。
- 总开关与三个分开关：`enabled`（默认 true）控制整体启停，入口是抽屉标题左侧的方框 `#gc-master-toggle`（`input[type=checkbox]`，在 `ensureExtensionControls` 里生成，点击时 `stopPropagation` 防止连带展开/收起抽屉）；`features.quickReplies` / `features.tuck` / `features.fab` 分别放在快速回复、QR、悬浮球页；`features.tuck` 是 QR / 悬浮球 / 魔法棒共享的收拢总开关。总关时隐藏自有 UI、释放全部 `.gc-wand-tucked` / `.gc-qr-tucked` / `.gc-fab-tucked`、停用自动指令和图像增强，三个分开关禁用但配置保留；单独关 `fab` 时，模式为收拢到悬浮球的第三方按钮必须恢复原生显示，避免入口丢失。同步设置控件时必须限定 `#gc-panel [data-setting]`，不能用全局选择器（`enabled` 会与其它扩展冲突）。
- 右下角入口 dev.36 起为**悬浮条** `#gc-fab`（文字「剧情 · 日程」），点击展开 `#gc-fab-tray`，展示 `TRAY_GROUPS`（剧情推动选项 / 日程表）和悬浮窗工具，不再展示第三方悬浮按钮小球，旧竖向胶囊 `#gc-fab-capsule` 与胶囊小球已取消。皮肤与性能检测悬浮球**同款**：浅色奶白藕紫 `rgb(249 245 238 / var(--gc-fab-opacity))` + 边/虚线 `rgb(152 108 142 / …)` + 图标 `#8f6789` + 阴影 `0 3px 12px rgb(96 72 92 / 14%)`；深色炭墨丁香紫 `rgb(30 33 48 / var(--gc-fab-opacity))` + 边/虚线 `rgb(183 166 214 / …)` + 图标 `#b7a6d6` + 阴影 `0 4px 14px rgb(0 0 0 / 36%)`；内虚线框由 `::after` 绘制，模糊 `blur(var(--gc-fab-blur)) !important` 抵抗 `body.no-blur *`。`--gc-fab-size` 默认 `clamp(24px, 4.4vw, 48px)`，球内为内联 SVG 线框匣子图标（`stroke-width="2"`），皮肤页预览与真实悬浮条共用同一套变量。dev.37 皮肤页三态控件对齐性能检测为单按钮循环 `#gc-theme-toggle`：「跟随·浅 / 跟随·深 / ☀ 白天 / ☾ 黑夜」（存 `fabStyle.theme`：`auto` / `light` / `dark`），`auto` 通过 `--SmartThemeBodyColor` 亮度识别酒馆主题明暗，并新增 html/body 的 style/class/data-theme 属性监听（120ms 防抖）实时重算，打开设置弹窗时也会重算。
- 其它扩展悬浮按钮按 key 逐项处理：`fabTucked` 收进右下角胶囊、`fabQr` 移到卡面 QR 匣子、`fabHidden` 彻底隐藏；同一 key 只能在一个数组中，再点已选项恢复原生位置。旧版 `entries.mode=qr/hidden` 会把旧 `fabTucked` 全量迁移到对应新数组，随后逐项管理。
- 悬浮按钮通过 `fabRecords(force)` 检测：`button/[role=button]/a` 中 `position: fixed`、边长 20~90px、排除自身与 `#options`/`#extensionsMenu`。结果用 `fabCache` 缓存；`scheduleSync` 里 `applyFabTuck` 走缓存不重扫（避免消息流期间每帧全量 `getComputedStyle` 卡顿），DOM 变化时 `markFabDirty` 只设 300ms 防抖重扫，打开胶囊/设置面板时 `force=true` 强制刷新。key 为 `id:<id>` 或 `el:<tag>.<class>[<label>]`；勾选结果存 `fabTucked`。已收起的按钮被 `display:none`（`.gc-fab-tucked`），检测时放宽尺寸检查以便能重新显示。球与小球共用 `--gc-fab-size`。`fabStyle.autoSize` 默认开启，尺寸为 `clamp(24px, 4.4vw, 48px)`（与性能检测一致，最小 24px、桌面最大 48px）；关闭后使用 `fabMiniSize`（24~48，默认 48）。`fabStyle.opacity`（20~96，默认 88）与 `fabStyle.blur`（0~24，默认 8）控制底色不透明度与轻磨砂，`fabStyle.theme`（`auto` / `light` / `dark`，默认 `auto`）控制浅/深色配色，第三格预览和真实球同步更新。未改过旧玻璃默认（`opacity: 34, blur: 16` 且无 `theme`）会自动迁移为哑光默认（`88 / 8`）。
- **防 MutationObserver 反馈循环**：`applyFabTuck`/`applyQrTuck` 只在状态确实变化时才增删 class（不再「先全删再加」），`ensureSendBar` 用签名判断是否需要重建 pin 按钮；否则每次 `scheduleSync` 都会改 DOM 触发自身 observer 死循环，主线程被打满、点击胶囊延迟数百毫秒。`renderFabTray` 打开胶囊时用缓存 `fabRecords()` 而非强制重扫，点击处理约 1~2ms。胶囊使用 `contain: layout style` 隔离布局；展开不使用动画，不缩放匣球。
- **魔法棒镜像块间距**：`.gc-wand-block` 必须带 `extension_container` 类（该基类是 `display:contents`），子行才能匹配酒馆原生选择器 `#extensionsMenu>.extension_container>div`，从而继承原生项的 padding/column-gap/字号/透明度/hover——这是间距与原生项一致的关键；不要再手动补 padding（会与原生叠加）。块分隔线用显式 `<hr class="gc-wand-sep">`（`display:contents` 元素上的伪元素不渲染）。收拢入口「更多按钮（N）」与「收入匣子」的图标用 `fa-solid fa-ellipsis`（三个点），通过 `createWandRow(item, label, iconOverride)` 第三参数注入；镜像项保留各自原图标。
- **实测 DOM 变更开销**（2026-12-20，本机 SillyTavern 1.18.0，临时打点后已还原）：300 节点批量插入约 1.0~1.7ms；`domObserver` 回调约 0.00~0.10ms（300 次变更合并为 1 次回调）；全量悬浮按钮扫描（`fabRecords` 的 `getComputedStyle` 遍历）约 11.6ms / 4749 个元素，但有 300ms 防抖 + `fabCache` 缓存，不在消息流每帧执行。结论：常规聊天几乎无额外开销，最贵的全量扫描被防抖挡住。
- 自动指令状态保存在当前聊天 `chat_metadata.gadgetCasket`：`automationRuns` 去重、`automationLastRuns` 冷却、`automationLogs` 最近 100 条日志、`automationWindow` 频率窗口与 `automationLock` 防失控锁；角色一次性状态在 `extension_settings.gadgetCasket.automationCharacterRuns`。楼层使用整个聊天的 1 基绝对序号；倍数楼层与相邻下一层共用执行 key，避免 10–11 重复执行。每个事件最多执行 3 条，每分钟最多 10 条，超限锁当前聊天并需手动解除；运行锁从异步条件计算起拦截重入。
- 角色专属配置键：角色 `avatar` 文件名；监听 `CHARACTER_RENAMED` 迁移
- 远端仓库：`https://github.com/shiyue7487/Gadget-Casket`（`origin`，当前只有 `dev` 分支；`main` 等用户要求转正时再建）

## 功能边界

- 魔法棒保持原生按钮与菜单；被收起的菜单项 CSS 隐藏，从菜单顶部「更多按钮」展开镜像执行，点「收入匣子」收回，菜单关闭时自动复位。同步时不能无变化重建这些按钮；展开/收回后要刷新原生 Popper 定位。
- 收纳覆盖两个菜单，都走同一套记录，但设置页拆成两个表格：`#options .options-content > a`（界面上叫「原生工具栏」，键为 `id` 或文字）和 `#extensionsMenu > div`（界面上叫「魔法棒」，即用户说的拓展工具栏，键加 `ext:` 前缀）。两者各自在菜单顶部生成「更多按钮」，并共享同一次编辑/确定/取消操作。
- 扩展菜单项多为 `div`，真正的点击监听挂在内部 `.list-group-item` 上（不一定带 `interactable`）。镜像点击依次命中 `.list-group-item.interactable` → `.list-group-item` → `.interactable` → 容器本身；必须派发完整指针序列（pointerdown → mousedown → pointerup → mouseup → click）。`.gc-wand-block.extension_container` 使用酒馆原生 `display: contents` 选择器继承菜单间距；不要另外补 padding/column-gap，以免和原生样式叠加。一个父容器含多个子操作时按父项整体收纳/显示、不拆分子项；当前点击逻辑仍会找第一个 `.list-group-item`，需改为尝试触发父级整体入口并实测，不得擅自逐个触发其子操作。
- 原生 QR 默认全部合并到发送键左侧的卡面匣子，通过 `quickReplyApi` 公开配置与 `qr.execute` 执行，不修改 QR 源码。`qrBindings[setName]` 可绑定单张角色卡；角色配置首次出现时自动绑定当前卡，显式空字符串表示用户解绑，不能再次自动绑回。角色改名时同步迁移绑定。
- 原生 QR 按钮自动折叠是默认行为（`qrBar.focusOnly=true`），不再提供开关。`<body>` 使用 `gc-qr-focus-only`，仅输入区 `focus-within` 时展开原生 QR 条，继续保留主题冲突所需的 `!important` 规则。
- 自定义快捷输入分全局/角色数组，角色下拉默认当前卡；新增、编辑、删除、勾选批量启停/删除与上下排序都以编辑器卡片的 scope/avatar 为准。勾选「固定」直接显示在发送键左侧，否则只在匣子弹层出现。文本支持真实换行和 `{{cursor}}` 标记；`writeMode` 支持替换原文（旧配置默认）、插入当前光标位置、原文末尾、原文开头，填入后通过 `setSelectionRange` 定位光标。
- 酒馆助手写入的原生 QR 与原生 QR 通过同一套 API 枚举收纳；未暴露 API 的扩展快捷输入不做收纳。
- 自有快捷输入支持：填入输入框、发送并生成、仅写入楼层、执行斜杠指令。
- 内置提示词「心声/对话」对齐「输入助手」：内容为 `【心声】{{cursor}}` / `【对话】{{cursor}}`，`action:fill` + `writeMode:cursor`（插入当前光标、不发送）。dev.33 起它们渲染在 `#gc-promptbar`（`#nonQRFormItems` 之前、输入框上方），不再进左下角固定栏，也不再进匣子弹层。老配置通过 `builtinQuickV2` 一次性迁移：`normalizeSettings` 仅当内置项内容仍是旧的整句提示词（发送并生成）时才覆盖为新配置，用户改过的内容不动。迁移只跑一次，删除后不会自动补回（与旧 `seededDefaults` 行为一致）。
- 工具箱与提示词分开：`hideFloors`（隐藏楼层）与 `refreshTheme`（刷新主题）是工具，不是自动提示词。每项有独立 `toolPlacement`，可放在拓展栏（`#extensionsMenu` 末尾的 `.gc-tool-block.extension_container`，继承原生菜单样式）、快捷回复（发送键左侧固定栏）或悬浮窗（右下角胶囊）。刷新主题通过 `/theme <当前主题名>` 重新应用酒馆主题与自定义 CSS，不填输入框、不发送；隐藏楼层沿用 `runFloorShortcut` 与保留层数设置。工具箱不再出现在卡面匣子弹层。
- `/gc-hide`、`/gc-unhide` 支持单楼层、范围、`last:N`、`all`；编号从 0 开始。隐藏不是删除。隐藏旧楼层现在归入工具箱，默认保留最近 `floorShortcut.keep` 层；`editBefore=true` 时先弹出从 1 开始编号的范围确认。
- 自动项目分为「执行斜杠指令」与「追加到最近用户/AI 楼层」三种互斥执行方式；文本追加只发 `MESSAGE_UPDATED`，不新建楼层、不发 `MESSAGE_SENT/RECEIVED`。触发器包括绝对楼层倍数、用户/AI 关键词与正则、生成前（`GENERATION_AFTER_COMMANDS`，排除 dryRun/quiet/swipe/continue/impersonate）、生成后（`MESSAGE_RECEIVED`）、聊天楼层数和 Token 阈值；可叠加聊天或角色一次性、跳过 N 层冷却及聊天/全局变量等于/包含/大于条件。随机、定时、空闲触发暂未开放。**统计口径已确认、代码待修复**：楼层数和 Token 阈值只统计未隐藏上下文；当前楼层阈值仍使用 `chat.length`，Token 只排除系统消息、未显式排除隐藏楼层，且不等于最终完整提示词 Token。修复及验证前不要描述为已符合目标。
- 高清头像和保色默认关闭。保色只补偿祖先上明确检测到的 `invert + hue-rotate(180deg)`，不承诺适配任意复合滤镜。
- 高清头像替换出的原图 URL 必须带 `?file=<文件名>` 参数：酒馆原生 `.mes .avatar` 点击处理器用 `src.substring(src.lastIndexOf('=') + 1)` 取文件名，没有 `=` 会拼出死链导致点开头像失败。
- 收起的悬浮按钮从胶囊小球执行时，必须转发完整指针序列（复用 `simulatePointerClick`）到原按钮，单发 `click()` 对监听 pointerdown 的扩展无效。胶囊小球图标克隆原按钮的 `img`/`svg`，无则取文字首字。悬浮按钮多为延迟注入，初始化后 1.5s / 4s 各重扫一次并随 DOM 变化 `applyFabTuck()`。

## 实测流程（PC）

1. 本机酒馆位于 `D:\SillyTavern-1.18.0`，把本目录同步或复制为 `public/scripts/extensions/third-party/Gadget-Casket`。
2. 刷新酒馆，使用浏览器检查控制台、卡面入口与弹层、QR 执行、配置持久化与角色切换。
3. 写酒馆目录需要关闭沙箱；不要触碰无关扩展，不要停掉其他 Node 进程。
4. 未在浏览器实测的功能必须明确标注「仅静态检查」，不能把推断写成通过。

## 修改约束

- 只做用户要求或完成该功能必需的改动，保持纯前端和最少文件。
- 修改界面名称、存储结构、指令或限制时，同步更新本协议与 `进度表.md`。
- 进度表由用户要求维护；除此以外不新增未经要求的 README、用户手册或进度文档。
- 不伪造兼容性结论；涉及其他扩展的聚合要保留可关闭开关。

- 万物匣子 Gadget-Casket（2026-12-26）：dev.40 扩展设置页把「更新 / 打开设置」移到标题下一行；设置弹窗电脑端缩窄为 `clamp(340px,30vw,400px)`、右边缘贴聊天框 `#sheld` 右边缘（`calc((100vw - var(--sheldWidth,50vw)) / 2)`）并加 14px 弧角，手机/平板仍全屏无最小宽度无弧角；同步 AGENTS.md / 进度表.md 与本地副本，静态检查通过未浏览器实测。
- 万物匣子 Gadget-Casket（2026-12-26）：按用户补充把设置弹窗宽度改为按设备自动区分——断点 1000px 对齐酒馆 `mobile-styles.css`，手机/平板全屏 `100vw` 且不设最小宽度，电脑端非全屏 `clamp(460px,34vw,560px)` 带最小 460px、最大 560px 上限避免盖住聊天框；靠右、无遮罩无阴影圆角不变。版本 dev.39；静态检查与本地副本同步通过，未浏览器实测或截图核对。
- 万物匣子 Gadget-Casket（2026-12-26）：按用户参考图把设置弹窗 `#gc-settings-modal` 宽度从 `min(480px,100vw)` 改为 `min(460px,84vw)`（对齐参考面板约占屏宽 84%、靠右不居中），定位与外观加 `!important` 锁死（`position/top/right/bottom/left/margin/transform`、`box-shadow:none`、`border-radius:0`），继续保持普通 section 无 `::backdrop` 变暗遮罩。版本 dev.38；静态检查与本地副本同步通过，未浏览器实测或截图核对。
- 万物匣子 Gadget-Casket（2026-12-26）：按用户「用性能检测的皮肤」把悬浮条皮肤页三态控件对齐性能检测单按钮循环（`#gc-theme-toggle`：「跟随·浅 / 跟随·深 / ☀ 白天 / ☾ 黑夜」），`auto` 加 html/body 主题属性监听实时重算，说明改为与性能检测悬浮球同款；核对两套 CSS 数值本就一致（底色/边框/虚线/图标色/阴影/模糊/尺寸）。版本 dev.37；`node --check` 与本地酒馆副本逐字节同步通过，皮肤按钮循环与主题监听为静态检查，未在浏览器实测。
- 万物匣子 Gadget-Casket（2026-12-26）：dev.36 重构落地——标题栏「万物匣子·测试版」+ 皮肤/设置/✕，底栏五 tab（指令/工具箱/QR/悬浮球/魔法棒），共 7 个页面 section；「指令」=原快速回复+自动指令+隐藏楼层，「工具箱」=剧情推动选项+日程表两组自配指令+工具位置；魔法棒仅收纳/隐藏、悬浮球仅收纳到 QR/隐藏、QR 三态显示/收纳/隐藏；悬浮球改悬浮条「剧情 · 日程」，点击展开剧情推动选项与日程表，旧胶囊取消、第三方悬浮按钮全部收纳到 QR。版本 dev.36；本机酒馆 1.18.0 通过页面标题 DOM 诊断确认标题/底栏/七页/QR 四组三态/fab 两项两态/wand 17 项两态/悬浮条文案与 tab 切换，截图工具仍无法取帧；dev.36 文档与推送随 dev.37 一并收尾。
- 万物匣子 Gadget-Casket（2026-12-22）：按用户截图反馈「没有顶天立地、周围不要阴影」，把设置弹窗 `#gc-settings-modal` 从 `top/right:12px` + 阴影 + 圆角 + 内容自适应高度改为 `top:0;right:0;bottom:0`（贴右边缘、上下顶满视口）、`box-shadow:none`、`border-radius:0`、只留左侧分隔边框，宽度 `min(480px,100vw)`，面板内部滚动。版本 dev.35；本机 SillyTavern 1.18.0 用页面标题诊断实测：`top=0 bot=2666 right=1437 vp=1436x2665 w=480 h=2666 shadow=none radius=0px pos=fixed`，确认上下贴视口、贴右、480px 宽、无阴影无圆角。截图工具本环境仍无法取帧，外观未截图核对。已提交并推送 `origin/dev`。
- 万物匣子 Gadget-Casket（2026-12-22）：按用户反馈把设置面板从扩展设置页 drawer 改为独立右对齐大弹窗 `#gc-settings-modal`（普通 section 非 dialog，无变暗遮罩；fixed 右上、480px 手机宽度、内容自适应高度上限视口），扩展设置页只留总开关/版本/更新/打开设置一行。版本 dev.34；本机 SillyTavern 1.18.0 用页面标题诊断实测：入口行与打开/更新按钮、版本号 dev.34、容器 tag=SECTION、关闭按钮、关闭/重开链路、pos=fixed、w=480/h=1168/maxH=2376、面板与五 tab 均正确。截图工具在本环境持续无法取帧，外观未做截图核对；鼠标点击 CDP 超时，改由 JS 链路诊断验证。已提交并推送 `origin/dev`。
- 万物匣子 Gadget-Casket（2026-12-22）：按用户澄清拆分「提示词」与「工具箱」——QR 页「指令集」改名「提示词」；内置心声/对话改为输入框上方 `#gc-promptbar` 的按钮，不进左下角与匣子弹层；新增工具箱（隐藏楼层、刷新主题），逐项可放拓展栏/快捷回复/悬浮窗，刷新主题默认拓展栏并通过 `/theme <当前主题>` 重新应用主题与自定义 CSS。版本 dev.33；本机 SillyTavern 1.18.0 浏览器 DOM 实测：`gc-promptbar` 显示「心声/对话」两个按钮、发送键左侧出现「隐藏楼层」工具按钮、右下角出现匣球，配置已写入 `toolPlacement`。拓展栏刷新主题行与点击执行、主题重应用效果为静态检查：本机 IAB 的 `CDP Input.dispatchMouseEvent` 连续超时，无法稳定实点；未把推断写成通过。已提交并推送 `origin/dev`。
- 万物匣子 Gadget-Casket（2026-12-21）：按用户反馈把内置「心声/对话」从「发送并生成 + 钉在左下角」改为对齐「输入助手」的「插入【心声】/【对话】标记到当前光标、不发送、仅匣子弹层」。加 `builtinQuickV2` 一次性迁移旧配置（只改内容未变者）。版本 dev.32；本机 SillyTavern 1.18.0 实测：迁移写回 settings 正确（fill/cursor/showOnBar=false），左下角不再出现万物匣子的心声/对话按钮，匣子弹层点「心声」把 `测试ABC` 变为 `测试ABC【心声】`、弹层自动关闭且未发送，随后键入 X 变为 `测试ABC【心声】X` 确认光标停在标记末尾。已提交并推送 `origin/dev`。
- 万物匣子 Gadget-Casket（2026-12-21）：用户确认多子项扩展容器按父项整体收纳/显示，不拆分子项；当前点击仍选第一个子项，修复与实测留在进度表待办，本次未改应用代码。
- 万物匣子 Gadget-Casket（2026-12-21）：按用户要求以 dev.31 代码重梳当前功能、历史验证和待办，建立 `进度表.md` 并将小助手协同锁集中登记其中；新会话改为必读本文件和进度表，默认不读记忆。仅清理万物匣子专属记忆与混合日志中的万物匣子段落，保留通用环境经验、用户偏好和 Perf-Check 记忆；应用代码未改，本次未重新实测。
- 万物匣子 Gadget-Casket（2026-12-12）：建立测试版协作协议与项目边界；签名使用软件名，不使用模型名。
- 万物匣子 Gadget-Casket（2026-12-12）：按用户反馈重构为「匣子收纳」模式——魔法棒菜单内嵌「更多按钮」，QR 匣子按钮置于发送键左侧；弃用整体抽屉聚合（dev.2）。
- 万物匣子 Gadget-Casket（2026-12-12）：建立 git 仓库并推送 `origin/dev`（提交 `6d02621`，dev.2）；确立「每次改动同步 dev、仅用户明说才转正式版」规则，本机酒馆 1.18.0 实测通过。
- 万物匣子 Gadget-Casket（2026-12-12）：修复「更多按钮」被同步重绘导致真实点击失效及展开后未刷新定位，字重继承原生菜单；QR 入口改为发送键正左侧的当前角色卡面，弹层复用原生 `popup` / `menu_button` 跟随皮肤（dev.3）；本机酒馆 1.18.0 真实点击实测通过，临时 QR 配置已恢复。
- 万物匣子 Gadget-Casket（2026-12-12）：按用户反馈改为「设置面板内嵌扩展页」——`#gc-panel` 放进标准 `inline-drawer`（`#gc-extension-controls`），删除桌面悬浮球与魔法棒设置入口；魔法棒「更多按钮」块和发送键卡面「匣」入口各加一条分隔线；修复高清头像点击原图打不开（`file=` 参数）。版本 dev.4；扩展设置页内嵌已在酒馆 1.18.0 截图确认，高清头像点击为源码对照修复（该环境未连 API，未做真实点击实测）。
- 万物匣子 Gadget-Casket（2026-12-12）：把收纳扩展到「魔法棒」（`#extensionsMenu`）——管理面板分成两组，两处菜单顶部各生成「更多按钮」，扩展项镜像点击命中内部 `.list-group-item.interactable`；重绘改用签名判断，避免换项漏刷。版本 dev.5。
- 万物匣子 Gadget-Casket（2026-12-12）：修复「收起后点了没反应」——扩展项镜像改为派发完整指针序列（pointerdown → click），单发 `click()` 对监听 pointerdown 的扩展无效；同时按用户口径统一命名：`#options` 叫「原生工具栏」，`#extensionsMenu` 叫「魔法棒（扩展工具栏）」。版本 dev.6；酒馆 1.18.0 实测原元素收到完整事件序列，展开/收起/再展开循环正常。
- 万物匣子 Gadget-Casket（2026-12-13）：新增执行入口三选一「收拢到快捷回复 / 隐藏 / 收拢到悬浮球」（`entries.mode`），恢复万物匣子自己的右下角「匣」悬浮球，与卡面入口共用同一弹层；归一化兼容旧 `entries.qr`/`entries.fab`。可见性控制独立为 `applyFabVisibility()`，在 HTML 注入后立即与 `applyEntrySettings()` 中调用，避免被其它步骤中断。版本 dev.7；本机酒馆 1.18.0 通过页面标题诊断确认 `mode=fab` 且 `hidden=false`（悬浮球逻辑显示正常）；三选一按钮状态同步与切换为静态检查（该自定义主题 + 小视口下 CDP 坐标点击超时，无法稳定实点）。
- 万物匣子 Gadget-Casket（2026-12-13）：按用户澄清重做——`entries.mode` 三选一改为**其它扩展悬浮按钮**的处理方式（收拢到悬浮球/隐藏/收拢到快捷回复），不再作用于魔法棒菜单项与 QR（旧功能恢复由 `entries.wand`/`entries.qr` 独立控制）。新增 `fabRecords()` 检测 + `fabTucked` 勾选收起 + 右下角「匣」球展开 `#gc-fab-tray` 胶囊小球（18px 可调）、小球克隆原按钮图标并转发完整指针点击；收拢到快捷回复时作为 QR 项从卡面匣执行。版本 dev.8；本机酒馆 1.18.0 通过页面标题诊断实测：检测到 `id:pcFab`/`id:twintail-floating-fab` 两个悬浮球、勾选后均成功 `gc-fab-tucked` 隐藏、tray 生成 2 个小球；`simulatePointerClick` 转发真实点击 `fired=1` 通过。面板交互（勾选/三选一/滑块）为静态检查。
- 万物匣子 Gadget-Casket（2026-12-13）：悬浮球美化——匣子球与胶囊小球统一为同尺寸立体圆球（描边、径向渐变、高光、内外阴影），共用 `--gc-fab-size`（`fabMiniSize` 32~64、默认 48，旧值 <32 迁移到 48）。版本 dev.9；截图确认外观与展开态。
- 万物匣子 Gadget-Casket（2026-12-13）：把右下角入口改成用户要的**悬浮胶囊**——新增 `#gc-fab-capsule` 半透明药丸容器（皮肤混色 + 背景模糊 + 999px 圆角），「匣」球与收拢小球改为扁圆按钮（2px 半透明描边 + accent 混色），去掉立体渐变与玻璃高光；小球在胶囊内向上排开、超高内部滚动；没有可展开小球时点「匣」直接打开匣子弹层而不是显示空提示。版本 dev.10；本机酒馆 1.18.0 截图确认胶囊外观与展开态（2 个小球 + 匣球）。
- 万物匣子 Gadget-Casket（2026-12-13）：按用户要求胶囊**不再套皮肤**，改为固定中性半磨砂透明（灰 24% 底 + 白 38% 描边 + `blur(14px)`），按钮改深色扁圆 + 白字；因酒馆 `body.no-blur *` 会 `!important` 清空模糊，胶囊用 `!important` 强制保留自身磨砂。版本 dev.11；本机酒馆 1.18.0 实测 `backdrop-filter` 已生效（`blur(14px) saturate(1.2)`），截图确认磨砂外观。
- 万物匣子 Gadget-Casket（2026-12-13）：按用户要求去掉胶囊展开动画——删除 `.gc-fab-mini` 的 `gc-fab-mini-in` 淡入、逐个小球 45ms 延迟和按钮 `transition`，点击后小球即时出现。版本 dev.12；本机酒馆实测 `animationName: none`、`animationDuration: 0s`、`transitionDuration: 0s`。
- 万物匣子 Gadget-Casket（2026-12-14）：修复「收拢悬浮球有点卡」——`fabRecords()` 加 `fabCache` 缓存，`scheduleSync` 里的 `applyFabTuck` 不再每帧全量扫描所有 `button/a` 的 `getComputedStyle`；DOM 变化只触发 `markFabDirty` 的 300ms 防抖重扫；打开胶囊/设置面板用 `force=true` 强制刷新。版本 dev.13；本机酒馆实测 300 次 DOM 变更处理约 0.5ms/次，胶囊展开仍能正确列出收起的悬浮按钮。
- 万物匣子 Gadget-Casket（2026-12-14）：修复点击胶囊延迟约 0.5 秒——根因是 `applyFabTuck`/`applyQrTuck` 每次都「先全删 class 再加回」、`ensureSendBar` 每次都重建 pin 按钮，持续改动 DOM 触发自身 MutationObserver 形成死循环，主线程被打满。改为只在状态确实变化时才增删 class，pin 按钮用签名判断是否重建；`renderFabTray` 用缓存渲染（点击处理约 1~2ms）；胶囊加 `will-change`/`contain` 提升合成层。版本 dev.14；本机酒馆实测修复后 DOM 变更降为 0 次/秒（无反馈循环），点击胶囊即时展开。
- 万物匣子 Gadget-Casket（2026-12-14）：按参考图调整胶囊视觉——胶囊改为几乎透明（灰 10% 底）+ 深色细边（1px 黑 22%），保留磨砂；不规则图标（文字/SVG）的球更透明（38% 深灰底 + 1px 细边）只透图标；图片图标（卡面/logo）加 `.has-image`，球背景透明、图片裁成圆形填满。版本 dev.15；本机酒馆截图确认：性能检测（SVG）为半透明球透图标、双马尾（图片）裁成圆形，胶囊透明细边。
- 万物匣子 Gadget-Casket（2026-12-14）：悬浮入口改为「收起只有玻璃匣球、展开才出现透明细边胶囊」，球体加入玻璃渐变、高光与可调磨砂；新增自动响应式尺寸（手机 18px、桌面最大 52px）及手动大小/不透明度/模糊设置。设置面板参考 QR 助手改为原生控件三格：自定义快速回复、四类快速收拢、带双状态实时预览的皮肤设置；自动化与实用工具折叠保留。修复移动端原生文字按钮被挤成竖排。版本 dev.16；本机酒馆 1.18.0 实测手机 18px、桌面 52px、展开胶囊、滑块联动、重载持久化、快速回复新增/编辑/删除与资源 200，测试数据已恢复。
- 万物匣子 Gadget-Casket（2026-12-14）：按用户提供的 ST星馆悬浮球示例调整外观——展开胶囊改为只保留一圈细边线，内部完全透明（去掉 10% 底色、磨砂与阴影）；收拢小球不再画圆圈/填背景/加阴影，只显示图标本身，图片图标按原图轮廓裁圆，全部与「匣」球同为 `--gc-fab-size` 统一尺寸；第三格预览同步更新。版本 dev.17；本机酒馆 1.18.0 实测收起态无胶囊、展开态胶囊 `background: transparent` + `border 1px`、小球 52px 且无边框背景、预览小球无圆圈，截图确认。
- 万物匣子 Gadget-Casket（2026-12-14）：按用户反馈把球内文字「匣」换成更好看的图标——改用酒馆自带 Font Awesome 的 `fa-box-open`（开箱）白色图标 + 柔光投影，尺寸随 `--gc-fab-size` 缩放，第三格两个预览同步换用同一图标。版本 dev.18；本机酒馆 1.18.0 实测图标已由 `Font Awesome 6 Free` 渲染（27px @52px 球），玻璃球与预览截图确认。
- 万物匣子 Gadget-Casket（2026-12-14）：按参考图重排右下角悬浮入口——其它扩展按钮装进上方竖向磨砂圆球胶囊，万物匣子青蓝玻璃「匣」球独立放在下方；同步更新设置预览、版本与每次新会话必读的通用/项目记忆和进度索引规则。版本 dev.19；本机 SillyTavern 1.18.0 浏览器实测展开/收起及 Escape 收起，确认匣球固定 52px、上方胶囊与匣球间距 12px、磨砂 blur(16px) 生效、内联 SVG 图标已渲染；JS 语法与差异空白检查通过，未重新实测第三方按钮执行与移动端外观。未提交或推送。
- 万物匣子 Gadget-Casket（2026-12-15）：对齐性能检测尺寸（24~48px）并去掉收纳图标灰球底、过滤自身 MutationObserver 反馈；随后按性能检测哑光细虚线风格重做悬浮球与上方胶囊——移除高亮青蓝渐变与反光，改为浅/深色双套低饱和配色（默认 88% 不透明度 / 8px 模糊，兼容迁移未改动的旧默认值 34/16），新增「跟随主题 / 浅色 / 深色」三态配色按钮；胶囊内图标继承 `--gc-fab-ink` 解决 SVG 发黑，使用 `::after` 绘制内虚线框、`translateX(50%)` 保证居中、单图标保持正圆并收紧多图标间距。版本 dev.21；本机 SillyTavern 1.18.0 浏览器实测与 `#pcFab` 同为 48px 同色同框、`centerDeltaX: 0`、间距 10px、单图标胶囊 61.6×61.6 正圆、浅/深/跟随切换与 Escape 收起正常、透明图标无底色/边框/阴影，已提交并推送 `origin/dev`。移动端外观与真实点击转发第三方按钮为静态检查。
- 万物匣子 Gadget-Casket（2026-12-20）：修复魔法棒「更多按钮」展开后镜像项挤在一起、且点了没反应——根因是镜像行在 `.gc-wand-block` 里匹配不到原生菜单项间距选择器，且 `.list-group-item` 按钮多不带 `interactable`，旧目标选择只找 `.interactable` 导致派发到外层容器、事件不向下传播。改为显式补镜像行 padding/column-gap/hover，并把点击目标选择扩展为 `.list-group-item.interactable` → `.list-group-item` → `.interactable` → 容器。版本 dev.22；本机 SillyTavern 1.18.0 实测：展开后镜像项间距与原生项一致、点击「生成图片」弹出原生二级菜单、点击「画皮」打开 NAI 外镜工作台面板，两类监听均触发。translate 这种一容器多按钮的项只命中第一个按钮（合理降级）。
- 万物匣子 Gadget-Casket（2026-12-20）：把魔法棒两个菜单（原生工具栏、扩展菜单栏）的收拢入口图标统一改成三个点 `fa-ellipsis`（`createWandRow` 加第三参数 `iconOverride`）；彻底解决镜像项间距——根因是 dev.22 手动补的样式仍匹配不到原生选择器（原生靠 `.extension_container{display:contents}` 把子行提升为菜单直接子级），改为给 `.gc-wand-block` 加 `extension_container` 类直接继承原生项全套样式，分隔线改用显式 `<hr class="gc-wand-sep">`。版本 dev.23；本机 SillyTavern 1.18.0 实测：折叠态「⋯ 更多按钮（7）」、展开态镜像项（画皮/TTS 重播等）与原生项（Token 计数器等）字号/行高/图标/间距完全一致，「收入匣子」为三个点图标，镜像块与原生项之间有分隔线。另实测 DOM 变更开销：300 节点插入 1.0~1.7ms、observer 回调 0.00~0.10ms、全量悬浮扫描 11.6ms/4749 元素（有 300ms 防抖+缓存）。
- 万物匣子 Gadget-Casket（2026-12-20）：新增「快捷回复只在点输入框时显示」开关（`qrBar.focusOnly`，默认关闭）——开启后整条 QR 在失焦时真正收起（`max-height/opacity/overflow/pointer-events` 全部 `!important` 归一），仅在输入区 `focus-within` 时展开，顺带修掉主题 CSS 只改 `max-height` 导致 QR 条压住输入框的重合。版本 dev.24；本机 SillyTavern 1.18.0 实测：失焦高度 0、透明 0、不接收指针，聚焦后展开 84px 且与输入框间隔 3px 无重叠，开关切换双向正常、刷新后设置保留（已为用户保持开启）。
- 万物匣子 Gadget-Casket（2026-12-20）：新增万物匣子总开关 `enabled` 与三个独立开关 `features.quickReplies`（自定义快速回复）、`features.tuck`（快速收拢）、`features.fab`（悬浮球），放在总栏与三格标题右侧。总关会隐藏自有入口、释放所有原生收拢项、停止自动指令与图像增强，分开关禁用但配置保留；单独关悬浮球时释放收进球内的第三方按钮。设置同步选择器限定 `#gc-panel`，避免通用 `enabled` 与其它扩展冲突。版本 dev.25；本机 SillyTavern 1.18.0 实测：各开关独立切换、12 个魔法棒项与 1 个第三方悬浮按钮释放/恢复、临时固定快捷输入随开关显示/隐藏并已删除、总关/总开分别刷新后状态保留，最终总开关与三个分开关均保持开启，无万物匣子脚本异常。
- 万物匣子 Gadget-Casket（2026-12-20）：修复 dev.25 总开关改造误把发送键左侧卡面小图标在无内容时也隐藏的问题；恢复卡面入口常驻，仅总关、或「自定义快速回复」与「快速收拢」两个分开关都关闭时隐藏。版本 dev.26；本机 SillyTavern 1.18.0 实测：初始显示、总关隐藏、仅关自定义回复仍显示、两个分开关同关隐藏、全部恢复后重新显示。
- 万物匣子 Gadget-Casket（2026-12-20）：按用户要求把总开关从面板顶部那行挪到抽屉标题左侧，只保留一个 16px 方框 `#gc-master-toggle`，点方框即时启停且不会连带展开/收起抽屉；面板内同步提示。版本 dev.27；本机 SillyTavern 1.18.0 实测方框在「万物匣子 · 测试版」左侧（间距 8px），点击后 13 个收拢项释放、悬浮球隐藏、三个分开关禁用，再点全部恢复且抽屉保持展开，控制台无本扩展异常。
- 万物匣子 Gadget-Casket（2026-12-20）：参照酒馆助手顶部图标分页，把设置改为五格按钮「快速回复 / QR / 悬浮球 / 魔法棒 / 皮肤」；QR 页独立放原生 QR 收拢与聚焦展开，悬浮球页放第三方悬浮按钮处理与悬浮球启停，魔法棒页合并原生工具和扩展菜单，皮肤页集中 UI 主题、按钮样式和预览；自动化与实用工具继续折叠保留。版本 dev.28；本机 SillyTavern 1.18.0 实测五格每次只显示对应页、当前页高亮，QR 聚焦开关、悬浮球释放/恢复、魔法棒 12 项收拢/恢复、皮肤主题切换均正常，最终原设置全部恢复。
- 万物匣子 Gadget-Casket（2026-12-20）：设置顶部加入版本号/更新按钮与 boxed 五格导航，修正选中主题底色优先级；快速回复完成全局/角色双列表、角色下拉、上下排序、换行和 `{{cursor}}` 光标定位；原生 QR 默认接合并支持单卡绑定；悬浮球/魔法棒改逐项互斥表格；自动指令改绝对楼层、相邻段去重及用户/AI 关键词条件；卡面匣子加入隐藏旧楼层快捷项。版本 dev.29；本机 SillyTavern 1.18.0 实测排序与角色新增/编辑/删除、真实光标位置、QR 绑定/解绑、表格互斥与恢复、版本重载持久化、隐藏旧楼层无楼层可改时的安全路径，并通过内存测试核对旧配置迁移与 10–11 楼去重。测试项及输入草稿均已清理；更新按钮未实际点击（避免更新覆盖本地文件），自动指令未做真实 AI 生成的端到端测试。
- 万物匣子 Gadget-Casket（2026-12-20）：新增配置导入/导出/迁移、快捷回复与指令集批量启停/删除、四种输入写入方式；自动项目新增生成前/后、正则、上下文楼层/Token、聊天/角色一次性、冷却和变量条件，支持执行斜杠指令或追加最近用户/AI 楼层，并加入每聊天日志、每事件 3 条/每分钟 10 条频率锁与手动解除。魔法棒表头改「收纳折叠」并移除提示，空 `screen_share_wand_container` 等预留容器不再显示内部 ID。版本 dev.30；JS 语法、差异检查与内存回归通过，本机 SillyTavern 1.18.0 浏览器实测真实工具栏名称、四种写入及光标、批量操作、触发器字段切换、导出→导入回读和测试数据恢复，控制台无本扩展错误。未调用真实 AI 生成，生成前后事件未做端到端生成验证。
- 万物匣子 Gadget-Casket（2026-12-20）：导入/导出移到更新左侧并移除手动迁移入口（旧配置仍自动兼容）；悬浮球与魔法棒表格新增编辑/确定/取消草稿模式，编辑期间不保存或应用，支持按住下滑连续勾选同列；魔法棒和原生工具栏拆成两个独立表格，修正两列表头仍沿用三列网格导致标题与勾选框错位的问题；默认状态改为直接说明保存方式。版本 dev.31；本机 SillyTavern 1.18.0 浏览器实测两表所有列中心差 0px、只读/编辑切换、编辑草稿不改原配置、下滑三项连续勾选、取消恢复及确定一次应用，测试后原配置已恢复。
