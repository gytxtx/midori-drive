# 界面规范（UI Guidelines）

> 适用于 `web/src/**`。新增页面或组件时先对照本文，再参考 `ARCHITECTURE.md` 第 7 节。

## 1. 页面骨架

所有主 Layout 内的页面使用 `components/ui/PageContainer`，不要各自手写容器：

```tsx
<PageContainer maxWidth={1120}>
  <PageHeader title="..." subtitle="..." actions={...} />
  <SectionCard title="..." icon={<... />}>...</SectionCard>
</PageContainer>
```

- 默认最大宽度为 1120px，桌面左右留白 24px，移动端至少 16px 并考虑左右安全区。顶部留白为移动端 12px、桌面 20px，底部留白使用 `mdPageBottomOffset`。
- `AdminShell`、`AccountPage`、`FolderShortcutsPage`、`SharesPage`、`PublishJobsPage` 已迁移；新页面直接复用。
- `BrowsePage` 是特例：它自带面包屑与列表滚动区，容器参数由页面内部决定，不要强行套 `PageContainer`。
- 管理页使用 `AdminShell`（内部已包含 `PageContainer` + `PageHeader` + 刷新/操作区）。

## 2. 通用组件

| 组件 | 用途 | 约定 |
|---|---|---|
| `ui/PageHeader` | 页面标题 + 可选徽章/副标题/操作 | 主标题用 `h1`；副标题用 `body2` + `text.secondary` |
| `ui/SectionCard` | 卡片 + 图标标题 + actions | `padding` 支持 `default` / `compact` / `roomy`；不要为单页改默认值 |
| `ui/EmptyState` | 空目录/空列表 | 默认 72px 主色徽章；嵌套在紧凑子列表时用 `compact`（如 `FolderPicker`、邀请列表、账号通行密钥列表） |
| `ui/LoadingState` | 加载态 | 通过 `size`/`minHeight`/`label` 保留各页原有尺寸；不改变条件渲染 |
| `ui/ErrorAlert` | 错误 + 可选重试 | 只有原页面显示重试按钮时才传 `onRetry` |
| `ui/ConfirmDialog` | 危险/确认操作 | `danger` 用于删除/撤销；`busy` 时按钮内显示 spinner 并给 Dialog 加 `aria-busy` |
| `ui/StatusChip` | 状态标签 | `tone` 映射到 M3 颜色角色 |
| `ui/CopyField` | 只读链接/密码 | 默认内联复制按钮；无可见 `label` 时必须传 `ariaLabel` |
| `ui/StandaloneCard` | 登录、邀请和公开分享 | 统一居中卡片、响应式留白及四边安全区，支持卡片上方的返回入口 |

活动列表将路径、状态和元信息分开排版。元信息使用可换行的间距布局，日期、容量及计数使用 `md-tabular`。

新增通用组件前先检查以上清单；只有被 2 个以上页面使用、且结构稳定时才放入 `ui/`。

## 3. 空态、错误、加载

- **空态**：使用 `EmptyState`，不要用裸 `Typography` 或 `Alert severity="info"` 代替。紧凑子列表用 `compact`。
- **错误**：页面级错误用 `ErrorAlert`；Dialog 内错误用 `Alert severity="error"`，不要直接展示服务端 code。
- **错误文案**：统一走 `errors.ts` 的 `errorMessage()`；页面/组件不要新增本地错误码字典。确有领域专用映射时，用 `errorMessage(error, overrides)` 传入覆盖表。
- **表单错误**：对话框内的字段错误要同时设置 `error`、`helperText` 和 `aria-invalid`/`aria-describedby`；新建文件夹把错误显示在字段下方和页面 Snackbar。
- **加载**：
  - 首屏/整块：`LoadingState`。
  - 列表内联：`CircularProgress` 小尺寸，保留原有 `aria-label`。
  - 骨架屏：仅 `BrowseListing` 使用。
- **静默失败**只允许出现在“非关键统计/可选装饰”场景；可交互操作必须给出 `Alert` 或 `Snackbar`。

## 4. Dialog

- 所有 Dialog 必须有可访问名称：`aria-labelledby` 指向 `DialogTitle` 的 `useId()`，或 `aria-label`。
- 表单型 Dialog 统一结构：`DialogTitle` → `DialogContent`（`Stack spacing={2} pt={0.5}`）→ 错误 `Alert` → `DialogActions`（取消 + 主按钮）。
- 主按钮在 `busy` 时显示 `CircularProgress` 并禁用；危险操作使用 `color="error"`。
- 复制链接/临时密码这类“一次性结果”使用 `CopySecretDialog`，不要复制两套 JSX。
- `ConfirmDialog` 的标题 id 由 `useId` 生成；不要硬编码。
- 对话框关闭后不要保留旧目录/旧账号的状态；Browse 的删除目标要保存 `{ path, entries }` 快照。

## 5. 设计 token

- **颜色**：唯一来源是 `m3.ts`；`theme.ts` 同时写入 MUI palette 与 `--md-sys-color-*` CSS 变量。
  - `npm run gen:theme` 以 `#3daa6a` 生成运行时直接读取的 `theme.generated.json`，同时同步 `index.html` 的初始主题色。
  - 组件内优先用 MUI 语义：`color="primary"`、`bgcolor: 'background.paper'`、`color: 'text.secondary'`。
  - 需要 CSS 变量时用 `var(--md-sys-color-*)`，不要写死 hex。
  - 成功状态使用 primary 角色，提示与警告使用 tertiary，错误使用 error。状态标签和提示同时使用文字或图标表达含义。
- **表面**：`mdSurface` 将 Level 0–4 依次映射到画布、工作区、嵌套卡片、浮层及重点表面。浮动组件使用基于 shadow 角色的 `mdFloatingShadow`，交互容器通过 `mdStateLayer` 混合成对的内容角色。
- **圆角**：`mdRadius` 为 `panel 28px / card 24px / tile 22px / control 14px / badge 12px / pill 999px`。新增代码优先使用主题默认值；需要字面量时从 `theme.ts` 的 `mdRadius` 取，不要新增散落数值。
- **间距**：以 8px 网格为主；`0.5` 的倍数可接受。避免 `0.35`、`0.85`、`1.15` 这类一次性数值。
- **字号**：优先使用 MUI 变体（`h6`、`subtitle1`、`body2`、`caption`），不要在 `sx` 里重复写 `fontSize`。
- **动效**：`theme.ts` 的 `mdMotion` 是经典 M3 duration/easing token 的唯一来源，同时映射到 MUI transitions 与 `--md-sys-motion-*`。状态反馈使用 short token；空间进入使用 medium2 + emphasized decelerate，退出使用 short4 + emphasized accelerate。组件优先用 MUI `Fade` 并展开 `mdFadeTransition`，不要新增散落时长、`ease` 或回弹曲线。
- **主题色 meta**：`index.html` 的 `theme-color` 与 `m3.light.surface` 保持同源；由 `theme.ts` 在运行时更新。

## 6. 响应式与移动端

- 断点语义：
  - `md`：主导航切换（侧栏 → Drawer、桌面工具栏 → 移动按钮）。
  - `lg`：信息密度切换（详情面板吸顶 ↔ Dialog、列表多列）。
  - `xl`：当前不使用。
- 底部导航固定时，页面底部预留 `calc(88px + env(safe-area-inset-bottom))`；优先复用 `mdPageBottomOffset` / `mdMobileNavOffset`，不要写散落值。
- `viewport-fit=cover` 下顶栏、全屏预览、Drawer 与左右浮层必须同时考虑安全区；复用 `mdSafeArea`，移动端输入框字号保持 16px 避免 iOS 自动缩放。
- 桌面骨架以代码常量为准：固定侧栏 264px；顶栏内容高度 ≥md 70px、<md 64px（另加顶部安全区）；详情面板 ≥lg 316px 吸顶，<lg 变 Dialog；移动 Drawer 288px（最大 86vw）。
- 触控目标最小 44×44；MUI 默认 38 的按钮在移动端场景需显式提高 `minHeight`（主题已为粗指针设备提供 `minHeight: 44`，包括顶栏主题切换用的 `MuiToggleButton`）。
- 全屏预览在 `<md` 使用两行头部：文件名与关闭按钮固定首行，操作栏次行横向滚动；正文用弹性高度而非固定减去估算值，底部安全区加在正文而非头部。图片/视频/PDF 填满可用区域，文本、Markdown、CSV 在内部滚动，Markdown 表格与代码块允许横向滚动。
- 网格在 `<md` 为 2 列；详情面板在 `<lg` 改为 Dialog。
- 触控选择栏固定在底部导航上方，`<sm` 使用两行布局，保证 320px 窄屏也能触达全部操作。浏览内容和上传面板用 `mdTouchSelectionClearance` 为选择栏留出空间。

## 7. 无障碍

- 所有图标按钮必须有 `aria-label`；导航项使用 `aria-current`；切换按钮使用 `aria-pressed`。
- 自绘可点击元素必须支持 Enter/Space，并提供 `:focus-visible` 轮廓。
- 动态结果（搜索条数、上传完成、删除结果）使用 `aria-live="polite"`；不要只依赖视觉提示。
- 表单错误需与字段关联（`aria-invalid` + `aria-describedby` 或 `helperText`）。
- 忙碌的 Dialog/按钮使用 `aria-busy`，并显示可感知的进度。
- 尊重 `prefers-reduced-motion`；CSS 动效包在 `motionAllowed` 内，MUI 动效由主题的 `motion.reducedMotion: 'system'` 自动归零，不要用 `disablePrefersReducedMotion` 绕过。
- 跳过链接（skip link）保持在 Layout 顶部。

## 8. 状态与事件契约（不要改）

| Key / 事件 | 用途 |
|---|---|
| `md-mode` | `light` / `dark` / `system`（默认跟随系统） |
| `md-view` / `md-sort` / `md-order` | 浏览视图与排序偏好 |
| `md-folder-placement` | 文件夹位置（`first` / `mixed`），默认文件夹在前 |
| `md-folder-open` | 桌面文件夹打开方式（`double-click` / `single-click`），默认双击打开 |
| `md-total-stats` | 公开区根统计缓存（10 分钟） |
| `md-upload:*` / `md-private-upload:*` | 上传断点续传 |
| `md-logout` | 跨标签页登出信号 |
| `md-session-expired` | 401 后跳登录 |
| `md-account-disabled` | 账号被禁用：登出并在登录页展示禁用提示 |
| `md-password-change-required` | 服务端要求改密时跳 `/account?force=1` |
| `md-stats-changed` | 统计失效 |
| `md-upload-done` | 上传完成后刷新目录 |

### 文件浏览交互

- 鼠标单击文件打开预览。文件夹默认单击选中、双击进入，可以改成单击进入。键盘聚焦后可用 Enter 或空格打开。
- Ctrl/⌘ 点击切换单项选择，Shift 点击按当前显示顺序连选。键盘可用 Ctrl/⌘+空格切换单项，或用 Shift+空格连选。
- 触控轻点打开，长按进入多选。在多选状态下轻点其他项目切换选择，通过工具栏打开、预览或全选本页。
- 触控选择模式只由 `selection.touch`（本次选择是否由触控建立）驱动；复选框、吸底选择栏和轻点切换统一读同一个 `touchSelectionMode`，不要用指针类型或 `selectionMode` 另行推断。
- 全选和取消全选只作用于当前显示的条目。切换目录、账号、搜索词或筛选条件会重置选择。
- 选择状态按 `[目录, 搜索词, 筛选]` 作用域保存，范围锚点用于 Shift 连选；不要把选择状态提升为全局。
- 全选后继续 Shift 连选是「合并范围」语义，不能把整页选区收缩成一段；全选时锚点设在首个显示项，取消全选时清空锚点。
- 批量删除与移动共用 `MAX_BULK_ACTIONS = 100`（`pages/browse/limits.ts`）；超过上限要在发起请求前提示分批，不要并发打满单例 `DRIVE_STATE`。
- 成员打开带 `?account=` 的链接时忽略该参数并 replace 到自己的空间；只有管理员进入跨账号视图。公开区不需要处理 `account`。
- 鼠标选择栏与摘要共用一行，避免第二次点击时文件夹位置跳动；触控选择栏吸底。
- 面包屑保留全部层级并按段编码路径，私有空间导航保留管理员 `account` scope；目录变化后把焦点移到当前目录，并将其横向滚入可见区域，避免键盘焦点回到页面顶部。
- 私有分页遇到 `BAD_CURSOR` 时提示并重新加载首屏；其他错误保留当前列表，不丢弃已加载内容。

## 9. 新增页面检查清单

- [ ] 使用 `PageContainer` + `PageHeader`（或在 `AdminShell` 内）。
- [ ] 空态用 `EmptyState`，错误用 `ErrorAlert`，加载用 `LoadingState`。
- [ ] 卡片用 `SectionCard`；复制字段用 `CopyField`（无 label 时传 `ariaLabel`）。
- [ ] 错误文案走 `errorMessage()`。
- [ ] Dialog 有 `aria-labelledby`；图标按钮有 `aria-label`；忙碌状态有 `aria-busy`。
- [ ] 移动端底部留白用统一 safe-area 值；触控目标 ≥44。
- [ ] 不新增 localStorage/sessionStorage 键；不改变 `md-*` 事件语义。
- [ ] 不引入新的散落圆角/字号；优先使用 `mdRadius` 和 MUI 变体。
- [ ] `npm run check`、`npm run lint`、`npm run format:check`、`npm run build` 通过。
