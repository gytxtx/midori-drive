# 重构规范方案：架构 / 界面 / 测试

> 状态：**已完成**（M0–M6）
> 范围：`worker/`、`web/`、`shared/`、`scripts/`、`docs/`、CI
> 原则：**行为不变**。API 契约、路由顺序、错误码、存储键、DO RPC、SQL 表结构全部保持。

## 执行进度

| 里程碑 | 状态 | 提交 |
|---|---|---|
| M0 基线复原 | ✅ | `chore: 固定 Node 版本并复原依赖基线` |
| M1 测试底座 | ✅ | `test: 引入 Vitest 并补充 220 个纯函数单元测试` |
| M2 工程规范 | ✅ | `style: 接入 Biome 并全量格式化` |
| M3 Worker 拆分 | ✅ | `refactor(worker): 拆分路由与 helper，index.ts 降至 96 行` |
| M4a 界面机械规范化 | ✅ | `refactor(web): 抽取通用界面组件与 hooks，拆分 Storage/AdminUsers/Activity` |
| M4b BrowsePage 拆分 | ✅ | `refactor(web): 拆分 BrowsePage 为 hooks 与展示组件` |
| M4c 设计 token | ✅ | `style(web): 导出 mdRadius 并替换高频圆角魔法数字` |
| M5 测试补强 | ✅ | `test: 迁移 R2/S3/WebAuthn 契约测试并按域拆分 drive 集成测试` |
| M5b 前端组件测试 | ✅ | `test: 补充 28 个前端组件测试` |
| M6 文档收口 | ✅ | 本文、`docs/ui-guidelines.md`、`docs/testing.md`、README/ARCHITECTURE/ISSUES |


---

## 0. 目标与原则

### 0.1 目标

1. **架构**：把 `worker/index.ts`（1322 行）和 `worker/drive-state.ts`（1262 行）拆成有明确边界的模块；把 `web` 的巨型页面拆成容器 + hook + 子组件。
2. **界面**：统一页面骨架、空态/错误/加载、卡片、对话框、复制字段、设计 token 与无障碍约定。
3. **测试**：在保留现有 Miniflare 集成覆盖的前提下，引入 Vitest 统一 runner，补齐纯函数、契约、UI 状态机和关键负向用例；CI 增加测试与格式门禁。

### 0.2 行为不变红线

以下内容在任何阶段都**不得改变**（拆分/迁移后需逐项核对）：

| 类别 | 不变量 |
|---|---|
| 路由 | `handle()` 的 first-match-wins 顺序；`/api/share/` 在 `/api/shares` 前；具体 passkey 路由在通用 `DELETE /api/admin/passkey/:id` 前 |
| 私有门禁 | 未登录访问未知私有路径返回 **401**（不是 404）；私有读写路由集合 `privateReadRoutes` / `privateWriteRoutes` |
| 错误 | `{ error, message }` 形状；`json()` 的 `no-store`；`/api/size` 的 `public, max-age=600`；每个 `status + code + message` |
| 游标 | 私有明文 JSON 游标、HMAC 签名浏览游标、数字 `before` 游标三种格式与 `scope` 字符串 |
| 上传 | Upload token 字段、6 小时 TTL、`.versions/<uuid>` 避让、私有 `FixedLengthStream`、`PART_SIZE=25 MiB` / `MAX_PARTS=10_000` |
| DO | RPC 方法名与签名（`drive-selftest.mjs` 通过子类直接调用）；`guarded()` 的 `{ value } \| { status, error, message }` 形状 |
| SQL | 表名/列名（测试直接 SQL `accounts/backends/mounts/private_entries`）；`DriveState` 构造迁移顺序 |
| 前端存储键 | `md-mode`、`md-view`、`md-sort`、`md-order`、`md-total-stats`、`md-upload:*`、`md-private-upload:*`、`md-logout` |
| 前端事件 | `md-session-expired`、`md-logout`、`md-stats-changed`、`md-upload-done` |
| 前端路由 | `App.tsx` 的 `lazy()` 路径与 `BrowsePage` 的 `key="public"/"private"`；路由级权限树 |

### 0.3 约束

- 每个里程碑独立提交，可单独回滚。
- 每个里程碑结束必须通过：`npm run check`、`npm test`、`npm run build`。
- 拆分只搬运代码，不顺手改逻辑、改文案、改默认值。
- 涉及 UI 的改动，必须附手工冒烟清单（见 §7）。

---

## 1. 现状摘要（审计结论）

### 1.1 后端

| 文件 | 行数 | 问题 |
|---|---:|---|
| `worker/index.ts` | 1322 | `handle()` 954 行线性 if 链；路由、鉴权、上传编排、限流、游标、缓存全内联 |
| `worker/drive-state.ts` | 1262 | 单 DO 类含 9 个业务域；直接对 `private_entries` 等表写 SQL，越过 `private-catalog.ts` |
| `worker/private-catalog.ts` | 603 | 与 `DriveState` 双向依赖（回调注入 + 外部写 SQL） |
| `worker/publish.ts` / `shares.ts` / `mounts.ts` | 409 / 157 / 109 | 边界基本清晰，但与 `DriveState` 有重复的挂载/后端解析与行映射 |

重复模式：4 条后端解析路径、2 份 `ensureColumn`、3 种游标、`readJson`/`requireMethod` 仅在 `index.ts` 内复制使用、`/api/size` 与 `/api/readme` 重复解析 owner/权限。

### 1.2 前端

| 文件 | 行数 | 问题 |
|---|---:|---|
| `web/src/pages/BrowsePage.tsx` | 962 | 24 个 `useState`、13 个 `useEffect`；承担导航/偏好/数据/选择/弹层/拖拽/上传目标 |
| `web/src/pages/StoragePage.tsx` | 618 | 页面 state + 两个内联 Dialog（15 + 6 state） |
| `web/src/pages/AdminUsersPage.tsx` | 465 | 表格 + 移动列表 + 邀请 + 4 个 Dialog |
| `web/src/components/Uploader.tsx` | 510 | **死代码**，全仓库 0 引用，被 `upload-queue.tsx` 取代 |

界面重复：加载态约 28 处、错误重试 5 处、`Card component="section"` 19 处、只读复制字段 6 处、剪贴板调用 8 处、页面容器偏移 4 份逐字相同；`components/ui/` 仅 4 个组件、159 行。

### 1.3 测试与工程化

| 项 | 现状 |
|---|---|
| 测试 | `scripts/*-selftest.mjs`：`drive` 33 个子测试/288 断言（94 KB 单体、顺序耦合）、`s3` 14 个、`backend` 1 个、`webauthn` 裸 `node` 脚本 |
| 前端测试 | **0**；无 Vitest/Jest/Testing Library/Playwright |
| CI | 已有 `check → test → build`；无 lint、无格式、无覆盖率、无 UI/E2E |
| 格式 | `.prettierrc` 配 `useTabs: true`，实际代码 2 空格；Prettier 未安装、未被脚本/CI 调用 |
| 环境 | 本地 `node_modules` 漂移（缺 `@cloudflare/workers-types`，多出未声明的 vitest/vite 8），需先 `npm ci` |

文档漂移：`ISSUES.md` 的 P2-12 仍写“无 CI / 未跟踪 / 无测试”，实际 CI 已存在、`drive-selftest.mjs` 已跟踪；`ARCHITECTURE.md` 写 drive 27 个测试，实际 33 个。

---

## 2. 目标结构

### 2.1 后端

```text
worker/
  index.ts                 入口：fetch/scheduled + 约 40 行路由分派
  routes/
    admin-routes.ts        账号 / 邀请 / 存储后端 / 挂载
    auth-routes.ts         登录 / 加入 / 登出 / 会话 / 改密 / 资料 / 吊销
    passkey-routes.ts      通行密钥注册 / 登录 / 删除
    share-routes.ts        分享创建 / 列表 / 撤销 / 免登录读取
    publish-routes.ts      发布任务 / 重试
    browse-routes.ts       config / list / search / shortcuts / size / readme
    file-routes.ts         公开文件
    transfer-routes.ts     upload init/part/complete/abort / mkdir / move / delete
  upload.ts                上传 init 编排（纯编排，不碰 HTTP）
  request.ts               readJson / requireMethod / recordCursor / isRecordId
  cursors.ts               privateCursor / read-writeBrowseCursor / browseOptions
  targets.ts               resolveTarget / requireLocatedPath / requireWritablePath / resolvePrivateOwner
  upload-token.ts          UploadToken + requireUploadToken
  public-query.ts          rootStats / publicSearch
  storage-validation.ts    backendKind/Name/Config、mountName/Prefix 等校验
  repos/                   SQL 仓库函数（接收 SqlStorage，事务边界留在 DriveState）
    accounts.ts
    invites.ts
    shortcuts.ts
    shares.ts
  sql.ts                   ensureColumn（去重）
  (其余模块保持原位)
```

`drive-state.ts` 保留：构造函数/迁移顺序、`this.files` 串行链、`writeBackend` 链、跨 DO 调用与所有 RPC 方法签名。

### 2.2 前端

```text
web/src/
  components/
    ui/                    PageContainer / LoadingState / ErrorAlert / SectionCard / CopyField / ConfirmDialog / EmptyState / PageHeader / StatusChip
    layout/                Layout / TopBar / Sidebar / AdminShell
    browse/                FileCard / DetailsPanel / DirectorySearch / FavoriteFolderButton / ReadmePanel / BrowseToolbar / BrowseDialogs / SelectionBar / ...
    storage/               ImportFilesDialog
    dialogs/               PreviewDialog / ShareDialog / PublishDialog / MoveDialog / FolderPicker
  hooks/                   useAsyncResource / usePollingResource / useCopyToClipboard
  pages/
    browse/                BrowsePage 容器 + useBrowse* hooks + BrowseListing / BrowseSummary / BrowseOverlays
    storage/               StoragePage 容器 + useStorageAdmin + BackendSection / MountSection / BackendDialog / MountDialog
    admin-users/           AdminUsersPage 容器 + useAccountsAdmin + AccountsTable / AccountsMobileList / InvitesSection / QuotaDialog / CopySecretDialog
    activity/              SharesPage / PublishJobsPage + useRecordPage
  (其余保持)
```

### 2.3 测试

```text
tests/
  helpers/                 bundle / miniflare / http / fixtures / s3
  unit/
    shared/               access / browse
    worker/               paths / accounts / http / crypto / mounts / r2 / limiter / backend-secrets / backends/types / backends/s3/{signing,xml}
    web/                  util / preview-text / errors / passkeys / session / folder-upload
  integration/
    backends/             r2-contract / s3/adapter
    drive/                storage / auth / accounts / catalog / shares / uploads / publish / browse
  web/                    setup + browse-directory / upload-queue + components/* + pages/*
  e2e/                    public / login / private-upload / share / publish（可选）
```

---

## 3. 里程碑总览

| 里程碑 | 内容 | 主要产出 | 验证 | 风险 |
|---|---|---|---|---|
| **M0 基线复原** | `npm ci`、记录基线、补 `engines`/`.nvmrc` | 可复现环境 | `check` / `test` / `build` 全绿 | 低 |
| **M1 测试底座** | Vitest + jsdom + Testing Library；测试目录；纯函数单测 | `vitest.config.ts`、`tests/unit/**` | `test:unit` 通过 | 低 |
| **M2 工程规范** | 格式/lint 工具与 CI 门禁 | Biome（或 Prettier+ESLint）、`format`/`lint` 脚本 | 全量检查通过 | 中（一次性格式化 diff 大） |
| **M3 Worker 拆分** | 批次 A→B→C→D | `worker/routes/*`、helpers、repos | 每批后 `check` + `test:drive` | 中 |
| **M4 界面规范** | 机械抽件 → hooks → 拆页面 → token 化 | `components/ui/*`、`hooks/*`、`pages/*/*` | `check` + RTL + 冒烟 | 中-高（BrowsePage 时序） |
| **M5 测试补强** | 契约迁移、drive 按域拆分、缺口用例 | `tests/integration/**`、`tests/web/**` | 新旧测试并行全绿 | 中 |
| **M6 文档收口** | 更新架构/README/ISSUES；新增 UI/测试规范 | `ARCHITECTURE.md`、`docs/ui-guidelines.md`、`docs/testing.md` | 文档与代码一致 | 低 |

> 顺序理由：先恢复环境并建立测试护栏（M0–M1），再动代码（M3–M4），测试补强与拆分并行推进（M5），最后统一文档。

---

## 4. 详细阶段

### M0 基线复原（0.5 天）

1. 删除/忽略漂移的本地 `node_modules` 状态，执行 `npm ci`。
2. 记录基线：`npm run check`、`npm test`、`npm run build`，把输出存档到方案讨论（不入库）。
3. 补 `engines.node`（`>=22`）与 `.nvmrc`（`22`），与 CI 对齐。
4. 不改任何业务代码。

**完成标准**：三条命令在本机与 CI 行为一致；无未声明依赖。

### M1 测试底座 + 纯函数单测（1–2 天）

1. 安装与 Vite 6 兼容的 `vitest`、`jsdom`（或 `happy-dom`）、`@testing-library/react`、`@testing-library/user-event`、`@testing-library/jest-dom`、`@vitest/coverage-v8`。
2. 新增：
   - `vitest.config.ts`：`environment: 'node'` 默认，web 测试用 `environment: 'jsdom'`。
   - `tsconfig.test.json`：包含 `tests/`，复用 worker/web 两套 lib。
   - `tests/helpers/*`：统一 esbuild 打包、Miniflare 启动、HTTP 断言（后续 M5 使用）。
3. `package.json` 脚本：
   - `test:unit` → `vitest run tests/unit`
   - `test:integration` → `vitest run tests/integration`
   - `test:web` → `vitest run tests/web`
   - `test` 暂时保持现有四步 + 新步骤，避免一次切换风险。
4. 首批单测（纯函数，无需 mock）：
   - `shared/access.ts`、`shared/browse.ts`
   - `worker/paths.ts`、`worker/accounts.ts`、`worker/http.ts`、`worker/crypto.ts`、`worker/mounts.ts`、`worker/r2.ts`（`guessContentType`/`toFileEntry`/`parseRange`）、`worker/limiter.ts`
   - `worker/backend-secrets.ts`、`worker/backends/types.ts`
   - `worker/backends/s3/signing.ts`、`worker/backends/s3/xml.ts`
   - `web/src/util.ts`、`web/src/preview-text.ts`、`web/src/errors.ts`、`web/src/passkeys.ts`、`web/src/session.tsx`（`hasPermission`）、`web/src/folder-upload.ts`
5. CI 增加 `npm run test:unit`。

**完成标准**：`test:unit` 稳定通过；覆盖路径校验、账号校验、Cookie/安全头、加密信封、SigV4/XML 纯逻辑、前端格式化/CSV。

**重点用例**（当前完全缺失）：
- `normalizeRel`/`decodePath`/`keyFor`/`assertObjectName` 的穿越、控制字符、超长段、超长 key。
- `parseRange` 的 `bytes=/start-end/suffix/超界/多段`。
- SigV4 已知向量；XML 的 DTD/ENTITY、CDATA、注释、畸形标签。
- `preview-text` 的 UTF-8/UTF-16 BOM/GB18030、CSV 引号/换行/上限。

### M2 工程规范（0.5–1 天）

> 需先确认工具选型（见 §6 决策点）。

1. 格式基线修正：`.prettierrc`/`.editorconfig` 与代码现状（2 空格、单引号、分号）对齐。
2. 增加格式与 lint：
   - **方案 A（推荐）Biome**：一个依赖同时做 format + lint；删除 `.prettierrc`。
   - 方案 B：Prettier + ESLint（`typescript-eslint` + `eslint-plugin-react-hooks`）。
3. 一次性格式化单独提交，commit 信息标注 `style: 全量格式化（无逻辑变更）`，并写入 `.git-blame-ignore-revs`。
4. 脚本：`format`、`format:check`、`lint`、`lint:fix`。
5. CI 增加 `format:check` 与 `lint`。

**完成标准**：格式/lint 全绿；业务 diff 为零；后续改动可被门禁约束。

### M3 Worker 架构拆分（3–4 天）

按审计给出的低风险顺序，每批一个 commit：

| 批次 | 内容 | 新文件 | 验证 |
|---|---|---|---|
| **A 纯搬运** | `ensureColumn` 去重；`readJson`/`requireMethod`/`recordCursor`/`isRecordId`；三种游标；`resolveTarget` 系列；`UploadToken`；`rootStats`/`publicSearch` | `sql.ts`、`request.ts`、`cursors.ts`、`targets.ts`、`upload-token.ts`、`public-query.ts` | `check` + `test:drive` |
| **B 路由域** | 按 admin → auth/passkey → share/publish → browse → transfer 拆 `handle()`；`index.ts` 只留门禁 + 约 40 行分派 | `routes/*.ts`、`upload.ts` | 每域后 `test:drive` |
| **C DO 内部** | 先抽无状态校验，再抽 SQL 仓库；**不动** `private-catalog` 双向耦合 | `storage-validation.ts`、`repos/*.ts` | `test:drive` 全绿 |
| **D 适配器边界** | 拆 `Space` 类型、`guessContentType`/`toFileEntry`；统一 `BackendConfig`/S3 配置 | `entries.ts`、`spaces.ts`、`storage-config.ts` | `test:backend` + `test:s3` + `test:drive` |

**明确不做**（风险 > 收益，留待后续）：
- 把私有表 SQL 收回 `PrivateCatalog`（触及 `private_pending`/`recover`/改名/级联）。
- 统一 S3 解析器缓存策略（会改变目录操作是否命中 60s 缓存）。

**完成标准**：`index.ts` ≤ 150 行；`handle()` 只剩分派；所有现有测试不改断言即通过。

### M4 界面规范与页面拆分（4–6 天）

> 顺序：先抽纯展示（不改状态）→ 再抽 hooks（逐页验证时序）→ 最后拆大页面 → token 化。

#### M4.1 机械清理（低风险）

1. 删除 `web/src/components/Uploader.tsx`（0 引用）。
2. 新增 `components/ui/`：
   - `PageContainer`（替换 4 份逐字相同的容器 + maxWidth/padding/safe-area）
   - `LoadingState` / `PageFallback`（替换约 28 处 `CircularProgress` 变体）
   - `ErrorAlert`（可选 retry；替换 5 处“重试”模式与页面顶部 error）
   - `SectionCard`（Card + CardContent + 图标标题 + actions；保留 3 种 padding 变体）
   - `CopyField`（只读 + 聚焦全选 + 复制）
3. 新增 `hooks/useCopyToClipboard.ts`，替换 8 处剪贴板回退逻辑。
4. 统一错误字典：把 `MoveDialog`/`PublishDialog`/`SharePage`/`StoragePage` 的本地错误映射并入 `errors.ts`。
5. 无障碍小修：`BrowseToolbar` 视图切换/移动端“新建”补 `focus-visible`；`ConfirmDialog` 用 `useId`；`BrowsePage` 详情 `aria-labelledby`；搜索/操作结果加 `aria-live="polite"`。

#### M4.2 数据层 hooks（中风险）

1. `hooks/useAsyncResource.ts`：暴露 `keepDataOnError`、`initialLoading`、`reload`，先迁 6 个简单页面：`FolderShortcutsPage`、`SharePage`、`AdminPage`、`Sidebar`、`FavoriteFolderButton`、`FolderPicker`。
2. `hooks/usePollingResource.ts` + `pages/activity/useRecordPage.ts`：迁 `DriveActivityPage` 的 1800ms 轮询与游标栈。
3. 每个页面迁移后逐项核对：首次 loading、失败文案、Abort、刷新是否保留旧数据。

#### M4.3 拆页面（中-高风险）

1. `StoragePage`：抽 `useStorageAdmin`、`BackendSection`、`MountSection`、`BackendDialog`、`MountDialog`；`ImportFilesDialog` 移入 `components/storage/`。保持 `act()` 的 notice/busy/close/reload 顺序。
2. `AdminUsersPage`：抽 `useAccountsAdmin`、`AccountsTable`、`AccountsMobileList`、`InvitesSection`、`QuotaDialog`、`CopySecretDialog`；保留 `busy` 字符串键语义。
3. `DriveActivityPage`：拆为 `pages/activity/SharesPage.tsx` / `PublishJobsPage.tsx`，同步 `App.tsx` 的 lazy 映射。
4. `BrowsePage`（分 5 小步，每步跑冒烟）：
   - a) `useBrowsePreferences` / `useBrowseStats` / `useDirectoryReadme`
   - b) `BrowseListing` + `BrowseEmptyState`
   - c) `useBrowseSelection`
   - d) `useBrowseActions`
   - e) `useBrowseDialogs` + `BrowseOverlays`
   - 关键不变量：切目录时 17 个 `setState` + `scrollTo`、`key` 属性、`activeTarget` 注册/清理、`md-upload-done` 匹配。

#### M4.4 设计 token 化

1. `theme.ts`：新增 `MuiCardContent` 默认 padding；导出 `mdRadius = { panel: 28, card: 24, control: 14, badge: 12, pill: 999 }`。
2. 页面容器偏移 token：统一 `--md-content-offset` / safe-area，消除 76–148px 的魔法数字。
3. `index.html` 的 `theme-color` 改为与 `m3.light.surface` 同源。
4. 分批替换 46 处圆角字面量（先 28/24/12 三类），每次只改一类并截图对比。

**完成标准**：页面容器 ≤ 300 行（`BrowsePage`）、≤ 200 行（`StoragePage`/`AdminUsersPage`）；无逐字重复的容器/空态/加载/卡片头；视觉无回归。

### M5 测试补强（2–3 天，可与 M3/M4 并行）

1. **契约正规化**：
   - `backend-selftest` → `tests/integration/backends/r2-contract.test.ts`
   - `s3-selftest` → `tests/integration/backends/s3/adapter.test.ts`，改用 `S3Client` 的 `fetch` 注入，不再改全局 `fetch`
   - `webauthn-selftest` → `tests/unit/worker/webauthn.test.ts`（或 integration），去掉 CLI 写 `.tmp/`
2. **drive 单体按域拆分**：`storage/auth/accounts/catalog/shares/uploads/publish/browse`；保留旧脚本直到 parity。
3. **补齐负向缺口**：
   - Origin 缺失/错误 → `ORIGIN_REQUIRED` / `ORIGIN_NOT_ALLOWED`
   - 路由级 429 + `Retry-After`；`shardFor`、本地窗口、平台 binding 降级
   - 错误密码、禁用账号登录、会话过期
   - `profile`、`revoke-others`、`clear-passkeys`、passkey 删除
   - `publish/retry` 的 `COPY_FAILED` 成功路径
   - 0/超最大文件、`MAX_PARTS`、非法 partNumber、`PART_TOO_LARGE`、abort 过期 token
   - 公开 `/api/size` 的 10 分钟缓存
4. **前端测试**（随 M4 同步）：
   - `browse-directory`、`upload-queue`（`useFakeTimers` 覆盖 61s 重试）
   - `LoginPage`、`SharePage`、`UploadDock`、`PreviewDialog`、`MoveDialog`、`BrowseDialogs`、`ShareDialog`、`PublishDialog`
   - `PermissionRoute` 路由权限
5. **E2E（可选，确认后再排）**：Playwright 冒烟公开浏览、登录、私有上传、分享、发布。

**完成标准**：新测试与旧脚本并行全绿；关键负向路径均有断言；UI 状态机有回归。

### M6 文档收口（0.5 天）

1. 更新 `ARCHITECTURE.md` 的目录结构、路由表、前端章节（与新文件一致）。
2. 更新 `README.md` 的目录与测试命令。
3. 修正 `ISSUES.md` 的过时事实（CI 已存在、drive 已跟踪、33 个子测试），把 P2-12 标记为已处理。
4. 新增：
   - `docs/ui-guidelines.md`：页面容器、SectionCard、空/错/载、Dialog、CopyField、断点语义（`md`=导航、`lg`=信息密度）、触控 44、`aria-live`。
   - `docs/testing.md`：测试分层、目录、命令、fixture 约定、如何新增用例。

---

## 5. 逐里程碑验证

| 命令 | M0 | M1 | M2 | M3 | M4 | M5 |
|---|---|---|---|---|---|---|
| `npm run check` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `npm test`（旧四步） | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `npm run test:unit` | — | ✅ | ✅ | ✅ | ✅ | ✅ |
| `npm run test:integration` | — | — | — | — | — | ✅ |
| `npm run test:web` | — | — | — | — | ✅ | ✅ |
| `npm run build` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `npm run lint` / `format:check` | — | — | ✅ | ✅ | ✅ | ✅ |

UI 手工冒烟（M4 每步、M5 收尾）：

1. 公开区：浏览、搜索、排序/筛选、网格/列表、预览（图/视频/音频/文本/MD/PDF/CSV）、下载、复制直链。
2. 私有区：登录、上传（含分片/断点/取消）、建目录、移动、删除、分享、发布、README、统计。
3. 管理员：账号列表/邀请/禁用/重置密码/配额、存储后端 CRUD/测试、挂载 CRUD/卸载/恢复/导入。
4. 分享页：密码解锁、预览、下载、过期/撤销。
5. 权限：成员不能进管理页；管理员 `?account=` 代看；401 跳登录。
6. 响应式：<md 底部导航/Drawer、≥lg 详情面板；深浅色切换。

---

## 6. 决策点（需确认）

1. **格式/lint 选型**：Biome（推荐，一个依赖）还是 Prettier + ESLint？
2. **一次性全量格式化**：接受一个“无逻辑变更”的大 diff 提交，还是只对新增/修改文件执行格式？
3. **E2E**：本次是否纳入 Playwright 冒烟，还是留到 M5 之后单独排期？
4. **drive-selftest 拆分**：M5 内完成按域拆分，还是先保留单体、只补纯函数与 UI 测试？
5. **里程碑执行方式**：一次性按 M0–M6 全部落地，还是每完成一个里程碑暂停给你验收？

---

## 7. 风险与回滚

| 风险 | 应对 |
|---|---|
| 本地依赖漂移导致基线不可信 | M0 强制 `npm ci`；CI 为准 |
| 一次性格式化污染 blame | 单独 commit + `.git-blame-ignore-revs` |
| 拆 `BrowsePage` 破坏切目录时序 | 分 5 小步，每步冒烟；保留 `key` 与 `directoryScope` 重置逻辑 |
| 拆 `index.ts` 改变路由优先级 | 每批只搬代码；`test:drive` 覆盖 first-match-wins 与 401/404 语义 |
| 抽 `drive-state` 仓库破坏事务 | 事务边界留在 DO 类内；仓库函数只接收 `SqlStorage`；不改 RPC 签名 |
| 测试工具链与 wrangler 传递依赖冲突 | M1 固定版本；`tests/helpers` 隔离；S3 改用注入 `fetch` |
| 统一 S3 缓存改变行为 | 本方案明确不做（留待独立评估） |

回滚粒度：每个 commit 独立可 revert；里程碑内按批次提交，单个批次失败不影响已完成批次。

---

## 8. 预期结果

- `worker/index.ts`：1322 → ≤150 行；`handle()` 只做门禁与分派。
- `worker/drive-state.ts`：保留不变量，SQL 仓库按域拆出，类体显著缩短。
- `web`：无死代码；页面 ≤ 300/200 行；新增 8 个通用 UI 组件与 3 个 hooks；页面容器/空态/加载/错误/卡片头不再重复。
- 测试：Vitest 统一 runner；纯函数、契约、drive 集成、UI 组件四层；CI 增加 unit/web/lint/format 门禁。
- 文档：架构、UI、测试三份规范与代码同步。
