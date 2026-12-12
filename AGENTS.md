# Gadget-Casket（万物匣子）· 协作协议

独立 SillyTavern 前端扩展：统一输入区快捷入口，提供全局/角色快捷输入、隐藏楼层、间隔执行指令和头像图像增强。不依赖 Server Plugin，不修改其他扩展的源码或 manifest。

## 新会话阅读顺序

1. 本文件 → 2. `manifest.json` → 3. `dist/index.js` → 4. `index.html`。按功能定位代码，不要无目的通读酒馆源码。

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
- 当前版本：`0.1.0-dev.3`；`loading_order: 20`（在原生 Quick Reply 的 12 之后初始化）
- 文件：`manifest.json` / `index.html`（主题跟随样式与管理面板、原生皮肤弹层 DOM）/ `dist/index.js`（全部行为）
- 配置：`extension_settings.gadgetCasket`，通过 `saveSettingsDebounced()` 保存；匣子数据在 `wandTucked`（魔法棒收起项）/ `qrTucked`（QR 收起键 `set::label`）
- 自动指令计数：当前聊天 `chat_metadata.gadgetCasket.automationCounts`，通过 `saveMetadataDebounced()` 保存
- 角色专属配置键：角色 `avatar` 文件名；监听 `CHARACTER_RENAMED` 迁移
- 远端仓库：`https://github.com/shiyue7487/Gadget-Casket`（`origin`，当前只有 `dev` 分支；`main` 等用户要求转正时再建）

## 功能边界

- 魔法棒保持原生按钮与菜单；被收起的菜单项 CSS 隐藏，从菜单顶部「更多按钮」展开镜像执行，点「收入匣子」收回，菜单关闭时自动复位。同步时不能无变化重建这些按钮；展开/收回后要刷新原生 Popper 定位。
- 快捷回复栏保持原生显示；被收起的 QR 从紧贴发送键左侧的当前角色卡面圆形入口弹层执行（无角色或加载失败回退默认头像）；弹层复用原生 `popup` / `menu_button` 跟随当前皮肤（`quickReplyApi` 解析 `qr.execute`，CSS 隐藏原按钮）。
- 自定义快捷输入勾选「固定」直接显示在发送键左侧，否则只在匣子弹层出现；不搬动第三方扩展 DOM。
- 酒馆助手写入的原生 QR 与原生 QR 通过同一套 API 枚举收纳；未暴露 API 的扩展快捷输入不做收纳。
- 自有快捷输入支持：填入输入框、发送并生成、仅写入楼层、执行斜杠指令。
- `/gc-hide`、`/gc-unhide` 支持单楼层、范围、`last:N`、`all`；编号从 0 开始。隐藏不是删除。
- 间隔指令只监听 `MESSAGE_SENT` / `MESSAGE_RECEIVED`，不能用 RENDERED 事件计数；需要运行锁与同楼层去重。
- 高清头像和保色默认关闭。保色只补偿祖先上明确检测到的 `invert + hue-rotate(180deg)`，不承诺适配任意复合滤镜。

## 实测流程（PC）

1. 本机酒馆位于 `D:\SillyTavern-1.18.0`，把本目录同步或复制为 `public/scripts/extensions/third-party/Gadget-Casket`。
2. 刷新酒馆，使用浏览器检查控制台、卡面入口与弹层、QR 执行、配置持久化与角色切换。
3. 写酒馆目录需要关闭沙箱；不要触碰无关扩展，不要停掉其他 Node 进程。
4. 未在浏览器实测的功能必须明确标注「仅静态检查」，不能把推断写成通过。

## 修改约束

- 只做用户要求或完成该功能必需的改动，保持纯前端和最少文件。
- 修改界面名称、存储结构、指令或限制时，同步更新本协议中的项目事实与功能边界。
- 不新增未经要求的 README、用户手册或进度文档。
- 不伪造兼容性结论；涉及其他扩展的聚合要保留可关闭开关。

## 签名

- 万物匣子 Gadget-Casket（2026-12-12）：建立测试版协作协议与项目边界；签名使用软件名，不使用模型名。
- 万物匣子 Gadget-Casket（2026-12-12）：按用户反馈重构为「匣子收纳」模式——魔法棒菜单内嵌「更多按钮」，QR 匣子按钮置于发送键左侧；弃用整体抽屉聚合（dev.2）。
- 万物匣子 Gadget-Casket（2026-12-12）：建立 git 仓库并推送 `origin/dev`（提交 `6d02621`，dev.2）；确立「每次改动同步 dev、仅用户明说才转正式版」规则，本机酒馆 1.18.0 实测通过。
- 万物匣子 Gadget-Casket（2026-12-12）：修复「更多按钮」被同步重绘导致真实点击失效及展开后未刷新定位，字重继承原生菜单；QR 入口改为发送键正左侧的当前角色卡面，弹层复用原生 `popup` / `menu_button` 跟随皮肤（dev.3）；本机酒馆 1.18.0 真实点击实测通过，临时 QR 配置已恢复。
