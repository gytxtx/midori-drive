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

- 默认 `maxWidth=1120`、`px={{ xs: 2, md: 3 }}`、`pt={{ xs: 1.5, md: 2.5 }}`、`pb={{ xs: 'calc(88px + env(safe-area-inset-bottom))', md: 5 }}`。
- `AdminShell`、`AccountPage`、`FolderShortcutsPage`、`SharesPage`、`PublishJobsPage` 已迁移；新页面直接复用。
- `BrowsePage` 是特例：它自带面包屑与列表滚动区，容器参数由页面内部决定，不要强行套 `PageContainer`。
- 管理页使用 `AdminShell`（内部已包含 `PageContainer` + `PageHeader` + 刷新/操作区）。

## 2. 通用组件

| 组件 | 用途 | 约定 |
|---|---|---|
| `ui/PageHeader` | 页面标题 + 可选徽章/副标题/操作 | 主标题用 `h1`；副标题用 `body2` + `text.secondary` |
| `ui/SectionCard` | 卡片 + 图标标题 + actions | `padding` 支持 `default` / `compact` / `roomy`；不要为单页改默认值 |
| `ui/EmptyState` | 空目录/空列表 | 72px 主色徽章 + 标题 + 描述 + 可选操作 |
| `ui/LoadingState` | 加载态 | 通过 `size`/`minHeight`/`label` 保留各页原有尺寸；不改变条件渲染 |
| `ui/ErrorAlert` | 错误 + 可选重试 | 只有原页面显示重试按钮时才传 `onRetry` |
| `ui/ConfirmDialog` | 危险/确认操作 | `danger` 用于删除/撤销；`busy` 禁用确认 |
| `ui/StatusChip` | 状态标签 | `tone` 映射到 M3 颜色角色 |
| `ui/CopyField` | 只读链接/密码 | 默认内联复制按钮；需要旧版“字段 + DialogActions 按钮”时用 `showCopyButton={false}` |

新增通用组件前先检查以上清单；只有被 2 个以上页面使用、且结构稳定时才放入 `ui/`。

## 3. 空态、错误、加载

- **空态**：使用 `EmptyState`，不要用裸 `Typography` 或 `Alert severity="info"` 代替。
- **错误**：页面级错误用 `ErrorAlert`；Dialog 内错误用 `Alert severity="error"`，不要直接展示服务端 code。
- **错误文案**：统一走 `errors.ts` 的 `errorMessage()`；页面/组件不要新增本地错误码字典。确有领域专用映射时，用 `errorMessage(error, overrides)` 传入覆盖表。
- **加载**：
  - 首屏/整块：`LoadingState`。
  - 列表内联：`CircularProgress` 小尺寸，保留原有 `aria-label`。
  - 骨架屏：仅 `BrowseListing` 使用。
- **静默失败**只允许出现在“非关键统计/可选装饰”场景；可交互操作必须给出 `Alert` 或 `Snackbar`。

## 4. Dialog

- 所有 Dialog 必须有可访问名称：`aria-labelledby` 指向标题（优先），或 `aria-label`。
- 表单型 Dialog 统一结构：`DialogTitle` → `DialogContent`（`Stack spacing={2} pt={0.5}`）→ 错误 `Alert` → `DialogActions`（取消 + 主按钮）。
- 主按钮在 `busy` 时显示 `CircularProgress` 并禁用；危险操作使用 `color="error"`。
- 复制链接/临时密码这类“一次性结果”使用 `CopySecretDialog`，不要复制两套 JSX。
- `ConfirmDialog` 的标题 id 由 `useId` 生成；不要硬编码。

## 5. 设计 token

- **颜色**：唯一来源是 `m3.ts`；`theme.ts` 同时写入 MUI palette 与 `--md-sys-color-*` CSS 变量。
  - 组件内优先用 MUI 语义：`color="primary"`、`bgcolor: 'background.paper'`、`color: 'text.secondary'`。
  - 需要 CSS 变量时用 `var(--md-sys-color-*)`，不要写死 hex。
- **圆角**：面板 28、卡片 24、瓦片 22、控件 14、徽章 12、胶囊 999。新增代码优先使用主题默认值；需要字面量时从 `theme.ts` 的 `mdRadius` 取（`panel`/`card`/`tile`/`control`/`badge`/`pill`），不要新增散落数值。
- **间距**：以 8px 网格为主；`0.5` 的倍数可接受。避免 `0.35`、`0.85`、`1.15` 这类一次性数值。
- **字号**：优先使用 MUI 变体（`h6`、`body2`、`caption`），不要在 `sx` 里重复写 `fontSize`。
- **主题色 meta**：`index.html` 的 `theme-color` 与 `m3.light.surface` 保持同源；由 `theme.ts` 在运行时更新。

## 6. 响应式与移动端

- 断点语义：
  - `md`：主导航切换（侧栏 → Drawer、桌面工具栏 → 移动按钮）。
  - `lg`：信息密度切换（详情面板吸顶 ↔ Dialog、列表多列）。
  - `xl`：当前不使用。
- 底部导航固定时，页面底部预留 `calc(88px + env(safe-area-inset-bottom))`；不要写 76/78/82/96/104 等散落值。
- 触控目标最小 44×44；MUI 默认 38 的按钮在移动端场景需显式提高 `minHeight`。
- 网格在 `<md` 为 2 列；详情面板在 `<lg` 改为 Dialog。

## 7. 无障碍

- 所有图标按钮必须有 `aria-label`；导航项使用 `aria-current`；切换按钮使用 `aria-pressed`。
- 自绘可点击元素必须支持 Enter/Space，并提供 `:focus-visible` 轮廓。
- 动态结果（搜索条数、上传完成、删除结果）使用 `aria-live="polite"`；不要只依赖视觉提示。
- 表单错误需与字段关联（`aria-invalid` + `aria-describedby` 或 `helperText`）。
- 尊重 `prefers-reduced-motion`；动画只用于 `md-morph` / `md-fade-in`。
- 跳过链接（skip link）保持在 Layout 顶部。

## 8. 状态与事件契约（不要改）

| Key / 事件 | 用途 |
|---|---|
| `md-mode` | `light` / `dark` |
| `md-view` / `md-sort` / `md-order` | 浏览视图与排序偏好 |
| `md-folder-open` | 桌面文件夹打开方式（`double-click` / `single-click`），默认双击打开 |
| `md-total-stats` | 公开区根统计缓存（10 分钟） |
| `md-upload:*` / `md-private-upload:*` | 上传断点续传 |
| `md-logout` | 跨标签页登出信号 |
| `md-session-expired` | 401 后跳登录 |
| `md-stats-changed` | 统计失效 |
| `md-upload-done` | 上传完成后刷新目录 |

## 9. 新增页面检查清单

- [ ] 使用 `PageContainer` + `PageHeader`（或在 `AdminShell` 内）。
- [ ] 空态用 `EmptyState`，错误用 `ErrorAlert`，加载用 `LoadingState`。
- [ ] 卡片用 `SectionCard`；复制字段用 `CopyField`。
- [ ] 错误文案走 `errorMessage()`。
- [ ] Dialog 有 `aria-labelledby`；图标按钮有 `aria-label`。
- [ ] 移动端底部留白用统一 safe-area 值；触控目标 ≥44。
- [ ] 不新增 localStorage/sessionStorage 键；不改变 `md-*` 事件语义。
- [ ] `npm run check`、`npm run lint`、`npm run format:check`、`npm run build` 通过。
