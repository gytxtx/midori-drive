# 小绿网盘（midori-drive）架构说明

> 基于 2026-11-29 工作区整理。目录与流程以当前代码为准；历史方案见 [`docs/refactor-plan.md`](./docs/refactor-plan.md)、[`docs/adr/`](./docs/adr/) 和 [`docs/reviews/2026-11-29-full.md`](./docs/reviews/2026-11-29-full.md)。
>
> 已知问题、修复状态和验证结果见 [ISSUES.md](./ISSUES.md)。术语见 [GLOSSARY.md](./GLOSSARY.md)。

---

## 1. 项目定位

小绿网盘是部署在 **Cloudflare Workers** 上的轻量网盘：

- **公开区**：匿名可浏览、搜索、预览、下载；一个空间可以有根挂载和多个具名挂载。
- **私有区**：登录后可读写；每个账号一棵独立目录树，管理员可以用 `?account=<id>` 查看成员空间。
- **分享**：为私有文件和文件夹生成只读免登录链接，支持密码、1/7/30 天有效期、撤销和打开次数。
- **发布**：把私有文件后台复制到公开区，带进度、失败重试和同后端服务端直拷。
- **账号**：`administrator` / `member` 两种角色；邀请制注册、禁用、重置密码、角色调整和每账号容量限额。
- **不使用 D1**：元数据放在 Durable Objects 的 SQLite 中，通行密钥放在 KV，文件放在 R2 或 S3 兼容后端。

技术栈：

| 层 | 技术 |
|---|---|
| 边缘运行时 | Cloudflare Workers（TypeScript） |
| 前端 | React 19 + React Router 7 + MUI 9 + Vite 8 |
| 设计系统 | Material 3 颜色角色（seed `#3daa6a`），映射到 MUI 主题 |
| 存储 | R2、可经挂载接入的 S3 兼容后端、KV（旧 WebAuthn 凭据迁移源）、Durable Objects × 3（SQLite） |
| 文档/预览 | marked + DOMPurify；PDF/图片/音视频使用浏览器原生能力 |
| 测试 | Vitest + Miniflare + Testing Library；Node 自测脚本保留为兼容入口 |

---

## 2. 总体架构

```text
                           ┌──────────────────────────────────────────┐
                           │ Browser                                  │
                           │  React SPA / 分享页 / 预览 / 上传队列     │
                           └───────────────┬──────────────────────────┘
                                           │ same-origin fetch / Range
                 ┌─────────────────────────┴─────────────────────────┐
                 │ Worker: midori-drive                              │
                 │                                                   │
                 │  /api/*   路由、鉴权、限流、上传编排               │
                 │  /file/*  公开文件流式读取（Range → 206）          │
                 │  其他路径 → ASSETS（SPA，含 /share/:id）           │
                 └───┬───────────┬──────────────┬──────────────┬─────┘
                     │           │              │              │
          ┌──────────▼──┐  ┌─────▼──────┐  ┌────▼─────────┐  ┌─▼──────────────┐
          │ R2 / S3      │  │ R2 / S3    │  │ DRIVE_STATE  │  │ PUBLISH_QUEUE  │
          │ 公开挂载     │  │ 私有挂载   │  │ DO + SQLite  │  │ DO + SQLite    │
          │              │  │            │  │ 账号/会话/   │  │ 发布任务/分片  │
          │              │  │            │  │ 私有目录/    │  │ alarm 驱动     │
          │              │  │            │  │ 分享/收藏    │  │                │
          └──────────────┘  └────────────┘  └──────────────┘  └────────────────┘
                     │                            │
                     │                    ┌───────▼────────┐   ┌──────────────┐
                     │                    │ LIMITER DO ×16 │   │ AUTH KV      │
                     │                    │ 按 IP 滑动窗口 │   │ WebAuthn     │
                     │                    └───────┬────────┘   └──────────────┘
                     │                            │
                     │                    ┌───────▼──────────────────────────┐
                     └───────────────────►│ RL_* 平台 Rate Limiting（兜底） │
                                          └──────────────────────────────────┘
```

关键边界：

1. **公开/私有物理隔离**：公开对象键属于公开挂载的根前缀；私有对象键属于私有挂载的根前缀加账号前缀。新实例从空挂载列表开始，由管理员添加后端和挂载。
2. **控制面与数据面**：Worker 负责鉴权、目录索引、上传编排；文件内容尽量流式透传，不整文件缓冲到 Worker 内存。
3. **单例状态**：`DRIVE_STATE` 和 `PUBLISH_QUEUE` 使用固定名称（`owner` / `public`），即全站共用一份索引与一条发布队列。
4. **跨 DO 协作**：`DriveState` 提交私有目录变更和挂载改名意图；`PublishQueue` 负责公开写入、发布复制以及消费改名意图。跨 DO 调用失败时，持久化意图保证后续 alarm 能补做。
5. **边缘缓存**：公开目录统计 `/api/v1/public/statistics` 使用 Cache API（10 分钟）；公开文件响应 5 分钟；私有与分享响应 `no-store`。

---

## 3. 目录结构

```text
ARCHITECTURE.md          架构说明
ISSUES.md                问题与修复状态
GLOSSARY.md              领域术语
docs/                    测试、界面、ADR、历史审查和重构方案
.github/workflows/ci.yml Biome lint/format、类型检查、Vitest + 集成测试、构建

shared/
  access.ts              角色 → 权限位映射
  browse.ts              目录条目、排序/筛选、游标相关类型
  base64url.ts           跨 Worker/Web 的 Base64URL 编解码

worker/
  index.ts               入口、私有门禁、路由分派（约 96 行）
  routes/                admin / auth / passkey / share / publish / browse / file / transfer
  upload.ts              上传 init 编排
  upload-sessions.ts     DRIVE_STATE 内的上传会话、已确认分片、claim 与清理（SQLite）
  request.ts             readJson / requireMethod / recordCursor / limitFile
  cursors.ts             私有/浏览/记录三种游标
  targets.ts             挂载定位、可写检查、私有 owner
  upload-token.ts        UploadToken 与校验
  public-query.ts        公开根统计与跨挂载搜索
  storage-validation.ts  后端/挂载参数校验
  sql.ts                 ensureColumn
  auth.ts                密码校验、HMAC 会话、权限、同源校验、改密门禁
  accounts.ts            账号类型、输入校验、旧表加账号列
  drive-state.ts         DriveState DO：账号/会话/分享/收藏/后端/挂载 + 私有目录入口
  private-catalog.ts     私有区目录索引（SQLite）、pending/recover/cleanup
  shares.ts              分享创建、解锁、列表、读取、撤销
  publish.ts             PublishQueue DO：后台复制、分片、重试、挂载改名消费
  mounts.ts              存储后端/挂载模型与逻辑路径
  storage-runtime.ts     按挂载解析后端（S3 时解密凭证并缓存 60 秒）
  backend-secrets.ts     HKDF + AES-GCM 凭证信封
  backends/              R2 与 S3 适配器（S3 含 SigV4 / XML / ListV2 / CopyObject / DeleteObjects）
  webauthn.ts            CBOR 解析、注册/断言校验（ES256/RS256/Ed25519）、按账号分区凭据
  r2.ts                  公开区列目录、Range、分片、mkdir、删除、统计（后端无关封装）
  paths.ts               前缀隔离、路径规范化、对象名校验
  http.ts                HttpError、JSON、Cookie、安全响应头
  crypto.ts              HMAC、SHA-256、签名 JSON
  ratelimit.ts           本地窗口 + 分片 DO + 平台 binding 兜底
  rate-window.ts         限流滑动窗口纯逻辑
  limiter.ts             RateLimiter DO（16 分片，内存窗口）
  limits.ts              分片大小、上传上限与限流规格常量
  types.ts               Worker 绑定类型（手写维护）

web/
  index.html             SPA 入口
  public/_headers        静态资源安全头
  src/
    main.tsx             React 挂载
    App.tsx              路由、主题模式、权限路由、React.lazy 拆包
    session.tsx          会话上下文、跨标签页登出、上传缓存清理
    upload-queue.tsx     上传队列 Provider：分片并发、断点续传、去重、取消与重试
    browse-directory.ts  目录读取状态、条目去重与 loadMore
    config.tsx           站点配置（品牌、最小密码长度、上传上限、分片大小）
    errors.ts            服务端错误码 → 中文文案
    api.ts               fetch 封装、ApiError、401/改密事件
    types.ts             前端 DTO
    util.ts              路径/URL/格式化/文件类型
    folder-upload.ts     文件与目录拖拽/选择
    preview-text.ts      文本解码（UTF-8/UTF-16 BOM/GB18030）、CSV 解析
    passkeys.ts          WebAuthn 浏览器端封装
    theme.ts             M3 角色 → MUI 主题、mdRadius、mdSurface
    m3.ts                M3 颜色值（仍由 `scripts/gen-theme.mjs` 输出后手动同步）
    styles.css           全局样式、动效、Markdown 排版、无障碍
    pages/               浏览、管理、分享、快捷方式、账号、登录、邀请
    pages/browse/        BrowsePage 容器、7 个 hooks、BrowseView
    pages/storage/       后端/挂载区块与对话框
    pages/admin-users/   账号表格、邀请、配额与临时密码对话框
    pages/activity/      SharesPage / PublishJobsPage / useRecordPage
    components/ui/       页面容器、加载/错误/空态、卡片、复制字段、确认框、状态标签
    components/browse/   列表、摘要、详情、弹层、工具栏、拖拽遮罩
    components/storage/  ImportFilesDialog
    components/          Layout、导航、卡片、预览、上传、各类对话框
    hooks/               useCopyToClipboard 等通用 hooks

scripts/
  gen-theme.mjs          M3 配色生成（输出 theme.generated.json）
  make-secrets.mjs       生成管理员密码哈希、SESSION_SECRET、STORAGE_SECRET 和 .dev.vars
  *-selftest.mjs         兼容自测入口（逐步由 tests/ 取代）

tests/
  helpers/               bundle / miniflare / s3 / drive / wrangler-config
  unit/                  纯函数单测（Vitest，含 private-catalog / wrangler-config）
  integration/           R2/S3 契约与 drive 集成（含 multipart-lifecycle）
  web/                   前端组件测试（jsdom + Testing Library）

wrangler.jsonc           Worker/Assets/R2/KV/DO/Rate Limit/Cron/路由配置
```

---

## 4. 请求路由与服务端逻辑

### 4.1 API 命名与私有空间门禁

HTTP 端点统一由 `shared/api.ts` 的 `apiRoutes` 构建：

- 统一前缀 `/api/v1`；资源使用复数或领域名词，操作子资源使用 kebab-case。
- 集合读取使用 GET，创建使用 POST，完整更新使用 PUT，删除使用 DELETE；查询参数用于筛选与路径定位。
- 账号、会话、通行密钥等自助能力位于 `/api/v1/account`、`/api/v1/session(s)`、`/api/v1/auth`；`/admin` 只保留管理资源。
- 不保留旧端点别名。响应字段沿用 `entries`、`cursor`、`shares`、`jobs`，避免与数据结构迁移耦合。

`worker/index.ts` 根据 `/api/v1/private/` 前缀判断空间，不再重写 `pathname`；`?account=` 只用于解析私有目标 owner，不参与空间识别：

```ts
const space: Space = url.pathname.startsWith('/api/v1/private/') ? 'private' : 'public';
const pathname = url.pathname;
```

私有空间先过一道门禁：

- `privateReadPaths`：`entries`、`search`、`statistics`、`readme`、`trash` —— 需要 `private:read`。
- 私有文件读取 `/api/v1/private/files/*`：解析 `?account=` 目标账号、要求 `private:read`，按目录索引定位对象键后流式返回。
- `directories`、`moves`、`entries` 的 DELETE、回收站写操作和全部 `uploads` 路由（含会话查询）由具体处理器要求 `private:manage` 或 `private:upload`。
- 其余私有路径：需要 `private:read`，然后只允许已知读路由，否则 404。

### 4.2 路由表

| 路径 | 方法 | 鉴权 | 限流 | 主要逻辑 |
|---|---|---|---|---|
| `/api/v1/config` | GET | 无 | 无 | 站点名、密码最小长度、上传上限、分片大小；不返回 `adminUsername` |
| `/api/v1/{space}/entries` | GET | 公开 / `private:read` | list 60/min/IP | 列目录或私有索引分页；`browse=1` 走服务端排序/筛选 |
| `/api/v1/{space}/entries` | DELETE | `{space}:manage` + 同源 | 无 | 按查询参数 `path` 删除文件或空目录；目录需 `type=folder` |
| `/api/v1/private/trash` | GET | `private:read` | list 60/min/IP | 分页列出可恢复文件和回收站占用 |
| `/api/v1/private/trash` | DELETE | `private:manage` + 同源 | 无 | 将当前账号的回收站整体标记清理，返回待清理数 |
| `/api/v1/private/trash/:id/restore` | POST | `private:manage` + 同源 | 无 | 恢复至原路径或同一挂载内的指定路径，拒绝覆盖 |
| `/api/v1/{space}/search` | GET | 公开 / `private:read` | search 20/min/IP | 公开区递归扫描或私有索引递归文件名搜索，签名游标续扫 |
| `/api/v1/{space}/statistics` | GET | 公开 / `private:read` | size 60/min/IP | 公开递归统计（Cache API 10 分钟；匿名 5 页、登录 20 页）或私有 SQL 统计 |
| `/api/v1/{space}/readme` | GET | 公开 / `private:read` | list 60/min/IP | 读取当前目录 `README.md`（≤64 KB，私有按对象版本校验） |
| `/api/v1/public/files/*` | GET/HEAD | 公开 | download 20/min 或 range 120/min | 公开文件流、Range、ETag、CSP |
| `/api/v1/private/files/*` | GET/HEAD | `private:read` | download/range | 按目录索引定位对象键并流式读取 |
| `/api/v1/sessions` | POST | 同源 | 5/min/IP + 10/min/用户名 | 用户名 + PBKDF2 密码，创建会话 |
| `/api/v1/accounts` | POST | 同源 | 5/min/IP | 用邀请码创建账号并登录 |
| `/api/v1/sessions/current` | DELETE | 登录 + 同源 | 无 | 删除当前服务端会话并清 Cookie |
| `/api/v1/session` | GET | 可选 | 60/min/IP | 登录态、权限、配额、通行密钥；未登录只返回 `authenticated:false` |
| `/api/v1/account/password` | PUT | 登录 + 同源 | 5/min/IP + 10/min/账号 | 修改自己的密码，吊销其他会话 |
| `/api/v1/account` | PUT | 登录 + 同源 | 无 | 修改显示名 |
| `/api/v1/account/sessions` | DELETE | 登录 + 同源 | 无 | 退出其他会话 |
| `/api/v1/account/passkeys/challenges` | POST | `passkeys:manage` + 同源 | 5/min/IP | 生成注册 challenge，写 Cookie 并在 DO 记录一次性 challenge |
| `/api/v1/account/passkeys/registrations` | POST | `passkeys:manage` + 同源 | 无 | 校验 attestation、消费 challenge、保存公钥、清 Cookie |
| `/api/v1/auth/passkeys/challenges` | POST | 同源 | 5/min/IP | 生成认证 challenge 并在 DO 记录 |
| `/api/v1/auth/passkeys/verifications` | POST | 同源 | 5/min/IP | 校验断言、消费 challenge、创建会话、清 challenge Cookie |
| `/api/v1/account/passkeys/:id` | DELETE | `passkeys:manage` + 同源 | 无 | 删除当前账号的通行密钥 |
| `/api/v1/private/entries` | GET | `private:read` | list 60/min/IP | 私有目录索引分页；`browse=1` 时服务端排序/筛选，空间根游标绑定挂载集合摘要 |
| `/api/v1/private/search` | GET | `private:read` | search 20/min/IP | 账号目录索引内递归搜索；空间根包含可访问挂载 |
| `/api/v1/private/statistics` | GET | `private:read` | size 60/min/IP | 空间根 bytes/files 与配额同源，计入停用索引和回收站。folders 按启用挂载累加，每挂载最多 20,000 行 |
| `/api/v1/private/readme` | GET | `private:read` | list 60/min/IP | 私有 README（按对象版本校验） |
| `/api/v1/private/directories` | POST | `private:manage` + 同源 | 无 | 创建显式目录（自动补隐式父目录） |
| `/api/v1/private/moves` | POST | `private:manage` + 同源 | 每次最多 100 个文件，或一个最多含 2,000 项的子树 | 同挂载移动或重命名。目标已存在时拒绝覆盖，保留分享与目录收藏 |
| `/api/v1/{space}/uploads` | POST | `{space}:upload` + 同源 | upload 60/min/IP | 恢复匹配的上传会话，或检查覆盖并创建 multipart |
| `/api/v1/{space}/uploads/{token}` | GET/DELETE | `{space}:upload`；DELETE 同源 | 无 | 查询已确认分片及完成状态 / 中止 multipart |
| `/api/v1/{space}/uploads/{token}/parts/{partNumber}` | PUT | upload token + `{space}:upload` + 同源 | 无（token/claim 保护） | 上传 25 MiB 分片 |
| `/api/v1/{space}/uploads/{token}/completion` | POST | upload token + `{space}:upload` + 同源 | 无 | 完成 multipart，写入对应空间索引/元数据 |
| `/api/v1/shares` | GET/POST | `shares:manage` + 写操作同源 | 列表 60/min/账号 | 列出或创建文件与目录分享，文件版本检查缓存 60 秒 |
| `/api/v1/shares/:id` | GET/DELETE | owner/admin；DELETE 同源 | GET list 60/min/IP | 分享元数据 + 打开次数 / 撤销 |
| `/api/v1/shares/:id/unlock` | POST | 同源 | 20/min/IP + 5/min/IP/链接 | 校验分享密码，签发路径受限 Cookie |
| `/api/v1/shares/:id/entries` | GET | 可选分享密码 Cookie | list 60/min/IP | 用 `path` 指定相对目录，分页浏览当前子树 |
| `/api/v1/shares/:id/content` | GET/HEAD | 可选分享密码 Cookie | download/range | 读取单文件分享绑定的版本，或按相对 `path` 读取目录里的当前文件 |
| `/api/v1/publish-jobs` | GET/POST | `publish:manage` + 写操作同源 | 无 | 发布任务列表 / 入队 |
| `/api/v1/publish-jobs/:id/retries` | POST | `publish:manage` + 同源 | 无 | 仅允许 `COPY_FAILED` 重试 |
| `/api/v1/folder-shortcuts` | GET | `shortcuts:manage` | 无 | 收藏与最近目录列表 |
| `/api/v1/folder-shortcuts/favorites` | PUT/DELETE | `shortcuts:manage` + 同源 | 无 | 收藏 / 取消收藏目录 |
| `/api/v1/folder-shortcuts/visits` | POST | `shortcuts:manage` + 同源 | 无 | 记录最近目录 |
| `/api/v1/folder-shortcuts/visits` | DELETE | `shortcuts:manage` + 同源 | 无 | 清除最近目录 |
| `/api/v1/admin/accounts` | GET | `accounts:manage` | 无 | 账号列表、用量、容量限额；不混合邀请集合 |
| `/api/v1/admin/accounts/:id` | GET | `accounts:manage` | 无 | 单个账号、用量和容量限额 |
| `/api/v1/admin/accounts/:id/status` | PUT | `accounts:manage` + 同源 | 无 | 禁用/启用账号；禁用会吊销会话 |
| `/api/v1/admin/accounts/:id/role` | PUT | `accounts:manage` + 同源 | 无 | 调整角色（含最后管理员保护） |
| `/api/v1/admin/accounts/:id/password-resets` | POST | `accounts:manage` + 同源 | 无 | 生成一次性临时密码并吊销会话 |
| `/api/v1/admin/accounts/:id/quota` | PUT | `accounts:manage` + 同源 | 无 | 保存 `{ quotaBytes }`，`null` 为不限额 |
| `/api/v1/admin/accounts/:id/passkeys` | DELETE | `accounts:manage` + 同源 | 无 | 清除该账号全部通行密钥 |
| `/api/v1/admin/invites` | GET/POST | `accounts:manage` + 写操作同源 | 无 | 邀请列表 / 创建邀请（固定 7 天） |
| `/api/v1/admin/invites/:id` | DELETE | `accounts:manage` + 同源 | 无 | 撤销邀请 |
| `/api/v1/admin/storage` | GET | `storage:manage` | 无 | 后端与挂载快照（含 `mountCount`，不含密钥） |
| `/api/v1/admin/storage/download-settings` | GET/PUT | `storage:manage`，PUT 要求同源 | 无 | 读取或保存私有区与分享直连开关、文件大小阈值和链接有效期 |
| `/api/v1/admin/storage/backends` | POST | `storage:manage` + 同源 | 无 | 同事务写入后端配置、加密凭证和可选挂载 |
| `/api/v1/admin/storage/backends/:id` | PUT/DELETE | `storage:manage` + 同源 | 无 | 有挂载时锁定连接配置。删除要求挂载全部卸载、未完成上传和回收站文件均已处理，并级联清理私有索引与分享 |
| `/api/v1/admin/storage/backends/:id/tests` | POST | `storage:manage` + 同源 | 无 | 列一次桶根验证连通性 |
| `/api/v1/admin/storage/mounts` | POST | `storage:manage` + 同源 | 无 | 创建挂载并校验空间/根前缀 |
| `/api/v1/admin/storage/mounts/:id` | PUT/DELETE | `storage:manage` + 同源 | 无 | 改名、只读设置、切换根前缀及卸载，均与私有写队列串行 |
| `/api/v1/admin/storage/mounts/:id/restorations` | POST | `storage:manage` + 同源 | 无 | 恢复已卸载挂载 |
| `/api/v1/admin/storage/mounts/:id/imports` | POST | `storage:manage` + 同源 | 无 | 为启用的私有 R2 挂载按页导入已有对象（`accountId` + 可选 `cursor`） |

> `{space}` 取 `public` 或 `private`。上传 token 放在路径中，不再作为查询参数；删除目录项时文件路径与 `type` 放在查询参数中。

### 4.3 公共约定

- 所有 JSON 错误：`{ error: CODE, message?: string }`；`json()` 默认 `no-store`。
- 所有写操作（登录、上传、目录、分享、发布、收藏、账号管理）都校验 `Origin ∈ ALLOWED_ORIGINS`。
- 路径统一经过 `normalizeRel()`：去掉前导 `/`、折叠空段、拒绝 `.`/`..`、反斜杠、控制字符、超长段。
- 对象名再经过 `assertObjectName()`：禁止空名、`.`、`..`、斜杠、反斜杠、控制字符，长度 ≤255。
- 公开/私有 key 均由 `keyFor(prefix, rel)` 生成，并限制 UTF-8 字节数 ≤1024。
- 私有读接口通过 `resolvePrivateOwner()` 解析目标账号：默认当前账号，管理员可传 `?account=<id>`，成员传其他账号返回 403。
- 上传 token 同时绑定操作者与目标 owner；分片、完成、中止都校验两者。
- Durable Object RPC 会把抛出的 `HttpError` 变成普通 `Error`（原型丢失）；`errorResponse()` 还会识别同时带 `status`（4xx/5xx）、`code` 和 `extraHeaders` 的序列化形状，避免后端 503 被吞成 500。

---

## 5. 数据模型

### 5.1 对象布局

| 空间 | 存储 | 键 | 说明 |
|---|---|---|---|
| 公开 | 挂载所指后端 | `<rootPrefix><相对路径>` | 目录用零字节 `.../` 标记；也可只有隐式前缀 |
| 私有 | 挂载所指后端 | `<rootPrefix><URL 编码账号>/<相对路径>` | 账号前缀由目标 owner 决定 |
| 私有版本避让 | 同上 | `<rootPrefix><账号>/.versions/<uuid>` | 目标键仍被“移动后的文件”引用时使用 |
| 旧数据 | 私有桶 | `files/...` | 保留但不再读取 |

私有对象带自定义元数据 `midoriUploadId=<writeId>`，用于崩溃恢复、重复完成识别和 S3 修订。发布写入还带 `midoriPublishId=<job.id>`。

### 5.2 KV

| Key | 内容 |
|---|---|
| `passkeys:index:<accountId>` | 旧版该账号的凭据 ID 数组，仅用于迁移 |
| `passkey:<id>` | 旧版 `{ id, jwk, alg, signCount, createdAt, label, accountId }`，仅用于迁移 |

旧的全局 `passkeys:index` 和所有 `passkey:*` 记录在首次访问时复制到 `DRIVE_STATE`；SQLite 迁移标记写入前可重复执行，KV 原件保留。

### 5.3 Durable Object：`DRIVE_STATE`（单例 `owner`）

SQLite 表：

```text
accounts(id PK, username UNIQUE, role CHECK IN ('administrator','member'),
         password_hash, display_name, status, last_login_at,
         must_change_password, created_at, quota_bytes)
sessions(id PK, expires, accountId)
invites(id PK, code_hash UNIQUE, created_by, created_at, expires_at,
        used_at, used_by, revoked_at)
shares(seq PK AUTOINCREMENT, id UNIQUE, path, objectKey, directoryId, mountId, version,
       createdAt, createdBy, expiresAt, revoked, passwordProof, views, ownerId)
folder_shortcuts(accountId, space, path, starredAt, visitedAt,
                 PRIMARY KEY(accountId, space, path))
passkey_challenges(challenge PK, typ, origin, expires)
webauthn_credentials(id PK, accountId, publicKey, signCount, credential)
webauthn_migration(id PK CHECK (id = 1), completedAt)
backends(id PK, kind, name, config, createdAt)
mounts(id PK, space, name, backendId, rootPrefix, prefixRevision, writable,
       enabled, sortOrder, createdAt,
       UNIQUE(space, name), UNIQUE(backendId, rootPrefix))
mount_rename_pending(seq PK AUTOINCREMENT, mountId, oldName, newName,
                     attempts, createdAt)
backend_secrets(backendId PK, ciphertext, keyVersion, updatedAt)
upload_sessions(id PK, backendId, path, size, target, resumeKey, expiresAt,
                retryAt, status, abort_attempts)
upload_parts(sessionId, partNumber, etag, PRIMARY KEY(sessionId, partNumber))
upload_claims(sessionId, partNumber, claimId, expiresAt,
              PRIMARY KEY(sessionId, partNumber))

private_entries(ownerId, path, type, parent, name, explicit, objectKey,
                version, size, modified, contentType, mountId, directoryId,
                PRIMARY KEY(ownerId, path, type))
private_directory_moves(revision PK AUTOINCREMENT, mountId, ownerId, path,
                        UNIQUE(mountId, ownerId, path))
private_trash(seq PK AUTOINCREMENT, id UNIQUE, ownerId, mountId, rootPrefix, path,
              objectKey, version, size, deletedAt, expiresAt, purgeAt, UNIQUE(mountId, objectKey))
private_pending(id=1, ownerId, path, objectKey, writeId, previousKey, mountId)
private_inactive_entries(mountId, rootPrefix, ownerId, path, type, parent, name,
                         explicit, objectKey, version, size, modified, contentType, directoryId,
                         PRIMARY KEY(mountId, rootPrefix, ownerId, path, type))
private_cleanup(mountId, objectKey, retryAt, rootPrefix,
                PRIMARY KEY(mountId, objectKey))
```

要点：

- `private_entries` 是**私有区唯一事实来源**，不靠 R2/S3 list 推导目录；每行按 `ownerId` 隔离。
- 每个账号在每个挂载下有一条隐式根行（`path` 等于挂载名、`parent=''`、`explicit=0`）；挂载改名时同步这一行的 `path/parent/name`。
- 写入路径时同时检查 file/folder 冲突与父级文件冲突，避免同一逻辑路径出现文件与文件夹。
- `explicit=1` 表示用户显式创建的空目录；`explicit=0` 是上传/建目录时自动补的父目录，空时会被 `pruneParents` 清理。
- 文件行保存后端修订；所有“按版本读取”的入口（私有文件、分享、发布）都会校验它。
- `private_pending` 单行，用于恢复对象已写入或删除、索引尚未提交的操作。受影响账号的读、后续写和定时清理会检查这一行；挂载被删除时清理。
- `private_inactive_entries` 在挂载切换根前缀时暂存被移出索引的条目（按 `mountId + rootPrefix`），切回时恢复；用量统计把它与 `private_entries` 合并计算。
- `private_cleanup` 暂存被覆盖后待删除的旧对象键，`retryAt` 控制下次重试；`rootPrefix` 记录入队时的前缀，切换根前缀时随索引暂存，恢复后继续清理；每日 Cron 按挂载分组删除。
- `upload_sessions.abort_attempts` 记录连续 abort 失败次数；达到 8 次或超过过期/取消后 24 小时先标记 `status = 'handoff_pending'`，只有 `PUBLISH_QUEUE.multipart_aborts` 确认入队后才删除会话，失败可跨重启重试。
- `webauthn_credentials.id` 是全局主键，注册用 `INSERT ... ON CONFLICT DO NOTHING` 原子占用客户端选择的凭据 ID；`webauthn_migration` 标记旧 KV 凭据已完成可重入迁移。
- `passkey_challenges` 记录待消费的 WebAuthn challenge；验证时原子删除，保证一次性。
- 密码变更或管理员重置密码时直接删除该账号的 `sessions` 行；不存在全局凭据版本。
- `mount_rename_pending` 与挂载改名在同一事务提交；`PublishQueue.alarm()` 按 `seq` 顺序消费后删除，失败 60 秒后重试并累加 `attempts`。

### 5.4 Durable Object：`PUBLISH_QUEUE`（单例 `public`）

```text
jobs(seq PK AUTOINCREMENT, id UNIQUE, ownerId, source, sourceMountId, sourcePrefixRevision,
     sourceKey, sourceVersion, destination, destinationMountId, destinationPrefixRevision,
     destinationKey, destinationVersion, size, copied, partSize, uploadId,
     status, error, createdAt, createdBy)
parts(jobId, partNumber, etag, PRIMARY KEY(jobId, partNumber))
multipart_aborts(id PK AUTOINCREMENT, backendId, mountId, jobId, objectKey,
                 uploadId, attempts, retryAt, createdAt,
                 UNIQUE(objectKey, uploadId))
queue_meta(key PK, value)
```

- `status`：`queued` / `copying` / `completed` / `failed`。
- 任务 `error`：`SOURCE_CHANGED` / `SOURCE_UNAVAILABLE` / `DESTINATION_CHANGED` / `DESTINATION_NOT_FOUND` / `DESTINATION_READ_ONLY` / `COPY_FAILED`。入队阶段还会返回 `ALREADY_EXISTS`、`DESTINATION_IS_FOLDER` 等 409 错误，不会成为任务状态。
- `destinationVersion` 是入队时观察到的公开目标版本；最终提交前必须仍等于它，否则拒绝覆盖。
- `alarm()` 每次先消费挂载改名意图，再处理最多一个任务的一个分片，然后 drain 待 abort 的 multipart；有任务时 500 ms 后再唤醒，改名失败 60 秒后重试，无任务时按最早的 abort `retryAt` 设置 alarm 或删除 alarm。
- `multipart_aborts` 是持久化的「待中止上传」工作列表；alarm 每批处理 12 个到期行，失败按 1m → 5m → 30m → 2h → 6h 退避，8 次后丢弃并记录日志。成功、后端已删除或凭证不可用时立即删除行。
- `retry()`、失败任务和 `cleanup()` 都会先把旧 `uploadId` 入队，避免丢掉待中止的分片；成功 abort 后同时清空对应任务的 `uploadId`。
- `cleanup()` 删除 30 天前的已完成/失败任务（每批 500）；删除前把仍带 `uploadId` 的任务移入 `multipart_aborts`。

### 5.5 Durable Object：`RateLimiter`

- 16 个分片，按 key 的 FNV-1a 哈希选择。
- 每个分片在内存里维护 `Map<key, number[]>` 滑动窗口。
- 空闲被驱逐后窗口重置，文档将其视为可接受；平台 Rate Limiting binding 作为 DO 调用失败时的兜底。

### 5.6 Cookie / Token

| 名称 | 用途 | 属性 |
|---|---|---|
| `md_session` | 登录会话 | `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=7d` |
| `md_chal` | WebAuthn challenge | 同上，`Max-Age=300` |
| `md_share_<id>` | 分享密码通过凭证 | `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/shares/<id>` |
| URL `token` | 上传会话 | 应用会话 UUID，绑定账号、目标 owner、空间和上传目标，6 小时 |

登录会话 token 绑定服务端 `sessions.id` 和账号 ID，可由服务端吊销。分享 Cookie 绑定分享 ID 与过期时间。上传会话的存储端 ID 和对象键由 Durable Object 保存，升级前签发的上传 token 仍可使用到期。

### 5.7 关键不变量

1. **前缀隔离**：公开对象键必须以公开挂载的 `rootPrefix` 开头；私有对象键必须以私有挂载的 `rootPrefix + URL 编码账号/` 开头。
2. **路径即身份**：私有区以 `private_entries.path` 为唯一逻辑路径；移动只改索引，不改对象键。
3. **绑定目标**：单文件分享和发布绑定创建时的 `objectKey + version`。目录分享绑定 `ownerId + mountId + directoryId`，每次浏览或下载都检查当前子树。
4. **移动保留分享**：移动事务内更新单文件分享的路径。目录移动保留 `directoryId`，分享随目录索引解析至新路径。
5. **覆盖避让**：如果目标键仍被另一个路径引用，则新上传写到 `.versions/<uuid>`，避免覆盖别人的对象。
6. **写入串行化**：私有写操作经 `PrivateCatalog.write()` 串行；公开分片完成与文件删除经 `PublishQueue.serializePublicWrite()` 串行。
7. **先持久化意图再改后端**：私有覆盖/删除先写 `private_pending` 并 `sync()`，再动对象存储；崩溃后 `recover()` 根据对象是否存在补完或回滚。
8. **挂载状态必须强制**：所有数据面入口校验 `enabled`；写入/删除/发布额外校验 `writable`。卸载后分享文件、私有删除和在途完成都不能绕过。
9. **挂载管理与私有写互斥**：改名、卸载、删除后端经 `PrivateCatalog.runExclusive()` 与上传/删除/移动串行，避免在途 `private_pending` 使用旧路径。
10. **挂载改名必须是二进制前缀匹配**：不能用 `LIKE`（大小写不敏感且 `_`/`%` 是通配符），并要处理根行的 `path/parent/name`。
11. **改名意图持久化**：`DriveState` 提交改名时同时写 `mount_rename_pending`；`PublishQueue` 必须消费后才删除意图，跨 DO 调用丢失不会永久遗留旧路径。
12. **凭证 ID 原子唯一**：WebAuthn 凭据 ID 由客户端提供，`DRIVE_STATE.webauthn_credentials.id` 全局主键配合冲突插入保证不会被其他账号覆盖。
13. **用量口径一致**：配额检查、账号页和私有空间根统计共用 `accountUsage()`，计入活跃索引、切换前缀时暂存的文件以及尚未永久清理的回收站文件。
14. **根游标绑定挂载集合**：私有空间根的浏览游标绑定全部私有挂载的 `id/name/enabled/prefixRevision` 摘要；挂载增删、启停或改前缀后旧游标返回 `400 BAD_CURSOR`，不得静默续页。

---

## 6. 核心业务流程

### 6.1 匿名浏览 / 预览 / 下载

```text
浏览器 → /api/v1/public/entries?path=... → 公开挂载 list(prefix, delimiter='/', limit=500)
       → 文件夹前缀 + 文件对象 → JSON（cursor 分页）
浏览器 → /api/v1/public/statistics?path=... → list 递归（登录 20 页 ×1000；匿名 5 页）
       → Cache API（10 分钟）→ { bytes, files, folders, complete }
浏览器 → /api/v1/public/readme?path=... → 读取 <path>/README.md（≤64 KB）
浏览器 → /api/v1/public/files/<path> → backend.head + get
       → Range → 206；否则 200；ETag/If-None-Match → 304
       → Content-Disposition attachment（除非 ?inline=1 且类型安全）
```

- 文件响应带 `nosniff`、`X-Frame-Options: SAMEORIGIN`、`CSP`；SVG 额外 `sandbox`。
- 公开文件 `Cache-Control: public, max-age=300`；私有/分享文件 `private, no-store`。
- 安全内联类型白名单：图片、PDF、JSON、纯文本、Markdown、CSV、VTT，以及 `audio/*`、`video/*`。
- 公开统计缓存键包含挂载列表、路径和 `audience`（匿名/登录）；匿名与登录不共享缓存，因为匿名扫描预算更小。
- `fresh=1` 只在有登录会话时绕过缓存；匿名请求始终使用缓存，避免内网遍历制造递归 LIST 成本。

### 6.2 登录与会话

**密码登录**

```text
POST /api/v1/sessions
  → 同源校验 + 按 IP / 按用户名限流
  → 按用户名查 accounts
  → PBKDF2-SHA256 与该账号 password_hash 比对，并检查 status = 'active'
  → 旧迭代次数的哈希在成功验证后计算新哈希，由 createSession 写回
  → DRIVE_STATE.addSession(randomUUID, exp, accountId)
  → 更新 last_login_at，签发 HMAC session-v3 Cookie
```

- 新哈希使用 100,000 次迭代（Workers Web Crypto 上限）；`parseHash` 从存储字符串读取迭代次数，旧哈希继续可用。管理员账号的哈希迭代数不是当前值时，可使用受支持的 `ADMIN_PASSWORD_HASH` 在登录成功后迁移并升级；其他账号不使用引导凭据。
- 升级只在登录成功且后续检查通过时落库；不保存明文，也不因失败登录改写凭据。
- 临时密码登录后，`must_change_password = 1`；`requireSession()` 在服务端强制门禁（`requirePermission()` 也经过它），只放行 `/api/v1/account/password`、`/api/v1/session`、`/api/v1/sessions/current`、`/api/v1/account`、`/api/v1/account/sessions`，其他接口返回 `403 PASSWORD_CHANGE_REQUIRED`。前端跳转 `/account?force=1` 只是提示，不是唯一防线。

**通行密钥**

```text
options → 先输入用户名，查询该账号的凭据
        → 生成 32 字节 challenge，签名后写入 md_chal Cookie（5 分钟，绑定 accountId）
        → 把 challenge 写入 DRIVE_STATE.passkey_challenges
verify  → 校验 clientDataJSON（type/challenge/origin）
        → 校验 rpIdHash、UP flag、签名、signCount
        → 校验凭据 accountId 与 challenge accountId 一致
        → 原子消费 challenge（重复使用返回 401 CHALLENGE_REUSED）
        → 创建同样的会话 Cookie，并清除 md_chal
```

- 注册要求 `body.id` 必填且与 attestation 中的 credential ID 一致，不一致返回 `400 BAD_CREDENTIAL_ID`。
- `saveCredential()` 通过 `DRIVE_STATE.savePasskey()` 执行主键冲突插入；已存在时返回 `409 CREDENTIAL_ID_TAKEN`，不会发生 KV 读后写的并发覆盖。
- 凭据权威记录和按账号查询位于 SQLite；首次访问时从所有旧 KV 凭据及索引可重入迁移，缺少 `accountId` 的旧全局凭据归入 `owner`。

**会话读取**

- `getSession()` 校验 HMAC、过期时间、`typ`，再查 `sessions JOIN accounts`（匹配会话 ID、`accountId`、过期时间与 `status = 'active'`）。
- `requireSession()` 在会话基础上检查 `mustChangePassword`；`requirePermission()` 再检查角色权限。
- 会话 Cookie 有效但账号被禁用时返回 `403 ACCOUNT_DISABLED`（区别于 `401 UNAUTHORIZED`）；密码/通行密钥登录在凭据校验通过后对禁用账号同样返回 `ACCOUNT_DISABLED`。`GET /api/v1/session` 在该场景返回 `{ authenticated: false, accountDisabled: true }`。
- 前端 `SessionProvider` 在加载、窗口聚焦、跨标签页登出事件时刷新；过期时间到点自动清空本地状态。
- `api.ts` 收到 `403 PASSWORD_CHANGE_REQUIRED` 时派发 `md-password-change-required`，`Layout` 立即跳到 `/account?force=1`。
- `api.ts` 收到 `403 ACCOUNT_DISABLED` 时派发 `md-account-disabled`，`SessionProvider` 按登出流程清理并置封禁标记，登录页展示禁用提示。

权限矩阵：

| 权限 | administrator | member |
|---|---:|---:|
| `private:read` / `private:upload` / `private:manage` | 是（可指定 `account` 访问他人） | 是（仅自己） |
| `shares:manage` | 是（全部） | 是（仅自己创建） |
| `passkeys:manage` | 是（仅自己） | 是（仅自己） |
| `shortcuts:manage` | 是 | 是 |
| `public:upload` / `public:manage` / `publish:manage` | 是 | 否 |
| `storage:manage` / `accounts:manage` | 是 | 否 |

成员访问 `/admin` 会被重定向到 `/account`；未登录访问受保护路由会跳转 `/login?next=...`。

### 6.3 上传

```text
1. init
   前端 → POST /api/v1/{space}/uploads { path, name, size, lastModified, contentType, overwrite }
   服务端：
     - 按操作者、目标 owner、挂载及其前缀修订、路径、大小和修改时间查找现有会话
     - 校验大小 (0, 244 GiB]、对象名、父路径
     - 公开：key = mount.rootPrefix + path/name
       私有：key = mount.rootPrefix + accountSegment(owner) + path/name
     - 公开：list/head 检查文件、文件夹、父级文件冲突
       私有：查 private_entries 当前文件/文件夹/父级文件 + objectOwner(key)
     - 若目标键属于“其他逻辑路径”，改用 .versions/<uuid>
     - 在存储端初始化 multipart，写入 midoriUploadId=<writeId> 元数据
     - 持久化上传会话，返回应用会话 ID 和已确认分片

2. part
   前端 → PUT /api/v1/{space}/uploads/{token}/parts/{partNumber}
   服务端：校验会话、账号、分片号和预期分片长度
        → 获取分片有期限的独占权 → 流式上传 → 持久化存储端确认的 ETag

3. complete
   前端 → POST /api/v1/{space}/uploads/{token}/completion
   服务端：排除在途分片和取消操作，读取并校验服务端确认的完整分片列表
   公开：PublishQueue.completeUpload(key, uploadId, parts, expectedVersion, writeId)
        → 串行化 + 重新检查目标版本
        → 版本已变但元数据 writeId 匹配时视为“上次成功、响应丢失” → 幂等成功
        → 否则 complete multipart
   私有：DRIVE_STATE.completePrivateUpload(...)
        → private_pending → complete → finishUpload → cleanup
        → 配额不足时先 abort multipart，再返回 QUOTA_EXCEEDED

4. abort
   前端取消 → DELETE /api/v1/{space}/uploads/{token}
   如仍有分片或完成操作在途，标记为待清理
   Cron 分批终止过期或待清理的 multipart；连续失败达到上限后把 multipart 交给 PUBLISH_QUEUE 的 multipart_aborts 继续重试
```

私有完成的事务细节：

- `complete()` 先检查 `private_entries` 当前版本是否仍等于 init 时的 `expectedVersion`。
- 若版本已变但对象键相同，说明可能是“上次完成成功但响应丢失”，再检查对象元数据 `midoriUploadId` 是否匹配，匹配则视为成功（幂等）。
- 写 `private_pending` → `sync()` → 完成 multipart → `finishUpload()` 更新索引、记录旧键到 cleanup。
- Durable Object 启动时从 SQLite 读取待恢复记录。受影响账号的目录读、后续目录写入和定时清理共用同一个写入队列执行 `recover()`，根据对象是否存在、`writeId` 是否匹配决定是否补提交索引。登录、公开浏览及其他账号的目录读取可以继续处理。
- 清理旧对象时分批按挂载删除。失败项的下次可重试时间写入 `private_cleanup.retryAt`，同一批次中的其他挂载继续清理。

前端断点续传：

- 分片 25 MiB，最多 10,000 片；每文件 2 个并发分片，全局 2 个文件并发。
- 前端缓存会话 ID，用于查询进度、重试和取消。公开上传使用 `localStorage`，私有上传使用 `sessionStorage`。
- 刷新或关闭页面后，在原目录重新选择同一个文件即可继续。浏览器需重新取得本地文件访问权限，服务端返回已确认分片。
- 同一文件在 `queued` / `uploading` 时再次入队会被跳过；服务端分片 claim 冲突返回 `409 UPLOAD_BUSY`，前端按 `ApiError` 显示中文提示。
- 会话失效（`BAD_UPLOAD_TOKEN`、`DESTINATION_CHANGED`、`MOUNT_NOT_FOUND`、`SOURCE_CHANGED`）时先调用 abort，再清理本地 token；`SOURCE_CHANGED` 会重新 init。
- Cron 使用会话创建时的后端和对象键清理 multipart，即使挂载后来被卸载或切换了前缀。
- 上传清理每批 200 条、8 个并发，20 秒预算内循环直到队列取空；失败按 1m → 6h 退避，最多 8 次或超过「过期/取消后 24 小时」后删除会话，并把 multipart 交给 `PUBLISH_QUEUE` 继续 abort。

### 6.4 私有目录管理

| 操作 | 服务端行为 |
|---|---|
| 建目录 | `addParents` 补隐式父目录；插入 `type='folder', explicit=1` |
| 列目录 | `WHERE parent=? AND (name,type) > (?,?) ORDER BY name,type LIMIT 501` |
| 统计 | `path >= path/ AND path < path0` 范围扫描，最多 20,001 行 |
| 移动文件 | 在事务内检查源版本、目标父目录和同名冲突，更新 `path/parent/name` 与匹配的 `shares.path`，清理源侧空隐式父目录。请求使用 `{ folder, files }` |
| 移动目录 | 在同一挂载内重写整个子树的路径、有效分享、收藏和最近访问。目标不得存在，也不得位于源子树内。请求使用 `{ folder, directory: { path, name? } }` |
| 删除文件 | 同一事务中写入 `private_trash`、撤销该对象版本的分享并移除活跃索引，保留对象 |
| 删除目录 | 仅当没有直接子项；删索引并清理空隐式父目录 |
| 恢复文件 | 在同一账号、挂载和根前缀内校验对象修订和目标冲突，事务内重建活跃索引并移除回收站记录 |

- **用量统计**：空间根 `/api/v1/private/statistics` 的 bytes/files 复用 `accountUsage()`（与配额、账号页同源，含 `private_inactive_entries`）；folders 仍按各启用挂载的索引累加，因此卸载或切前缀后进度条不会突然变空。
- **游标绑定**：私有浏览游标在目录内绑定单个挂载的 `id + prefixRevision`；在空间根绑定全部私有挂载的 `id/name/enabled/prefixRevision` 摘要。挂载集合变化时返回 `400 BAD_CURSOR`，避免续页重复或漏项。

移动的语义：

- **对象键不变**，只改索引路径。
- 同一版本移动后，分享记录仍指向该文件（`shares.path` 同步更新）。
- 移动目录同一事务记录源及目标的挂载内路径修订。私有上传会话绑定其目标祖先路径的最新修订，注册和完成时重新校验。移动发生前开始的相关上传会被拒绝，其他路径和账号的会话可以继续。
- 如果之后向“已释放的旧路径”上传，且旧键仍被移动后的文件引用，则新文件改用 `.versions/<uuid>`，不会覆盖旧对象。
- `PublishQueue` 的在途任务不会被移动同步；复制前会重新校验 `sourceKey + version`，移动后通常得到 `SOURCE_CHANGED`。

回收站保留原始挂载内路径，用当前挂载名计算默认恢复路径。回收期间，原对象键由 `private_trash` 占用。同名上传避让到 `.versions/<uuid>`，上传完成和 R2 导入也会检查占用。手动清空和到期清理先持久化 `purgeAt`，文件随即停止恢复。回收站记录保留到后端确认删除或原对象已不存在。回收站引用的前缀不能分配给其他挂载，且后端需等回收站清理后再删除。旧版硬删除留下的 `private_pending(writeId=null)` 仍按原逻辑补完。

### 6.5 分享

```text
创建：POST /api/v1/shares { path, version, days, password? }
  → 校验私有索引版本 + 后端 head 版本
  → 生成 UUID；密码 proof = HMAC(SESSION_SECRET, ['share-password', id, password])
  → 写入 shares（objectKey/version/createdBy/expiresAt/passwordProof）

打开：GET /api/v1/shares/:id
  → getShare() 用 JOIN 同时校验 path/objectKey/version 仍然一致
  → 检查 revoked/expiresAt
  → 有密码则校验 md_share_<id> Cookie
  → 返回元数据；views + 1（同 IP + 同分享 10 分钟内只计一次）

文件：GET /api/v1/shares/:id/content
  → 同样的活动性检查
  → serveObject(backend, objectKey, path, 'private', share.version)

解锁：POST /api/v1/shares/:id/unlock
  → 限流 20/min/IP + 5/min/IP/链接
  → timingSafeEqual 比对 HMAC proof
  → 签发路径受限 Cookie，过期时间取 min(分享到期, 1 小时)
```

- 分享列表每页最多 20 条。单文件用后端 HEAD 校验版本，结果按 `backendId + objectKey + version` 缓存 60 秒。目录从当前索引解析路径。
- 分享列表按账号限流 60/min。
- 打开次数通过 Cache API 标记去重；Cache API 不可用时退回无条件计数，不影响分享可用性。

失效规则：

- 撤销 / 到期 → 链接不可用。
- 覆盖文件（版本变化）→ 旧链接不可用。
- 移动文件（同一对象版本）→ 链接继续可用。
- 删除文件 → 同事务撤销旧分享并移除活跃索引，恢复文件后旧分享仍保持撤销。
- 挂载卸载 → 分享状态显示 `invalid`，文件不可访问；恢复挂载后按原版本重新可用。
- 目录分享用 `POST /api/v1/shares { kind: 'directory', path, days, password? }` 创建。`DriveState` 在写入分享时给目录分配稳定 `directoryId`，并保留成为空目录后的索引行。删除目录会移除 ID，重建的同名目录有自己的身份。
- 目录打开返回 `{ directory: { name } }`。浏览和下载都校验密码、撤销状态、有效期和挂载状态，再将相对路径拼入由目录 ID 定位的当前子树。匿名访客只能读取当前目录索引中的条目。子目录列表和下载均禁止共享缓存，分页游标绑定分享 ID 与相对路径。
- 私有区与分享直连分别配置，默认关闭。符合阈值的新上传文件使用一次性 `.versions/<writeId>` 对象键，并预先保存附件和 `no-store` 元数据。Worker 完成原有权限、挂载和版本校验后，才为满足条件的下载返回临时预签名重定向。分享直链的有效期受分享及密码解锁到期时间约束，撤销会停止签发新直链。
- 分享里的内容随目录变化。新增、移入和覆盖的文件会出现在分享里，移出或软删除的文件立即离开分享。挂载前缀变更时目录 ID 随索引暂存，恢复原前缀后链接可继续访问原目录。

### 6.6 发布（私有 → 公开）

```text
POST /api/v1/publish-jobs { source, version, folder, name, overwriteVersion? }
  → 校验私有源版本 + 后端源版本
  → 读取公开目标当前版本
  → 目标已存在但 overwriteVersion 不匹配 → 409 ALREADY_EXISTS + 当前版本
  → 目标不存在但带了 overwriteVersion → 409 DESTINATION_CHANGED
  → 目标只读 → 403 DESTINATION_READ_ONLY
  → 插入 jobs（queued），设置 alarm

alarm()
  → 消费挂载改名意图（mount_rename_pending）
  → 每次取最早的一个 queued/copying
  → 若尚未创建 multipart：再次校验目标版本、源版本、源键归属
       → createMultipartUpload（自定义 midoriPublishId=job.id）
  → 否则：从源后端 Range 读取一个分片 → 上传到目标
       → 事务：记录 parts + copied
  → copied == size 时：再次校验目标版本/源版本
       → complete multipart → completed
  → 失败：记录 error；COPY_FAILED 可手动重试
```

设计要点：

- `serializePublicWrite(mountId, key, fn)` 在同一 DO 实例内按挂载 + 对象键串行化“完成/删除”。
- 最终 `complete` 前重新检查 `destinationVersion`，避免覆盖期间被别的任务改写的目标。
- 通过 `midoriPublishId` 元数据识别“对象已提交但数据库未提交”的崩溃场景。
- 单任务串行复制；大文件会占用队列，但分片进度持久化，DO 重启后继续。
- 源/目标同后端、目标支持 `serverSideCopy` 且文件 ≤5 GiB 时走 `CopyObject`，否则按分片流式复制。
- 挂载改名后，`PublishQueue` 先按 `mount_rename_pending` 重写任务路径；若旧路径已经丢失，`sourceRelativePath()` 用 `sourceKey` 在私有索引中反查当前路径并回写任务。
- 失败时把 `uploadId` 写入 `multipart_aborts`，由 alarm 按 1m → 6h 退避重试；`retry()` 和 30 天清理也会先入队，不会因为清空 `uploadId` 而丢失待中止的分片。
- 源挂载被卸载/删除报 `SOURCE_UNAVAILABLE`；目标侧缺失报 `DESTINATION_NOT_FOUND`，两者在前端使用不同文案。

### 6.7 定时清理

每日 03:00 UTC 的 `scheduled()` 调用：

```text
DRIVE_STATE.cleanup(now)
  → 删除过期 sessions / passkey_challenges
  → 删除 30 天前已撤销或已过期的 shares
  → 删除既无 starredAt 也无 visitedAt 的 shortcuts
  → PrivateCatalog.maintain(now)
       → recover() 中断的私有写入
       → cleanup(now)：每批 100 个 private_cleanup（含切换前缀暂存的行），失败项 retryAt = now + 1h
       → 清理已到期和已手动清空的回收站文件，失败项 purgeAt = now + 1h
  → UploadSessions.cleanup(now)
       → 删除已完成且过期的会话（每批 512）
       → 每批 200 个过期/取消中的会话，8 并发，20 秒预算；失败按 1m → 6h 退避，最多 8 次或过期/取消后 24h
       → 放弃的会话把 multipart 交给 PUBLISH_QUEUE.queueMultipartAbort()

PUBLISH_QUEUE.cleanup(now)
  → 把仍带 uploadId 的旧任务移入 multipart_aborts
  → 删除 30 天前 completed/failed 任务及 parts（每批 500）
```

`PUBLISH_QUEUE.alarm()` 另外每批处理 12 个到期的 `multipart_aborts`；失败按 1m → 5m → 30m → 2h → 6h 退避，8 次后丢弃，成功 abort 后清空对应任务的 `uploadId`。

### 6.8 收藏与最近目录

- 收藏上限 100；最近访问保留 30。
- 每访问一个目录，前端向 `POST /api/v1/folder-shortcuts/visits` 发送 `{ space, path }`（需要 `shortcuts:manage`）；收藏与取消收藏使用 `/favorites` 的 PUT/DELETE，清除最近使用 `/visits` 的 DELETE。
- `visit` 写入后按 `visitedAt DESC` 删除第 31 条之后的记录。
- 收藏与最近共用 `folder_shortcuts` 行，`starredAt` / `visitedAt` 为 NULL 时清理整行。
- 挂载改名时快捷方式按目标路径合并（`INSERT ... ON CONFLICT DO UPDATE`），不会因目标已存在而整笔回滚。

---

## 7. 前端架构

### 7.1 路由与页面

| 路由 | 页面 | 权限 | 说明 |
|---|---|---|---|
| `/`、`/browse/*` | `BrowsePage space="public"` | 无 | 公开区浏览 |
| `/private/*` | `BrowsePage space="private"` | `private:read` | 私有区浏览（显示为「我的空间」） |
| `/login` | `LoginPage` | 无 | 密码/通行密钥登录 |
| `/join` | `JoinPage` | 无 | 邀请注册 |
| `/account` | `AccountPage` | 登录 | 显示名、改密、通行密钥、退出其他会话 |
| `/admin` | `AdminPage` | `accounts:manage` | 管理入口；成员重定向到 `/account` |
| `/admin/users` | `AdminUsersPage` | `accounts:manage` | 账号、邀请、配额 |
| `/admin/storage` | `StoragePage` | `storage:manage` | 后端与挂载 |
| `/shortcuts` | `FolderShortcutsPage` | `shortcuts:manage` | 收藏与最近目录 |
| `/trash` | `TrashPage` | `private:manage` | 查看、恢复和清空私有文件回收站 |
| `/shares` | `SharesPage` | `shares:manage` | 分享管理 |
| `/publish` | `PublishJobsPage` | `publish:manage` | 发布任务 |
| `/share/:id` | `SharePage` | 无 | 独立分享落地页（不在主 Layout 内） |
| `*` | 重定向 `/` | — | — |

`App.tsx` 负责：

- 读取 `md-mode` / 系统偏好，构建 MUI 主题。
- `useLayoutEffect` 把 M3 颜色写到 `document.documentElement` 的 CSS 变量。
- `SessionProvider` 包裹主 Layout；`PermissionRoute` 做路由级权限拦截。
- `ConfigProvider` 加载 `/api/v1/config`，提供站点名、密码最小长度与上传上限；同时设置 `document.title`。
- `web/src/api.ts` 按账号、存储、快捷方式、分享、发布和上传领域封装客户端；端点与 DTO 复用 `shared/api.ts`，页面不各自拼接接口路径。
- 页面通过 `React.lazy` + `Suspense` 按路由拆包，`BrowsePage` 仍是主入口。
- `SharePage` 放在主 Layout 外，避免侧栏/顶栏干扰。
- 页面错误统一经 `errors.ts` 的 `errorMessage()` 转成中文文案。

### 7.2 主界面结构

```text
┌──────────────────────────────────────────────────────────────┐
│ TopBar: 菜单 / 搜索框 / 主题切换 / 管理入口                  │
├──────────────┬───────────────────────────────────────────────┤
│ Sidebar      │ main                                          │
│ 品牌          │  ┌──────────────────────────┐  ┌──────────┐  │
│ 公开区        │  │ BrowsePage               │  │ Details  │  │
│ 我的空间      │  │ 面包屑 + 收藏            │  │ Panel    │  │
│ 收藏与最近     │  │ 统计摘要                 │  │ (≥lg)    │  │
│ 我的分享      │  │ 筛选 / 排序 / 视图 / 操作 │  │          │  │
│ 发布任务      │  │ 网格或列表               │  │          │  │
│ 管理          │  │ 加载更多 / README         │  │          │  │
│ 存储用量      │  └──────────────────────────┘  └──────────┘  │
└──────────────┴───────────────────────────────────────────────┘
移动端底部导航：公开区 / 我的空间 / 账号（或登录）
```

### 7.3 页面职责

**`BrowsePage`（核心容器）**

- 容器只负责路由/权限/上传上下文与组合；偏好、统计、README、选择、拖拽、弹层、动作分别在 `pages/browse/useBrowse*.ts`，列表/摘要/详情/弹层在 `components/browse/`。
- 浏览时请求 `list`、`size`；列表返回后再检查目录是否含 `README.md`（不区分大小写），只有存在时才请求 `readme`。
- 私有列表从目录索引获取已排序、筛选的分页结果。公开列表按批扫描对象存储，前端对已扫描条目排序、筛选，达到上限时可手动继续扫描。
- 排序字段、排序方向和网格/列表视图持久化到 `localStorage`；文件夹位置和打开方式也可以配置。
- `q` 非空时切换为 `DirectorySearch`。公开区通过对象列表扫描文件名，私有区基于账号目录索引搜索，从空间根目录搜索时包含可访问的挂载。
- 选择模型以 `type:name` 为键，作用域为 `[目录, 搜索词, 筛选]`；切换目录、账号、搜索词或筛选会重置选择。`touch` 标记选择是否由触控建立，经 `touchSelectionMode` 传给卡片和选择栏，是复选框、吸底选择栏和触控点击切换的唯一判据。
- 鼠标单击文件打开预览；文件夹默认单击选中、双击进入，可改为单击进入。Ctrl/⌘ 点击切换单项，Shift 点击按当前显示顺序连选。触控轻点打开，长按进入多选；多选状态下轻点其他项目切换选择。
- 全选后继续 Shift 连选会把范围合并进现有选择，不会把整页选区收缩成一段；全选时锚点设在首个显示项。
- 选择栏在鼠标模式下与摘要共用一行，避免第二次点击时文件夹位置跳动；触控选择使用固定在底部的选择栏。
- 新建文件夹失败时，错误同时显示在对话框字段下方和页面 Snackbar；输入变化会清除字段错误。
- 删除确认在打开时保存 `{ path, entries }` 快照，提交时使用快照路径；目录切换会关闭对话框。批量删除上限为 100（`MAX_BULK_ACTIONS`），与移动接口一致。
- 成员打开带 `?account=` 的链接时会忽略该参数并 replace 到自己的空间，不发起必然 403 的请求；管理员才会进入跨账号视图。
- 统计：摘要分别显示“本级”计数与“含子目录”的全量统计，避免口径混淆。
- 刷新：`reload()` 只对下一次统计请求使用 `fresh=1`，之后恢复边缘缓存。
- README：列表完全加载后没有 `README.md`（不区分大小写）时不请求；存在时在列表下方渲染。
- 访问记录：有 `shortcuts:manage` 的登录用户进入目录后发送 `visit`。

**`PreviewDialog`**

- 图片：`<img>`；视频/音频：原生控件；PDF：同源 iframe；Markdown/文本：fetch + 解码；CSV：表格/原文切换。
- 文本上限 1 MB；CSV 最多 200 行 × 30 列。
- Markdown 经 `marked` + `DOMPurify`。
- 支持上一项/下一项（基于当前排序/筛选后的文件列表）。
- 私有空间隐藏“复制链接”。

**`UploadQueue` / `UploadDock`**

- 支持文件选择、文件夹选择、拖拽文件/目录。
- 目录结构按 `webkitRelativePath` / `FileSystemEntry.fullPath` 恢复。
- 每文件分片并发 2，全局文件并发 2。
- 状态：`queued → uploading → done | error | canceled`。
- 断点续传键包含空间、账号、目录、文件名、大小、修改时间。
- 入队时按断点续传键去重；同一文件已在队列中时不重复上传。
- 取消时同时 abort 本地请求与调用服务端 abort；会话失效或 `SOURCE_CHANGED` 时先 abort 再清理/重新 init。

**`AdminPage` / `AdminUsersPage` / `StoragePage`**

- 未登录：用户名/密码登录；若存在通行密钥，显示“使用通行密钥”。
- 账号页：用户名、显示名、角色、状态、用量、最近登录，提供邀请、禁用/启用、重置密码、改角色、清除通行密钥、打开空间、设置配额。
- 存储页：后端列表显示挂载数；有挂载时连接配置只读；支持测试连接、添加/编辑/卸载/恢复挂载、导入私有 R2 文件。
- 一次性邀请链接和临时密码使用带可访问名称的 `CopySecretDialog`，只显示一次。

**`AccountPage`**

- 显示名、改密、通行密钥管理、退出其他会话；被重置密码后强制先改密。

**`SharesPage` / `PublishJobsPage`**

- 分页（20 条/页），支持上一页/下一页、刷新。
- 发布页在存在 `queued/copying` 任务时每 1.8 秒轮询。
- 分享页可复制链接、撤销；发布页可复制公开直链、重试 `COPY_FAILED`。

### 7.4 状态与缓存

| Key / 事件 | 存储 | 内容 | 生命周期 |
|---|---|---|---|
| `md-mode` | localStorage | `light` / `dark` / `system`（默认跟随系统） | 永久 |
| `md-view` | localStorage | `grid` / `list` | 永久 |
| `md-sort` / `md-order` | localStorage | 排序字段/方向 | 永久 |
| `md-folder-placement` / `md-folder-open` | localStorage | 文件夹位置（`first` / `mixed`）/ 打开方式（`double-click` / `single-click`） | 永久 |
| `md-upload:<account?>:<path>:<name>:<size>:<mtime>` | localStorage（公开） | 已完成分片/token | 6 小时或完成/取消 |
| `md-private-upload:<account?>:<path>:<name>:<size>:<mtime>` | sessionStorage（私有） | 同上 | 登出或完成/取消 |
| `md-total-stats` | sessionStorage | 公开区根统计 | 10 分钟 |
| `md-logout` | localStorage | 随机值，跨标签页登出信号 | 事件用途 |
| `md-session-expired` | window 事件 | 401 后跳登录 | 事件用途 |
| `md-account-disabled` | window 事件 | 403 封禁后登出并在登录页提示 | 事件用途 |
| `md-password-change-required` | window 事件 | 强制改密跳转 | 事件用途 |
| `md-stats-changed` | window 事件 | 统计失效后刷新侧栏 | 事件用途 |
| `md-upload-done` | window 事件 | 上传完成后刷新目录 | 事件用途 |

### 7.5 设计系统与界面规范

- **颜色**：`npm run gen:theme` 生成 `theme.generated.json` 并同步 HTML 的初始主题色。`m3.ts` 直接读取生成的 light/dark 角色，`theme.ts` 映射到 MUI `palette` 和 `--md-sys-color-*` CSS 变量，并通过 `mdSurface` 统一表面层级。
- **形状**：`mdRadius` 为 `panel 28 / card 24 / tile 22 / control 14 / badge 12 / pill 999`。
- **字体**：system-ui + 中文回退（PingFang / Microsoft YaHei / Noto Sans SC）。
- **布局**：
  - ≥md：固定侧栏 264px；顶栏 ≥md 70px、<md 64px；内容区自适应。
  - ≥lg：详情面板 316px 吸顶；<lg 改为 Dialog。
  - <md：侧栏变 Drawer（288px，最大 86vw）；底部导航固定（≥64px + safe-area）；网格 2 列；≥md 网格按可用宽度自适应列数。
- **动效**：`mdMotion` 统一经典 M3 duration/easing token，并映射到 MUI transitions 与 `--md-sys-motion-*`；`md-morph` 提供按压/状态反馈，`mdFadeTransition` 统一浮层进入/退出；`prefers-reduced-motion` 下关闭或归零。
- **无障碍**：skip link、`aria-label`、`aria-current`、`aria-pressed`、focus-visible 轮廓、状态 role、键盘 Enter/Space 打开/选择；Dialog 用 `useId` + `aria-labelledby`；忙碌按钮显示 `CircularProgress` 和 `aria-busy`。
- **主题模式**：提供 light / dark / system 三档；`system` 跟随 `prefers-color-scheme` 并写入 `md-mode`，未设置时默认 `system`。
- 详细规则见 [界面规范](./docs/ui-guidelines.md)。

---

## 8. 安全模型

| 面 | 措施 |
|---|---|
| 认证 | PBKDF2-SHA256（新哈希 100,000 次，旧哈希登录后升级）；WebAuthn（ES256/RS256/Ed25519）；7 天服务端会话 |
| 授权 | 角色 → 权限位；每个私有/管理接口单独 `requirePermission`；临时密码只放行改密相关接口 |
| CSRF | 所有写接口校验 `Origin`；Cookie `SameSite=Lax` |
| 会话 | HMAC 签名 + 服务端 `sessions` 记录；登出删除当前会话；改密/重置/禁用按账号吊销会话 |
| 分享 | 密码 HMAC proof；路径受限 Cookie；每次请求重新校验版本/撤销/到期；打开计数去重 |
| 通行密钥 | challenge 一次性消费；凭据 ID 不得跨账号覆盖；注册 ID 必填并与 attestation 一致 |
| 路径 | 拒绝 `..`、反斜杠、控制字符；公开/私有前缀强隔离 |
| 文件响应 | `nosniff`；非安全类型强制 attachment；CSP/sandbox；私有/分享 `no-store` |
| XSS | React 转义；Markdown 经 DOMPurify；SVG 直接访问时 sandbox |
| 限流 | 本地 + 16 分片 DO + 平台 binding 兜底；登录/改密同时按 IP 和用户名/账号限流 |
| 响应头 | CSP、HSTS、X-Frame-Options、Referrer-Policy、Permissions-Policy |
| 密钥 | `ADMIN_PASSWORD_HASH`、`SESSION_SECRET`、`STORAGE_SECRET` 为 Worker secret；`.dev.vars` 不入库 |

信任边界与假设：

- Cloudflare 账号、R2 控制台、KV、DO 是可信的；能改这些配置的人等同管理员。
- 私有桶的公开访问必须在 R2 控制台关闭。
- 多账号模型；管理员可以查看任意账号的空间，分享链接是 bearer credential。
- 公开区的文件可被任何访客读取；公开 README 中的外链图片会由访客浏览器直接加载。

---

## 9. 部署与运维

### 9.1 绑定

| 名称 | 类型 | 值/用途 |
|---|---|---|
| `BUCKET` | R2 | 原生 R2 的可选公开区绑定。仓库配置为 `saibamidori` |
| `PRIVATE_BUCKET` | R2 | 原生 R2 的可选私有区绑定。仓库配置为 `midori-drive-private`，应在 R2 关闭公开访问 |
| `AUTH` | KV | 通行密钥 |
| `LIMITER` | DO | `RateLimiter` |
| `DRIVE_STATE` | DO | `DriveState`（含账号、挂载、后端、私有目录、分享） |
| `PUBLISH_QUEUE` | DO | `PublishQueue` |
| `ASSETS` | Assets | `dist/` SPA |
| `RL_LIST` / `RL_DOWNLOAD` / `RL_RANGE` / `RL_UPLOAD` / `RL_LOGIN` | Rate Limit | 平台兜底 |
| `SITE_NAME` / `ADMIN_USERNAME` / `ALLOWED_ORIGINS` | vars | 站点配置 |
| `ADMIN_PASSWORD_HASH` / `SESSION_SECRET` / `STORAGE_SECRET` | secrets | 引导密码、会话签名、S3 凭证加密 |
| `triggers.crons` | Cron | 每日 03:00 UTC 清理会话/分享/任务/收藏/challenge/private cleanup/上传 |

### 9.2 本地开发

```bash
npm ci
node scripts/make-secrets.mjs      # 写入 .dev.vars
npm run build                      # 生成 dist/，assets 绑定需要
npm run dev -- --infer-origin-from-routes=false
npm run dev:web                    # Vite :5173，/api 与 /file 代理到 8787
```

本地使用模拟 R2/KV/DO；登录来源需在 `ALLOWED_ORIGINS` 中。

### 9.3 发布

```bash
npx wrangler login
npx wrangler kv namespace create AUTH
node scripts/make-secrets.mjs
npm run deploy -- --secrets-file .tmp/deploy-secrets.json
```

已有实例更新通常只需 `npm run deploy`。升级前应备份 Durable Object 数据；DO schema 在构造函数中自建/ALTER，新增字段需要兼容旧实例。

### 9.4 验证

```bash
npm run lint             # Biome lint
npm run format:check     # Biome 格式检查
npm run check            # worker + web + 两套测试 tsconfig
npm run test:unit        # Vitest 纯函数单测
npm run test:integration # 契约与 drive 集成
npm run test:web         # 前端组件测试（jsdom）
npm test                 # Vitest 全部项目 + Node 自测脚本
npm run build
```

测试分层、目录与新增用例约定见 [docs/testing.md](./docs/testing.md)。当前工作区验证状态见 [ISSUES.md](./ISSUES.md) 的「验证基线」。

### 9.5 运维注意

- **SESSION_SECRET 轮换**会使登录会话、分享解锁 Cookie、旧版签名上传 token 和 WebAuthn challenge 失效。重新登录后可恢复仍有效的服务端上传会话。
- **ADMIN_PASSWORD_HASH 修改**只在 `accounts.password_hash` 为空时由 `DriveState` 构造时补写；对迭代数不是当前值的管理员账号，登录路由还会接受受支持的引导哈希，并在验证成功后把账号哈希迁移为当前格式。运行期改 env 不会直接改写其他账号密码，也不会吊销会话。吊销会话请用 `PUT /api/v1/account/password`（改密并保留当前会话）或 `DELETE /api/v1/account/sessions`；管理员重置成员密码会吊销该账号全部会话。
- **STORAGE_SECRET 轮换**会让已保存的 S3 凭证无法解密；需要在管理页重新录入所有 S3 凭证。
- **DO schema 在构造函数中自建/ALTER**；新增字段需要兼容旧实例。
- **未完成 multipart 上传**：每日 Cron 的 `UploadSessions.cleanup()` 分批 abort 过期/取消中的会话（每批 200、8 并发、20 秒预算；失败 1m → 5m → 30m → 2h → 6h 退避，8 次或过期/取消后 24 小时放弃）。放弃的会话、发布失败/重试/清理留下的 `uploadId` 都进入 `PUBLISH_QUEUE.multipart_aborts`，由 alarm 继续 abort。桶生命周期规则仍作为升级前签发的上传和跨存储写入中断的兜底。
- 回滚：`npx wrangler deployments list` → `npx wrangler rollback <id>`。迁移后回滚不会回滚 DO 内路径/索引，回滚前需评估。
- 日志：`npx wrangler tail`。

---

## 10. 设计边界与扩展点

| 需求 | 当前状态 | 扩展方向 |
|---|---|---|
| 账号间目录共享/ACL | 只有管理员可跨账号查看；成员只能看自己 | 增加 ACL 表与共享链接 |
| 私有区服务端搜索 | 在账号目录索引内按文件名匹配并分页 | 目录索引量级增大时可评估全文索引 |
| 目录分享 | 支持带密码和有效期的实时只读链接 | 目录快照和按账号授权可单独扩展 |
| 目录移动/重命名 | 支持私有区同一挂载内移动单个子树，最多 2,000 项（含根目录） | 跨挂载移动需要可重试的对象复制和删除流程 |
| 大目录排序/筛选 | 私有区服务端分页，公开区有上限地扫描并可手动继续 | 通过公开文件索引减少大目录扫描 |
| 多账号并发写 | 单 DO 串行 | 按账号/路径分片 DO，或引入 D1/队列 |
| 缩略图 | 原图直出 | R2 + Images/外部缩略图服务；或客户端生成 |
| 国际化 | 界面文案仍为中文硬编码；品牌/上传上限已走 `/api/v1/config` | 引入 i18n 字典 |
| 账号硬删除 | 不提供；禁用保留数据 | 增加数据转移/彻底删除流程 |
| 配额 | 每账号软限额，上传前和完成前检查 | 达到限额时的清理/扩容流程 |

---

## 11. 改动指南（保持不变量）

新增一个 API 时，至少检查：

1. 先在 `shared/api.ts` 注册端点与 DTO；`worker/index.ts` 的私有空间门禁是否需要特殊处理。
2. 是否要加入 `privateReadPaths` 或 `bypassesPrivateReadGate()`，并确认读/写权限没有被入口重复放大。
3. 是否要 `assertOrigin`、限流、`requirePermission` / `requireSession`。
4. 错误是否需要中文 `message`（前端会直接展示）。
5. 是否影响 `private_entries` / `shares` / `jobs` 的版本或路径不变量。
6. 前端 `api.ts`、`types.ts`、页面错误映射是否同步。
7. 契约、集成、Web 测试与自检脚本是否覆盖新方法、路径和请求形状。

新增私有写操作时：

- 必须走 `PrivateCatalog.write()` 串行队列。
- 涉及对象写/删时，先写 `private_pending` 并 `sync()`，再动存储，最后更新索引。
- 读入口如果依赖索引，需要考虑 `recoverBeforeRead(ownerId)`。
- 移动/删除要同步 `shares.path` 或让 `getShare()` 的 JOIN 自然失效。
- 更新 `objectOwner()` 相关逻辑时，确认“移动后旧键仍被引用”的避让规则不被破坏。

新增公开写操作时：

- 优先经 `PublishQueue.serializePublicWrite()`，尤其是覆盖/删除。
- 覆盖前记录 `expectedVersion`，提交前重新校验。
- 考虑 R2 生命周期与缓存失效。

新增前端交互时：

- 遵循 [界面规范](./docs/ui-guidelines.md)；Dialog 必须有可访问名称。
- 新的 `localStorage`/事件契约要先登记到 §7.4 和界面规范。
- 选择、上传、删除等跨目录状态必须绑定目录/账号作用域。

---

## 12. 存储后端与多挂载

### 12.1 模型

存储拆成两级，术语见 [GLOSSARY.md](./GLOSSARY.md)，决策见 [docs/adr/0001](./docs/adr/0001-mounts-and-paths.md) 与 [0002](./docs/adr/0002-revisions-as-write-ids.md)。

- **存储后端**（`backends`）：`kind`（`r2` / `s3`）、显示名、非敏感配置（R2 绑定名，或 S3 的 endpoint/region/bucket/addressingMode/signPayload）。
- **挂载**（`mounts`）：所属空间、名称、后端、根前缀、`writable`、`enabled`、排序、`prefixRevision`。
- 同一空间挂载名唯一。同一物理存储下根前缀不能重复或互相嵌套。已有挂载可卸载或切换根前缀。

首次启动时后端和挂载表均为空。管理员可仅保存后端，或同时创建私有或公开挂载。只有选择公开区的挂载才允许匿名直接读取。

### 12.2 路径与对象键

具名挂载的逻辑路径为 `<挂载名>/<挂载内相对路径>`。每个空间支持一个名为 `/` 的根挂载，其逻辑路径从挂载内相对路径开始。空间根目录列出根挂载的内容和已启用的具名挂载。同名首段由对应的具名挂载占用，卸载后仍保留该路径直到删除挂载记录。

私有索引保留挂载命名空间。根挂载内部使用 `//` 前缀隔离同名路径，对外返回时去掉该前缀。切换根挂载和具名挂载时，索引和分享继续引用原对象键。

修改根前缀时，私有索引按挂载 ID 和原前缀暂存于 `private_inactive_entries`，回到旧前缀后恢复；`private_cleanup` 也按 `rootPrefix` 暂存，切回后继续清理，不会丢失待删除对象。暂停使用的索引不会出现在目录和统计中，其分享随对应索引重新可用。切换只更新数据库。上传令牌、导入游标和发布任务绑定挂载的前缀修订，切换前的操作无法写入新前缀。

对象键规则：

- 公开键：`<rootPrefix><相对路径>`
- 私有键：`<rootPrefix><URL 编码账号>/<相对路径>`

`enabled = 0` 表示卸载：根目录不再列出，私有文件、分享元数据与分享下载全部不可访问，索引和数据保留；恢复后按原路径重新可用。所有数据面入口统一校验 `enabled`，写入、删除与发布额外校验 `writable`（只读挂载不能上传、建目录、移动、删除或作为发布目标）。卸载一个已无目录、inactive、pending 与 cleanup 行的私有挂载时，直接删除挂载记录并复用 `deleteMountRecord()` 级联清理该挂载的分享与快捷方式；仍有数据时只置 `enabled = 0`。

挂载改名使用二进制前缀匹配（不是 `LIKE`），并显式更新隐式根行的 `path/parent/name`；私有索引、分享、快捷方式路径同步重写。改名意图写入 `mount_rename_pending`，由 `PublishQueue` 消费以重写在途任务。公开区旧路径直接 404。`deleteBackend` 只允许在挂载全部卸载后执行，并在同一事务内级联清理该后端的私有索引、分享、pending 与 cleanup 记录，桶内对象不删除。

### 12.3 修订与后端能力

修订在后端内定义：R2 用 `version`，S3 用 `midoriUploadId` 元数据、缺失时回退 ETag。修订只在同一挂载内比较。

| 能力 | R2 原生 | S3 兼容 |
|---|---|---|
| 列目录 | `listWithMetadata`（含 Content-Type） | `ListObjectsV2`（无 Content-Type，列表按扩展名推断） |
| 分片上传 | 是 | 是（默认 `UNSIGNED-PAYLOAD` 流式；应用层转发已知 `Content-Length`） |
| 批量删除 | 原生数组 | `DeleteObjects` + SHA-256 校验和 |
| 服务端复制 | 否 | 是（同后端同桶且 ≤5 GiB） |
| 条件写入 | 无 | 未作为正确性前提；完成仍由 DO 串行化 |

发布：源/目标同后端且支持 `serverSideCopy` 时走 `CopyObject`（新写入 `midoriUploadId` 与 `midoriPublishId`），否则沿用分片流式复制。

S3 客户端对可重放请求（无 body、字符串/字节 body、已缓冲 body）在 429/5xx 或网络错误时重试一次；流式 body 不重试，避免重复消费。分片上传会携带 `Content-Length`，可用 `FixedLengthStream` 保持流式。

### 12.4 凭证

- `STORAGE_SECRET` 是独立 Worker secret；用 HKDF-SHA256 派生 AES-256-GCM 密钥，`AAD = backendId`，信封 `v1.<iv>.<ciphertext>`，写入 `backend_secrets`（`keyVersion` 预留轮换）。
- 接口永不回显密钥，只返回 `hasSecret`。轮换 `STORAGE_SECRET` 后需重新录入所有 S3 凭证；解密失败返回 `503 BACKEND_SECRET_INVALID`，而不是裸 500。

### 12.5 管理 API 与界面

- `GET /api/v1/admin/storage`
- `POST /api/v1/admin/storage/backends`、`PUT/DELETE .../:id`、`POST .../:id/tests`
- `POST /api/v1/admin/storage/mounts`、`PUT/DELETE .../:id`、`POST .../:id/restorations`、`POST .../:id/imports`
- `import` 仅支持已启用的私有 R2 挂载：按页扫描 `<rootPrefix><账号>/` 下已有对象并重建 `private_entries`，游标绑定挂载、账号与前缀修订。
- 权限 `storage:manage`（仅管理员）；所有写操作校验同源。
- 有挂载引用后端时，`PUT` 只能改名称、凭证和 `signPayload`。修改 endpoint/bucket/binding/region/addressingMode 会返回 `BACKEND_IN_USE`。删除后端要求挂载全部卸载、无未过期的 `active` 上传会话，也无回收站记录。删除后级联清理私有索引、分享、快捷方式、pending 与 cleanup。
- UI：`/admin/storage`（`web/src/pages/StoragePage.tsx`），入口在 `/admin`；后端列表显示挂载数，连接配置在挂载存在时禁用编辑。

### 12.6 代码落点

```text
worker/backends/types.ts        后端契约（能力位、ObjectMeta、修订、元数据归一）
worker/backends/r2.ts           原生 R2 适配器
worker/backends/s3/             S3 适配器（SigV4、ListV2、分片、CopyObject、DeleteObjects）
worker/backends/index.ts        R2 工厂与类型出口
worker/mounts.ts                挂载/后端模型、路径拆分、键前缀、后端构造
worker/storage-runtime.ts       按挂载取后端（S3 时解密凭证）
worker/backend-secrets.ts       HKDF + AES-GCM 信封
worker/drive-state.ts           挂载/后端 schema、迁移、管理方法、私有目录解析
worker/r2.ts                    路径/列表/范围/多部分等应用层封装（后端无关）
worker/publish.ts               发布队列（挂载维度、服务端直拷、改名意图消费）
worker/shares.ts                分享（mountId + 修订）
web/src/pages/StoragePage.tsx   管理端存储页面
```

### 12.7 已知限制

- S3 适配器按 `backendId + config` 在 isolate 内缓存 60 秒；凭证更新会在当前 isolate 立即失效，其他 isolate 最迟 60 秒。挂载解析仍需每次询问 `DriveState`（1 次 DO RPC），以保证卸载/改名立即生效。
- 公开 `/api/v1/public/statistics?fresh=1` 只有登录会话才会绕过 Cache API；匿名请求始终走 10 分钟缓存，扫描上限 5 页（登录 20 页），超出返回 `complete:false`。缓存键包含挂载列表、路径和 `audience`，匿名与登录不共享同一份结果。
- S3 出口流量与 Worker 时长会计费；R2 原生绑定仍是零出口。
- 发布直拷依赖 provider 的 `CopyObject` 兼容性；失败会记为 `COPY_FAILED`，需重试或改走流式。
- 根前缀重叠检测按物理存储身份执行：R2 按 binding，S3 按 `endpoint + bucket`。通过不同 endpoint 指向同一物理桶仍可能漏检；新增后端时请避免重复登记同一桶。
- `ListObjectsV2` 不返回用户元数据：S3 列表的 revision 是去掉引号的 ETag，而 `head()` 优先返回 `midoriUploadId`。两者只在没有写入 ID 时一致；当前列表结果只用于导入 R2 私有挂载，不能作为跨入口版本绑定。
- 私有 R2 导入按账号前缀分页读取对象元数据。游标绑定挂载、账号和前缀。每页与私有目录写入串行执行，在一个事务中新增文件记录和父目录。已有对象索引、路径冲突、目录占位符和 `.versions/` 内部版本会跳过。桶内对象保持原样。
- 迁移后 `wrangler rollback` 不会回滚 DO 内路径；回滚前需评估。

---

## 13. 多账号与独立私有空间

### 13.1 模型

- `accounts(id, username UNIQUE, role, password_hash, display_name, status, last_login_at, must_change_password, created_at, quota_bytes)`。
- 用户名是登录标识，创建时统一小写，创建后不可修改；显示名可改。
- `status` 为 `active` / `disabled`。禁用只禁止登录并吊销会话，数据和分享记录保留；重新启用后恢复。
- 不提供账号硬删除。最后一名有效管理员不能被禁用或降级。
- `invites(id, code_hash UNIQUE, created_by, created_at, expires_at, used_at, used_by, revoked_at)`。明文邀请码只在创建时返回一次，数据库只存 SHA-256。
- 邀请固定 7 天有效、一次性、可撤销。
- `private_entries` 的主键为 `(ownerId, path, type)`；每个账号在每个私有挂载下有自己的隐式根行和目录树。
- `shares` 与 `publish.jobs` 记录 `ownerId`；分享只能由文件所属账号创建，管理员可查看/撤销全部分享但不能代成员创建。
- 通行密钥凭据记录 `accountId`，权威存储为 `DRIVE_STATE.webauthn_credentials`，凭据 ID 是全局主键；旧 KV 索引和 `passkey:*` 记录仅在首次访问时作为迁移源，缺少 `accountId` 的旧全局凭据归入 `owner`。
- 挂载仍是全局的；每个账号看到同样的挂载列表，但树是各自的。新增挂载后，账号根行在首次写入时懒创建。

### 13.2 权限

| 权限 | administrator | member |
|---|---:|---:|
| `private:read` / `private:upload` / `private:manage` | 是（可指定 `account` 访问他人） | 是（仅自己） |
| `shares:manage` | 是（全部） | 是（仅自己创建） |
| `passkeys:manage` | 是（仅自己） | 是（仅自己） |
| `shortcuts:manage` | 是 | 是 |
| `public:upload` / `public:manage` / `publish:manage` | 是 | 否 |
| `storage:manage` / `accounts:manage` | 是 | 否 |

成员访问 `/admin` 会被重定向到 `/account`；未登录访问受保护路由会跳转 `/login?next=...`。

### 13.3 登录、邀请与账号生命周期

- 首次启动用 `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` 创建 `owner`；env 哈希只在 `accounts.password_hash` 为空时补写，之后以数据库为准。每个账号的密码哈希独立存放在 `accounts.password_hash`。
- 登录按用户名查账号，校验密码哈希和 `status`；成功后更新 `last_login_at`，签发绑定 `accountId` 的 7 天会话。
- 通行密钥登录先输入用户名，再获取该账号的 `allowCredentials`；challenge 绑定账号，验证时要求凭据的 `accountId` 与 challenge 一致。
- 管理员创建一次性邀请链接，被邀请人打开 `/join?code=...` 设置用户名、显示名和密码，创建 `member` 账号并自动登录。
- 管理员重置密码会生成一次性临时密码、吊销该账号全部会话并设置 `mustChangePassword`；服务端只放行改密相关接口，用户改密后清除该标记。
- 修改密码 / 禁用账号只吊销该账号的会话；用户可以在 `/account` 主动退出其他会话。
- 修改密码接口同时按 IP 和账号限流，避免会话被窃取后高速爆破当前密码。

### 13.4 数据面隔离

- 私有读接口先校验会话，再用 `resolvePrivateOwner()` 解析目标账号：默认是当前账号；管理员可以传 `?account=<id>`；成员传其他账号返回 403。
- 上传 token 同时绑定 `accountId`（操作者）和 `ownerId`（目标树）；分片、完成、中止都校验两者。管理员向成员空间上传时，对象键写入该成员的前缀，用量计入该成员。
- 分享和发布的源文件必须是操作者自己的文件；管理员在他人空间只能做上传、建目录、移动、删除等文件管理操作。
- 私有文件名、目录索引、分享 JOIN、发布任务和执行中的复制都按 `ownerId` 限定；对象键继续使用账号前缀，因此不需要搬迁对象。

### 13.5 前端结构

- 路由：`/login`、`/join`、`/account`、`/admin`、`/admin/users`、`/admin/storage`；`/private/*` 显示为「我的空间」。
- 登录页不预填管理员用户名；`/api/v1/config` 不返回 `adminUsername`。
- 管理员在侧栏「我的空间」上方选择账号；切换后 URL 带 `?account=<id>`，内容区顶部显示「正在查看 X 的空间」横幅。
- 侧栏底部用量卡片显示公开区和私有空间的统计；私有空间有用量限额时显示进度条与百分比，达到 90% 后转为错误色；未设置限额时只显示「不限额」。私有根用量与配额同源（含卸载/切前缀后暂存的 inactive 索引），不会因为只统计启用挂载而突然变空。
- `AccountScopeContext` 把 `accountId` 传给 `BrowsePage`、`UploadQueue`、`FolderPicker`、`MoveDialog`、`FileCard`、`DetailsPanel`、`PreviewDialog`，所有私有 API/文件 URL 自动附加 `account`。
- 管理员在他人空间隐藏分享/发布/收藏入口；移动、上传、删除仍可用。
- 管理员账号页 `/admin/users` 显示用户名、显示名、角色、状态、用量、最近登录，提供邀请、禁用/启用、重置密码、改角色、清除通行密钥、打开空间。
- `/account` 提供显示名、改密、通行密钥、退出其他会话；被重置密码后强制先改密。

### 13.6 迁移

- `private_entries` 从 `(path, type)` 主键重建为 `(ownerId, path, type)`，旧行全部归 `owner`；`private_pending` 增加 `ownerId`。
- `shares`、`jobs` 增加 `ownerId` 默认 `owner`；旧分享和发布记录继续有效。
- `accounts` 增加密码哈希、显示名、状态、最近登录、强制改密、创建时间和容量限额；引导管理员从 env 复制密码哈希，已有会话保持有效。
- 通行密钥在首次访问时从全局索引迁移到 `owner` 的账号索引。
- 迁移单向：一旦第二个账号产生数据，回滚到旧版本不再安全；升级前备份 Durable Object。

### 13.7 代码落点

```text
worker/accounts.ts          账号类型、用户名/密码/显示名/配额校验
worker/auth.ts              每账号密码哈希、会话签发与校验、改密门禁
worker/drive-state.ts       accounts/invites/shares schema、账号与邀请管理、owner 维度私有入口
worker/private-catalog.ts   (ownerId, path, type) 目录索引、pending/recover/cleanup
worker/webauthn.ts          CBOR 解析、注册/断言校验（ES256/RS256/Ed25519）、SQLite 凭据唯一性与 challenge 绑定账号
worker/shares.ts            按 owner 的分享创建/列表/撤销
worker/publish.ts           发布任务 ownerId 与源文件归属校验
worker/index.ts + routes/  /api/v1/accounts、账号管理、?account= 解析、上传 token ownerId
web/src/pages/LoginPage.tsx / JoinPage.tsx / AccountPage.tsx / AdminUsersPage.tsx
web/src/account-scope.tsx   管理员跨账号浏览的 React Context
```

---

## 14. 验证与当前边界

- `npm run build` 通过；主包约 636 kB（gzip 约 200 kB），页面按路由拆包。
- Vitest 分项目：unit 247、integration 74、web 130；串联 61 文件 / 451 用例，全部通过。本机使用 `--maxWorkers=1` 避免默认 worker 池内存耗尽。
- Node 自测脚本：backend 1、S3 15、drive 34、WebAuthn 自测全部通过。
- Wrangler 提供构建产物，内置浏览器已验证公开区、登录页、未登录私有路由跳转和失效分享页；旧 API 端点返回 404。
- 未覆盖：Playwright 真实浏览器冒烟、真实 S3 供应商兼容性、超大数据量下的目录扫描/导入吞吐。

当前未修复问题集中在 S3 listing revision 不能作为版本绑定、旧测试脚手架重复、`m3.ts` 手动同步、真实 S3 兼容性冒烟、账号硬删除和少量设计 token 收尾等 P3；严重度、证据和剩余范围见 [ISSUES.md](./ISSUES.md)。
