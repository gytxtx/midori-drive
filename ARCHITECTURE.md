# 小绿网盘（midori-drive）架构梳理

> 基于当前工作区整理，日期：2026-11-29。
> 验证结果：`npm run check` / `npm run lint` / `npm run format:check`、`npm test`（unit 230 + integration 37 + web 28 + backend 1 + s3 15 + drive 34 + webauthn 1）、`npm run build` 均通过。
> 多存储与路径规则见第 12 节。第 4–6 节的单挂载路径示例省略了具名挂载的路径首段。
> 2026-11-28 存储加固：挂载改名改为二进制前缀匹配、`enabled`/`writable` 统一在数据面强制、后端连接配置在挂载期间锁定、删除后端会级联清理私有索引、S3 分片上传携带 `Content-Length`。
> **v3 多用户改造见第 13 节**；第 4–8 节中「全站共用一棵私有树」「单管理员」「ADMIN_PASSWORD_HASH 决定登录」等描述以第 13 节为准。
> 已知问题与改进建议见 [ISSUES.md](./ISSUES.md)。

---

## 1. 项目定位

小绿网盘是部署在 **Cloudflare Workers** 上的轻量网盘：

- **公开区**：匿名可浏览、搜索、预览、下载，数据位于 `saibamidori` R2 桶的 `public/` 前缀。
- **私有区**：登录后可读写。管理员选择 R2 或 S3 前缀作为私有挂载，对象键按账号隔离。
- **分享**：为私有区的单个文件生成免登录链接，支持密码、1/7/30 天有效期、逐条撤销、打开次数统计。
- **发布**：把私有文件后台复制到公开区，带进度与失败重试。
- **账号**：多账号，`administrator` / `member` 两种角色；引导管理员由环境变量首次写入，之后由账号表管理。
- **不使用 D1**：元数据放在 Durable Objects 的 SQLite 中，通行密钥放在 KV，文件放在 R2。

技术栈：

| 层 | 技术 |
|---|---|
| 边缘运行时 | Cloudflare Workers（TypeScript） |
| 前端 | React 19 + React Router 7 + MUI 9 + Vite 8 |
| 设计系统 | Material 3 颜色角色（seed `#3daa6a`），映射到 MUI 主题 |
| 存储 | R2 × 2；可经挂载接入 S3 兼容后端、KV（WebAuthn 凭据）、Durable Objects × 3（SQLite） |
| 文档/预览 | marked + DOMPurify；PDF/图片/音视频使用浏览器原生能力 |
| 测试 | `tsc` + Miniflare 集成测试 + WebAuthn 离线自测 |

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
          │ BUCKET      │  │ PRIVATE_   │  │ DRIVE_STATE  │  │ PUBLISH_QUEUE  │
          │ saibamidori │  │ BUCKET     │  │ DO + SQLite  │  │ DO + SQLite    │
          │ public/     │  │ midori-    │  │ 账号/会话/   │  │ 发布任务/分片  │
          │             │  │ drive-     │  │ 私有目录/    │  │ alarm 驱动     │
          │             │  │ private/   │  │ 分享/收藏    │  │                │
          └─────────────┘  └────────────┘  └──────────────┘  └────────────────┘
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

1. **公开/私有物理隔离**：新实例的公开区和私有区都从空挂载列表开始。挂载通过 `mounts.rootPrefix` 隔离，R2 公开挂载使用 `BUCKET`，私有挂载使用 `PRIVATE_BUCKET`。
2. **控制面与数据面**：Worker 负责鉴权、目录索引、上传编排；文件内容尽量流式透传，不整文件缓冲到 Worker 内存。
3. **单例状态**：`DRIVE_STATE`、`PUBLISH_QUEUE` 都使用固定名称（`owner` / `public`），即全站共用一份目录索引与一条发布队列。
4. **边缘缓存**：公开目录统计 `/api/size` 使用 Cache API（10 分钟），公开文件响应 5 分钟；私有与分享响应 `no-store`。

---

## 3. 目录结构

```text
ARCHITECTURE.md          架构说明
ISSUES.md                问题与修复状态
.github/workflows/ci.yml Biome lint/format、类型检查、Vitest + 集成测试、构建

shared/
  access.ts              角色 → 权限位映射

worker/
  index.ts               入口、私有门禁、路由分派（约 96 行）
  routes/                admin / auth / passkey / share / publish / browse / file / transfer
  upload.ts              上传 init 编排
  request.ts             readJson / requireMethod / recordCursor / limitFile
  cursors.ts             私有/浏览/记录三种游标
  targets.ts             挂载定位、可写检查、私有 owner
  upload-token.ts        UploadToken 与校验
  public-query.ts        公开根统计与跨挂载搜索
  storage-validation.ts  后端/挂载参数校验
  sql.ts                 ensureColumn
  auth.ts                密码校验、HMAC 会话、权限、同源校验
  accounts.ts            账号类型与输入校验、旧表加账号列
  drive-state.ts         DriveState DO：账号/会话/分享/收藏 + 私有目录入口
  private-catalog.ts     私有区目录索引（SQLite）与 R2 对象生命周期
  shares.ts              分享创建、解锁、读取、撤销
  publish.ts             PublishQueue DO：后台复制、分片、重试
  mounts.ts              存储后端/挂载模型与逻辑路径
  storage-runtime.ts     按挂载解析后端（S3 时解密凭证）
  backend-secrets.ts     AES-GCM 凭证信封
  backends/              R2 与 S3 适配器（S3 含 SigV4 / XML / ListV2 / CopyObject）
  webauthn.ts            CBOR 解析、注册/断言校验（ES256/RS256/Ed25519）
  r2.ts                  公开区列目录、Range、分片、mkdir、删除、统计
  paths.ts               前缀隔离、路径规范化、对象名校验
  http.ts                HttpError、JSON、Cookie、安全响应头
  crypto.ts              Base64URL、HMAC、SHA-256、签名 JSON
  ratelimit.ts           本地窗口 + 分片 DO + 平台 binding 兜底
  limiter.ts             RateLimiter DO（16 分片，内存窗口）
  limits.ts              分片大小、上传上限与限流规格常量
  types.ts               Worker 绑定类型

web/
  index.html             SPA 入口
  public/_headers        静态资源安全头
  src/
    main.tsx             React 挂载
    App.tsx              路由、主题模式、权限路由
    session.tsx          会话上下文、跨标签页登出、上传缓存清理
    config.tsx           站点配置（品牌、上传上限、默认管理员名）
    errors.ts            服务端错误码 → 中文文案
    api.ts               fetch 封装、ApiError、401 事件
    types.ts             前端 DTO
    util.ts              路径/URL/格式化/文件类型
    folder-upload.ts     文件与目录拖拽/选择
    preview-text.ts      文本解码（UTF-8/UTF-16 BOM/GB18030）、CSV 解析
    passkeys.ts          WebAuthn 浏览器端封装
    theme.ts             M3 角色 → MUI 主题、mdRadius
    m3.ts                M3 颜色值
    styles.css           全局样式、动效、Markdown 排版、无障碍
    pages/               浏览、管理、分享、快捷方式、账号、登录、邀请
    pages/browse/        BrowsePage 容器、7 个 hooks、BrowseView
    pages/storage/       后端/挂载区块与对话框
    pages/admin-users/   账号表格、邀请、配额与临时密码对话框
    pages/activity/      SharesPage / PublishJobsPage / useRecordPage
    components/ui/       页面容器、加载/错误/空态、卡片、复制字段
    components/browse/   列表、摘要、详情、弹层、工具栏
    components/storage/  ImportFilesDialog
    components/          Layout、导航、卡片、预览、上传、各类对话框
    hooks/               useCopyToClipboard 等通用 hooks

scripts/
  gen-theme.mjs          M3 配色生成（输出 theme.generated.json）
  make-secrets.mjs       生成管理员密码哈希、SESSION_SECRET、.dev.vars
  *-selftest.mjs         旧自测入口（逐步由 tests/ 取代）

tests/
  unit/                  纯函数单测（Vitest）
  integration/           R2/S3 契约与 drive 集成
  web/                   前端组件测试（jsdom）

wrangler.jsonc           Worker/Assets/R2/KV/DO/Rate Limit/路由配置
```

---

## 4. 请求路由与服务端逻辑

### 4.1 私有路径重写

`worker/index.ts` 在入口处根据 URL 前缀判断空间：

```ts
const space = url.pathname.startsWith('/api/private/') ? 'private' : 'public';
const pathname = space === 'private'
  ? '/api/' + url.pathname.slice('/api/private/'.length)
  : url.pathname;
```

因此：

| 浏览器请求 | 内部 `pathname` | `space` |
|---|---|---|
| `/api/private/list` | `/api/list` | `private` |
| `/api/private/file/a.txt` | `/api/file/a.txt` | `private` |
| `/api/list` | `/api/list` | `public` |

私有空间先过一道门禁：

- `privateReadRoutes`：`/api/list`、`/api/size`、`/api/readme` —— 需要 `private:read`。
- `privateWriteRoutes`：`/api/mkdir`、`/api/file`、`/api/move`、`/api/upload/*` —— 跳过读权限，由具体处理器再要求 `private:manage` / `private:upload`。
- 其余私有路径：需要 `private:read`，然后只允许 `/api/file/*`，否则 404。

### 4.2 路由表

| 路径 | 方法 | 鉴权 | 限流 | 主要逻辑 |
|---|---|---|---|---|
| `/api/config` | GET | 无 | 无 | 站点名、默认管理员名、最大上传大小、分片大小；前端 `ConfigProvider` 消费 |
| `/api/list` | GET | 公开 / `private:read` | list 60/min/IP | 公开 R2 列目录或私有索引分页 |
| `/api/search` | GET | 公开 | search 20/min/IP | 公开区递归文件名搜索，每次最多扫描 5 页、返回 150 条，可用签名游标续扫 |
| `/api/size` | GET | 公开 / `private:read` | size 60/min/IP | 公开 R2 递归统计（Cache API 10 分钟）或私有 SQL 统计 |
| `/api/readme` | GET | 公开 / `private:read` | list 60/min/IP | 读取当前目录 `README.md`（≤64 KB） |
| `/file/*` | GET/HEAD | 公开 | download 20/min 或 range 120/min | 公开 R2 文件流、Range、ETag、CSP |
| `/api/admin/login` | POST | 同源 | login 5/min/IP | 用户名 + PBKDF2 密码，创建会话 |
| `/api/admin/logout` | POST | 同源 | 无 | 删除当前服务端会话并清 Cookie |
| `/api/admin/session` | GET | 可选 | list 60/min/IP | 返回登录态、权限、通行密钥；未登录返回 `passkeyCount` |
| `/api/admin/passkey/register/options` | POST | `passkeys:manage` + 同源 | 5/min/IP | 生成注册 challenge，写签名 Cookie 并在 DO 记录一次性 challenge |
| `/api/admin/passkey/register/verify` | POST | `passkeys:manage` + 同源 | 无 | 校验 attestation、消费 challenge、保存公钥、清 Cookie |
| `/api/admin/passkey/login/options` | POST | 同源 | 5/min/IP | 生成认证 challenge 并在 DO 记录 |
| `/api/admin/passkey/login/verify` | POST | 同源 | 5/min/IP | 校验断言、消费 challenge、创建会话、清 challenge Cookie |
| `/api/admin/passkey/:id` | DELETE | `passkeys:manage` + 同源 | 无 | 删除通行密钥 |
| `/api/private/list` | GET | `private:read` | list 60/min/IP | 私有目录索引分页 |
| `/api/private/size` | GET | `private:read` | size 60/min/IP | 私有目录 SQL 统计（最多 20,000 行） |
| `/api/private/readme` | GET | `private:read` | list 60/min/IP | 私有 README（按对象版本校验） |
| `/api/private/file/*` | GET/HEAD | `private:read` | download/range | 按目录索引定位对象键并流式读取 |
| `/api/private/mkdir` | POST | `private:manage` + 同源 | 无 | 创建显式目录（自动补隐式父目录） |
| `/api/private/move` | POST | `private:manage` + 同源 | 无 | 批量移动/重命名（≤100），同步分享路径 |
| `/api/private/file` | DELETE | `private:manage` + 同源 | 无 | 删除文件或空目录 |
| `/api/private/upload/init` | POST | `private:upload` + 同源 | upload 60/min/IP | 恢复匹配的上传会话，或检查覆盖并创建 multipart |
| `/api/private/upload/session` | GET | 会话 ID + `private:upload` | 无 | 查询已确认分片及完成状态 |
| `/api/private/upload/part` | PUT | upload token + `private:upload` + 同源 | 无（token 保护） | 上传 25 MiB 分片 |
| `/api/private/upload/complete` | POST | upload token + `private:upload` + 同源 | 无 | 完成 multipart，写入私有目录索引 |
| `/api/private/upload/abort` | POST | upload token（允许过期）+ `private:upload` + 同源 | 无 | 中止 multipart |
| `/api/shares` | GET/POST/DELETE | `shares:manage` + 写操作同源 | 无 | 分享列表 / 创建 / 撤销 |
| `/api/share/:id` | GET | 可选分享密码 Cookie | list 60/min/IP | 分享元数据 + 打开次数 |
| `/api/share/:id/unlock` | POST | 同源 | 20/min/IP + 5/min/IP/链接 | 校验分享密码，签发路径受限 Cookie |
| `/api/share/:id/file` | GET/HEAD | 可选分享密码 Cookie | download/range | 按分享绑定的版本流式读取 |
| `/api/publish` | GET/POST | `publish:manage` + 写操作同源 | 无 | 发布任务列表 / 入队 |
| `/api/publish/retry` | POST | `publish:manage` + 同源 | 无 | 仅允许 `COPY_FAILED` 重试 |
| `/api/folder-shortcuts` | GET/POST | `shortcuts:manage` + 写操作同源 | 无 | 收藏、最近目录、清除最近 |
| `/api/admin/storage` | GET | `storage:manage` | 无 | 后端与挂载快照（含 `mountCount`，不含密钥） |
| `/api/admin/storage/backends` | POST | `storage:manage` + 同源 | 无 | 同事务写入后端配置、加密凭证和可选的 `mount: { space, name, rootPrefix, writable? }` |
| `/api/admin/storage/backends/:id` | PUT/DELETE | `storage:manage` + 同源 | 无 | 更新/删除后端；有挂载时锁定连接配置，删除时级联清理私有索引 |
| `/api/admin/storage/backends/:id/test` | POST | `storage:manage` + 同源 | 无 | 列一次桶根验证连通性 |
| `/api/admin/storage/mounts` | POST | `storage:manage` + 同源 | 无 | 创建挂载并校验空间/根前缀 |
| `/api/admin/storage/mounts/:id` | PUT/DELETE | `storage:manage` + 同源 | 无 | 改名、只读设置、切换根前缀及卸载，均与私有写队列串行 |
| `/api/admin/storage/mounts/:id/restore` | POST | `storage:manage` + 同源 | 无 | 恢复已卸载挂载 |
| `/api/admin/storage/mounts/:id/import` | POST | `storage:manage` + 同源 | 无 | 接收 `accountId` 和可选 `cursor`，为启用的私有 R2 挂载导入一页对象 |

### 4.3 公共约定

- 所有 JSON 错误：`{ error: CODE, message?: string }`；`json()` 默认 `no-store`。
- 所有写操作（登录、上传、目录、分享、发布、收藏）都校验 `Origin ∈ ALLOWED_ORIGINS`。
- 路径统一经过 `normalizeRel()`：去掉前导 `/`、折叠空段、拒绝 `.`/`..`、反斜杠、控制字符、超长段。
- 对象名再经过 `assertObjectName()`：禁止空名、`.`、`..`、斜杠、反斜杠、控制字符，长度 ≤255。
- 公开/私有 key 均由 `keyFor(prefix, rel)` 生成，并限制 UTF-8 字节数 ≤1024。

---

## 5. 数据模型

### 5.1 R2 对象布局

| 空间 | 桶 | 键 | 说明 |
|---|---|---|---|
| 公开 | 挂载所指后端 | `<rootPrefix><相对路径>` | 目录用零字节 `.../` 标记；也可只有隐式前缀 |
| 私有 | 挂载所指后端 | `<rootPrefix><URL 编码账号>/<相对路径>` | 实际对象键可能位于旧账号前缀 |
| 私有版本避让 | 同上 | `<rootPrefix><账号>/.versions/<uuid>` | 当目标路径已释放、但目标键仍被“移动后的文件”引用时使用 |
| 旧数据 | 私有桶 | `files/...` | 保留但不再读取 |

私有对象带自定义元数据 `midoriUploadId=<writeId>`，用于崩溃恢复与重复完成识别。

### 5.2 KV

| Key | 内容 |
|---|---|
| `passkeys:index` | 凭据 ID 数组 |
| `passkey:<id>` | `{ id, jwk, alg, signCount, createdAt, label }` |

### 5.3 Durable Object：`DRIVE_STATE`（单例 `owner`）

SQLite 表：

```text
accounts(id PK, username UNIQUE, role CHECK IN ('administrator','member'))
sessions(id PK, expires, accountId)
shares(seq PK AUTOINCREMENT, id UNIQUE, path, objectKey, mountId, version,
       createdAt, createdBy, expiresAt, revoked, passwordProof, views)
folder_shortcuts(accountId, space, path, starredAt, visitedAt,
                 PRIMARY KEY(accountId, space, path))
passkey_challenges(challenge PK, typ, origin, expires)
settings(key PK, value)
backends(id PK, kind, name, config, createdAt)
mounts(id PK, space, name, backendId, rootPrefix, writable, enabled, sortOrder, createdAt,
       UNIQUE(space, name), UNIQUE(backendId, rootPrefix))
backend_secrets(backendId PK, ciphertext, keyVersion, updatedAt)
upload_sessions(id PK, backendId, path, size, target, resumeKey, expiresAt, retryAt, status)
upload_parts(sessionId, partNumber, etag, PRIMARY KEY(sessionId, partNumber))
upload_claims(sessionId, partNumber, claimId, expiresAt, PRIMARY KEY(sessionId, partNumber))

private_entries(path, type, parent, name, explicit, objectKey,
                version, size, modified, contentType, mountId,
                PRIMARY KEY(path, type))
private_pending(id=1, path, objectKey, writeId, previousKey, mountId)
private_cleanup(mountId, objectKey, PRIMARY KEY(mountId, objectKey))
```

要点：

- `private_entries` 是**私有区唯一事实来源**，不是靠 R2 list 推导目录。
- 每个挂载根会有一条隐式目录行（`path` 等于挂载名、`parent=''`、`explicit=0`）；挂载改名时必须同步这一行的 `path/parent/name`。
- 写入路径时同时检查 file/folder 冲突与父级文件冲突，避免同一逻辑路径出现文件与文件夹。
- `explicit=1` 表示用户显式创建的空目录；`explicit=0` 是上传/建目录时自动补的父目录，空时会被 `pruneParents` 清理。
- 文件行保存 R2/S3 修订，所有“按版本读取”的入口（私有文件、分享、发布）都会校验它。
- `private_pending` 单行，用于“R2/S3 写成功但索引未提交”或“删除成功但索引未删”的恢复；挂载被删除时会清理这一行，避免阻塞后续写入。
- `private_cleanup` 暂存被覆盖后待删除的旧对象键，按 `mountId` 分组。
- `passkey_challenges` 记录待消费的 WebAuthn challenge；验证时原子删除，保证一次性。
- `settings.credentialVersion` 保存 `ADMIN_PASSWORD_HASH` 的 SHA-256；密码变更后下次请求会清空所有会话。

### 5.4 Durable Object：`PUBLISH_QUEUE`（单例 `public`）

```text
jobs(seq PK AUTOINCREMENT, id UNIQUE, source, sourceKey, sourceVersion,
     destination, destinationVersion, size, copied, partSize, uploadId,
     status, error, createdAt, createdBy)
parts(jobId, partNumber, etag, PRIMARY KEY(jobId, partNumber))
```

- `status`: `queued` / `copying` / `completed` / `failed`。
- `error`: `SOURCE_CHANGED` / `DESTINATION_CHANGED` / `COPY_FAILED`。
- `destinationVersion` 是入队时观察到的公开目标版本；最终提交前必须仍等于它，否则拒绝覆盖。
- `alarm()` 每次最多处理一个任务的一个分片；有任务时 500 ms 后再唤醒，无任务时删除 alarm。

### 5.5 Durable Object：`RateLimiter`

- 16 个分片，按 key 的 FNV-1a 哈希选择。
- 每个分片在内存里维护 `Map<key, number[]>` 滑动窗口。
- 空闲被驱逐后窗口重置，文档将其视为可接受；平台 Rate Limiting binding 作为 DO 调用失败时的兜底。

### 5.6 Cookie / Token

| 名称 | 用途 | 属性 |
|---|---|---|
| `md_session` | 登录会话 | `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=7d` |
| `md_chal` | WebAuthn challenge | 同上，`Max-Age=300` |
| `md_share_<id>` | 分享密码通过凭证 | `HttpOnly; Secure; SameSite=Lax; Path=/api/share/<id>` |
| URL `token` | 上传会话 | 应用会话 UUID，绑定账号、空间和上传目标，6 小时 |

登录会话 token 绑定服务端 `sessions.id` 和账号 ID，可由服务端吊销。分享 Cookie 绑定分享 ID 与过期时间。上传会话的存储端 ID 和对象键由 Durable Object 保存，升级前签发的上传 token 仍可使用到期。

### 5.7 关键不变量

1. **前缀隔离**：公开对象键必须以公开挂载的 `rootPrefix` 开头；私有对象键必须以私有挂载的 `rootPrefix + URL 编码账号/` 开头。
2. **路径即身份**：私有区以 `private_entries.path` 为唯一逻辑路径；移动只改索引，不改 R2 对象键。
3. **版本绑定**：分享和发布都绑定创建时的 `objectKey + version`；覆盖/删除后自动失效。
4. **移动不破坏分享**：移动事务内把 `shares.path` 更新到新路径，旧链接继续可用。
5. **覆盖避让**：如果目标键仍被另一个路径引用，则新上传写到 `.versions/<uuid>`，避免覆盖别人的对象。
6. **写入串行化**：私有写操作经 `PrivateCatalog.write()` 串行；公开分片完成与文件删除经 `PublishQueue.serializePublicWrite()` 串行。
7. **先持久化意图再改 R2**：私有覆盖/删除先写 `private_pending` 并 `sync()`，再动 R2；崩溃后 `recover()` 根据对象是否存在补完或回滚。
8. **挂载状态必须强制**：所有数据面入口校验 `enabled`；写入/删除/发布额外校验 `writable`。卸载后分享文件、私有删除和在途完成都不能绕过。
9. **挂载管理与私有写互斥**：改名、卸载、删除后端经 `PrivateCatalog.runExclusive()` 与上传/删除/移动串行，避免在途 `private_pending` 使用旧路径。
10. **挂载改名必须是二进制前缀匹配**：不能用 `LIKE`（大小写不敏感且 `_`/`%` 是通配符），并要处理根行的 `path/parent/name`。

---

## 6. 核心业务流程

### 6.1 匿名浏览 / 预览 / 下载

```text
浏览器 → /api/list?path=... → R2.list(prefix, delimiter='/', limit=500)
       → 文件夹前缀 + 文件对象 → JSON（cursor 分页）
浏览器 → /api/size?path=... → R2.list 递归（最多 20 页 ×1000）
       → Cache API（10 分钟）→ { bytes, files, folders, complete }
浏览器 → /api/readme?path=... → R2 读取 <path>/README.md（≤64 KB）
浏览器 → /file/<path> → R2.head + R2.get
       → Range → 206；否则 200；ETag/If-None-Match → 304
       → Content-Disposition attachment（除非 ?inline=1 且类型安全）
```

- 文件响应带 `nosniff`、`X-Frame-Options: SAMEORIGIN`、`CSP`；SVG 额外 `sandbox`。
- 公开文件 `Cache-Control: public, max-age=300`；私有/分享文件 `private, no-store`。
- 安全内联类型白名单：图片、PDF、JSON、纯文本、Markdown、CSV、VTT，以及 `audio/*`、`video/*`。

### 6.2 登录与会话

**密码登录**

```text
POST /api/admin/login
  → 同源校验 + 按 IP / 按用户名限流
  → 按用户名查 accounts
  → PBKDF2-SHA256 与该账号 password_hash 比对，并检查 status = 'active'
  → DRIVE_STATE.addSession(randomUUID, exp, accountId)
  → 更新 last_login_at，签发 HMAC session-v3 Cookie
```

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

**会话读取**

- `getSession()` 校验 HMAC、过期时间、`typ`，计算 `ADMIN_PASSWORD_HASH` 的 SHA-256 作为凭据版本，再查 `sessions JOIN accounts`。密码变更时 `settings.credentialVersion` 不匹配，会清空全部会话。
- `requirePermission()` 在会话基础上检查角色权限。
- 前端 `SessionProvider` 在加载、窗口聚焦、跨标签页登出事件时刷新；过期时间到点自动清空本地状态。

权限矩阵：

| 权限 | administrator | member |
|---|---:|---:|
| `private:read` | 是 | 是（仅自己的空间） |
| `private:upload` | 是 | 是（仅自己的空间） |
| `private:manage` | 是 | 是（仅自己的空间） |
| `public:upload` | 是 | 否 |
| `public:manage` | 是 | 否 |
| `shares:manage` | 是（全部） | 是（仅自己的分享） |
| `publish:manage` | 是 | 否 |
| `passkeys:manage` | 是（仅自己） | 是（仅自己） |
| `shortcuts:manage` | 是 | 是 |
| `storage:manage` / `accounts:manage` | 是 | 否 |

> v3 起成员可以通过邀请链接创建并登录；管理员可以传 `?account=<id>` 进入任意账号的空间。详见第 13 节。

### 6.3 上传

```text
1. init
   前端 → POST /api/upload/init { path, name, size, lastModified, contentType, overwrite }
   服务端：
     - 按操作者、目标账号、挂载及其前缀修订、路径、大小和修改时间查找现有会话
     - 校验大小 (0, 244 GiB]、对象名、父路径
     - 公开：key = mount.rootPrefix + path/name
       私有：key = mount.rootPrefix + accountSegment(account) + path/name
       旧 R2 挂载下等价于 public/... 与 uploads/<account>/...
     - 公开：head/list 检查文件、文件夹、父级文件冲突
       私有：查 private_entries 当前文件/文件夹/父级文件 + objectOwner(key)
     - 若目标键属于“其他逻辑路径”，改用 mount.rootPrefix + accountSegment(account)/.versions/<uuid>
     - 在存储端初始化 multipart，写入 midoriUploadId=<writeId> 元数据
     - 持久化上传会话，返回应用会话 ID 和已确认分片

2. part
   前端 → PUT /api/upload/part?token=...&part=N
   服务端：校验会话、账号、分片号和预期分片长度
        → 获取分片有期限的独占权 → 流式上传 → 持久化存储端确认的 ETag

3. complete
   前端 → POST /api/upload/complete?token=...
   服务端：排除在途分片和取消操作，读取并校验服务端确认的完整分片列表
   公开：PublishQueue.completeUpload(key, uploadId, parts, expectedVersion, writeId)
        → 串行化 + 重新检查目标版本
        → 版本已变但元数据 writeId 匹配时视为“上次成功、响应丢失” → 幂等成功
        → 否则 R2.complete
   私有：DRIVE_STATE.completePrivateUpload(...)
        → private_pending → R2.complete → finishUpload → cleanup

4. abort
   前端取消 → POST /api/upload/abort?token=...
   如仍有分片或完成操作在途，标记为待清理
   Cron 分批终止过期或待清理的 multipart，失败的记录留待下次执行
```

私有完成的事务细节：

- `complete()` 先检查 `private_entries` 当前版本是否仍等于 init 时的 `expectedVersion`。
- 若版本已变但对象键相同，说明可能是“上次完成成功但响应丢失”，再检查 R2 元数据 `midoriUploadId` 是否匹配，匹配则视为成功（幂等）。
- 写 `private_pending` → `sync()` → R2 complete → `finishUpload()` 更新索引、记录旧键到 cleanup。
- 任何一步崩溃，下一次写操作前的 `recover()` 会根据对象是否存在、`writeId` 是否匹配决定补完或放弃。

前端断点续传：

- 分片 25 MiB，最多 10,000 片；每文件 2 个并发分片，全局 2 个文件并发。
- 前端缓存会话 ID，用于查询进度、重试和取消。公开上传使用 `localStorage`，私有上传使用 `sessionStorage`。
- 刷新或关闭页面后，在原目录重新选择同一个文件即可继续。浏览器需重新取得本地文件访问权限，服务端返回已确认分片。
- Cron 使用会话创建时的后端和对象键清理 multipart，即使挂载后来被卸载或切换了前缀。

### 6.4 私有目录管理

| 操作 | 服务端行为 |
|---|---|
| 建目录 | `addParents` 补隐式父目录；插入 `type='folder', explicit=1` |
| 列目录 | `WHERE parent=? AND (name,type) > (?,?) ORDER BY name,type LIMIT 501` |
| 统计 | `path >= path/ AND path < path0` 范围扫描，最多 20,001 行 |
| 移动 | 事务内校验源版本/目标父目录/目标不存在；更新 `path/parent/name`；同步匹配的 `shares.path`；清理源侧空隐式父目录 |
| 删除文件 | `private_pending(writeId=null)` → R2.delete → 删索引 |
| 删除目录 | 仅当没有直接子项；删索引并清理空隐式父目录 |

移动的语义：

- **R2 对象键不变**，只改索引路径。
- 同一版本移动后，分享记录仍指向该文件（`shares.path` 同步更新）。
- 如果之后向“已释放的旧路径”上传，且旧键仍被移动后的文件引用，则新文件改用 `.versions/<uuid>`，不会覆盖旧对象。
- `PublishQueue` 的在途任务不会被移动同步；复制前会重新校验 `sourceKey + version`，移动后通常得到 `SOURCE_CHANGED`。

### 6.5 分享

```text
创建：POST /api/shares { path, version, days, password? }
  → 校验私有索引版本 + R2 head 版本
  → 生成 UUID；密码 proof = HMAC(SESSION_SECRET, ['share-password', id, password])
  → 写入 shares（objectKey/version/createdBy/expiresAt/passwordProof）

打开：GET /api/share/:id
  → getShare() 用 JOIN 同时校验 path/objectKey/version 仍然一致
  → 检查 revoked/expiresAt
  → 有密码则校验 md_share_<id> Cookie
  → 返回元数据；views + 1

文件：GET /api/share/:id/file
  → 同样的活动性检查
  → serveObject(PRIVATE_BUCKET, objectKey, path, 'private', share.version)

解锁：POST /api/share/:id/unlock
  → 限流 20/min/IP + 5/min/IP/链接
  → timingSafeEqual 比对 HMAC proof
  → 签发路径受限 Cookie，过期时间取 min(分享到期, 1 小时)
```

失效规则：

- 撤销 / 到期 → 链接不可用。
- 覆盖文件（版本变化）→ 旧链接不可用。
- 移动文件（同一对象版本）→ 链接继续可用。
- 删除文件 → 索引 JOIN 失败 → 链接不可用。
- 分享只支持单个文件，不支持目录分享。

### 6.6 发布（私有 → 公开）

```text
POST /api/publish { source, version, folder, name, overwriteVersion? }
  → 校验私有源版本 + R2 源版本
  → 读取公开目标当前版本
  → 目标已存在但 overwriteVersion 不匹配 → 409 ALREADY_EXISTS + 当前版本
  → 目标不存在但带了 overwriteVersion → 409 DESTINATION_CHANGED
  → 插入 jobs（queued），设置 alarm

alarm()
  → 每次取最早的一个 queued/copying
  → 若尚未创建 multipart：再次校验目标版本、源版本、源键归属
       → createMultipartUpload（自定义 midoriPublishId=job.id）
  → 否则：从私有桶 Range 读取一个分片 → 上传到公开桶
       → 事务：记录 parts + copied
  → copied == size 时：再次校验目标版本/源版本
       → complete multipart → completed
  → 失败：记录 error；COPY_FAILED 可手动重试
```

设计要点：

- `serializePublicWrite(key, fn)` 在同一 DO 实例内按对象键串行化“完成/删除”。
- 最终 `complete` 前重新检查 `destinationVersion`，避免覆盖期间被别的任务改写的目标。
- 通过 `midoriPublishId` 元数据识别“R2 已提交但数据库未提交”的崩溃场景。
- 单任务串行复制；大文件会占用队列，但分片进度持久化，DO 重启后继续。

### 6.7 限流

| 面 | 阈值 | 实现 |
|---|---|---|
| 列目录 / 统计 / README | 60 / 60s / IP | 本地窗口 + DO + `RL_LIST` |
| 公开/私有/分享下载（无 Range） | 20 / 60s / IP | 本地窗口 + DO + `RL_DOWNLOAD` |
| Range 播放 | 120 / 60s / IP | 本地窗口 + DO + `RL_RANGE` |
| 文件名搜索 | 20 / 60s / IP | 本地窗口 + DO + `RL_LIST` |
| 上传初始化 | 60 / 60s / IP | 本地窗口 + DO + `RL_UPLOAD` |
| 登录 / 通行密钥 | 5 / 60s / IP | 本地窗口 + DO + `RL_LOGIN` |
| 分享解锁 | 20 / 60s / IP + 5 / 60s / IP/链接 | 本地窗口 + DO + `RL_LOGIN` |

- 超限：`429` + `Retry-After: 60`。
- DO 调用异常时退回平台 binding（共享机房、近似窗口、允许突发）。
- 上传分片不按请求计数，靠 upload token 与账号权限保护。

### 6.8 收藏与最近目录

- 收藏上限 100；最近访问保留 30。
- 每访问一个目录，前端向 `/api/folder-shortcuts` 发送 `visit`（需要 `shortcuts:manage`）。
- `visit` 写入后按 `visitedAt DESC` 删除第 31 条之后的记录。
- 收藏与最近共用 `folder_shortcuts` 行，`starredAt` / `visitedAt` 为 NULL 时清理整行。

---

## 7. 前端架构（界面）

### 7.1 路由与页面

| 路由 | 页面 | 权限 | 说明 |
|---|---|---|---|
| `/`、`/browse/*` | `BrowsePage space="public"` | 无 | 公开区浏览 |
| `/private/*` | `BrowsePage space="private"` | `private:read` | 私有区浏览 |
| `/admin` | `AdminPage` | 无（未登录显示登录） | 登录、通行密钥、入口 |
| `/shortcuts` | `FolderShortcutsPage` | `shortcuts:manage` | 收藏与最近目录 |
| `/shares` | `SharesPage` | `shares:manage` | 分享管理 |
| `/publish` | `PublishJobsPage` | `publish:manage` | 发布任务 |
| `/share/:id` | `SharePage` | 无 | 独立分享落地页（不在主 Layout 内） |
| `*` | 重定向 `/` | — | — |

`App.tsx` 负责：

- 读取 `md-mode` / 系统偏好，构建 MUI 主题。
- `useLayoutEffect` 把 M3 颜色写到 `document.documentElement` 的 CSS 变量。
- `SessionProvider` 包裹主 Layout；`PermissionRoute` 做路由级权限拦截。
- `ConfigProvider` 加载 `/api/config`，提供站点名、默认管理员名、上传上限；同时设置 `document.title`。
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
│ 私有区        │  │ 面包屑 + 收藏            │  │ Panel    │  │
│ 收藏与最近     │  │ 统计摘要                 │  │ (≥lg)    │  │
│ 我的分享      │  │ 筛选 / 排序 / 视图 / 操作 │  │          │  │
│ 发布任务      │  │ 网格或列表               │  │          │  │
│ 管理          │  │ 加载更多 / README         │  │          │  │
│ 存储用量      │  └──────────────────────────┘  └──────────┘  │
└──────────────┴───────────────────────────────────────────────┘
移动端底部导航：公开区 / 私有区 / 管理 / 深浅色
```

### 7.3 页面职责

**`BrowsePage`（核心容器）**

- 容器只负责路由/权限/上传上下文与组合；偏好、统计、README、选择、拖拽、弹层、动作分别在 `pages/browse/useBrowse*.ts`，列表/摘要/详情/弹层在 `components/browse/`。

- 浏览时请求 `list`、`size`；列表返回后再检查目录是否含 `README.md`（不区分大小写），只有存在时才请求 `readme`。目录列表以空间、账号、路径和请求条件为范围，离开时取消请求。
- 私有列表从目录索引获取已排序、筛选的分页结果。公开列表按批扫描对象存储，前端对已扫描条目排序、筛选，达到上限时可手动继续扫描。
- 排序字段、排序方向和网格/列表视图持久化到 `localStorage`，类型筛选随目录切换重置。
- `q` 非空时切换为 `DirectorySearch`。公开区通过对象列表扫描文件名，私有区基于账号目录索引搜索，从空间根目录搜索时包含可访问的挂载。
- 公开搜索的签名游标绑定关键词、目录和挂载配置，并保留各挂载的扫描进度。若一页对象只返回了部分匹配，续扫时按最后一个返回的对象键继续。搜索实时读取存储，若在已扫过的位置新增文件，需要重新搜索才能看到。
- 统计：摘要分别显示“本级”计数与“含子目录”的全量统计，避免口径混淆。
- 刷新：`reload()` 只对下一次统计请求使用 `fresh=1`，之后恢复边缘缓存。
- 选择：`Set<"type:name">`，选中后出现工具栏（打开/下载/详情/移动/删除）。
- 对话框：上传、新建文件夹、删除确认、分享、发布、移动、预览、详情。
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
- 断点续传键包含空间、目录、文件名、大小、修改时间。
- 取消时同时 abort 本地请求与调用服务端 abort。

**`AdminPage`**

- 未登录：用户名/密码登录；若存在通行密钥，显示“使用通行密钥”。
- 已登录：账号信息、退出；管理员额外显示通行密钥管理；文件入口（私有区/公开区/分享/发布）。

**`SharePage`**

- 独立页面；加载元数据 → 正常展示 / 需要密码 / 链接不可用。
- 支持预览与下载；密码解锁后重新拉取元数据。

**`SharesPage` / `PublishJobsPage`**

- 分页（20 条/页），支持上一页/下一页、刷新。
- 发布页在存在 `queued/copying` 任务时每 1.8 秒轮询。
- 分享页可复制链接、撤销；发布页可复制公开直链、重试 `COPY_FAILED`。

### 7.4 状态与缓存

| Key | 存储 | 内容 | 生命周期 |
|---|---|---|---|
| `md-mode` | localStorage | `light` / `dark` | 永久 |
| `md-view` | localStorage | `grid` / `list` | 永久 |
| `md-sort` / `md-order` | localStorage | 排序字段/方向 | 永久 |
| `md-upload:<space>:<path>:<name>:<size>:<mtime>` | localStorage（公开） | 已完成分片/token | 5 小时或完成/取消 |
| `md-private-upload:<path>:...` | sessionStorage（私有） | 同上 | 登出或完成/取消 |
| `md-total-stats` | sessionStorage | 公开区根统计 | 10 分钟 |
| `md-logout` | localStorage | 随机值，跨标签页登出信号 | 事件用途 |

### 7.5 设计系统与界面规范

- **颜色**：`m3.ts` 提供 light/dark 两套 M3 角色；`theme.ts` 映射到 MUI `palette`，同时把角色写成 `--md-sys-color-*` CSS 变量供内联 sx 使用。
- **形状**：大圆角（卡片 24–28px、按钮/筛选 999px、输入框 12px），符合 M3。
- **字体**：system-ui + 中文回退（PingFang / Microsoft YaHei / Noto Sans SC）。
- **布局**：
  - ≥md：固定侧栏 256px + 顶栏 68px + 内容区；详情面板 320px 吸顶。
  - <md：侧栏变 Drawer；底部导航固定；详情面板变 Dialog；网格 2 列。
- **动效**：`md-morph`（圆角/缩放）、`md-fade-in`；`prefers-reduced-motion` 下关闭。
- **无障碍**：skip link、`aria-label`、`aria-current`、`aria-pressed`、focus-visible 轮廓、状态 role、键盘 Enter/Space 打开/选择。
- **主题模式**：只提供 light/dark，无“跟随系统”选项；首次按系统偏好初始化。

---

## 8. 安全模型

| 面 | 措施 |
|---|---|
| 认证 | PBKDF2-SHA256 密码；WebAuthn（ES256/RS256/Ed25519）；7 天服务端会话 |
| 授权 | 角色 → 权限位；每个私有/管理接口单独 `requirePermission` |
| CSRF | 所有写接口校验 `Origin`；Cookie `SameSite=Lax` |
| 会话 | HMAC 签名 + 服务端 `sessions` 记录；登出删除当前会话；密码哈希变更清空全部会话 |
| 分享 | 密码 HMAC proof；路径受限 Cookie；每次请求重新校验版本/撤销/到期 |
| 路径 | 拒绝 `..`、反斜杠、控制字符；公开/私有前缀强隔离 |
| 文件响应 | `nosniff`；非安全类型强制 attachment；CSP/sandbox；私有/分享 no-store |
| XSS | React 转义；Markdown 经 DOMPurify；SVG 直接访问时 sandbox |
| 限流 | 本地 + 16 分片 DO + 平台 binding 兜底 |
| 响应头 | CSP、HSTS、X-Frame-Options、Referrer-Policy、Permissions-Policy |
| 密钥 | `ADMIN_PASSWORD_HASH`、`SESSION_SECRET` 为 Worker secret；`.dev.vars` 不入库 |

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
| `BUCKET` | R2 | 原生 R2 的可选公开区绑定。当前部署为 `saibamidori` |
| `PRIVATE_BUCKET` | R2 | 原生 R2 的可选私有区绑定。当前部署为 `midori-drive-private`，在 R2 关闭公开访问 |
| `AUTH` | KV | 通行密钥 |
| `LIMITER` | DO | `RateLimiter` |
| `DRIVE_STATE` | DO | `DriveState`（含 `backends` / `mounts` / `backend_secrets`） |
| `PUBLISH_QUEUE` | DO | `PublishQueue` |
| `ASSETS` | Assets | `dist/` SPA |
| `RL_LIST` / `RL_DOWNLOAD` / `RL_RANGE` / `RL_UPLOAD` / `RL_LOGIN` | Rate Limit | 平台兜底 |
| `SITE_NAME` / `ADMIN_USERNAME` / `ALLOWED_ORIGINS` | vars | 站点配置 |
| `ADMIN_PASSWORD_HASH` / `SESSION_SECRET` / `STORAGE_SECRET` | secrets | 认证与 S3 凭证加密 |
| `triggers.crons` | Cron | 每日 03:00 UTC 清理会话/分享/任务/收藏/challenge |

### 9.2 本地开发

```bash
npm install
cp .dev.vars.example .dev.vars    # 或 node scripts/make-secrets.mjs
npm run build                     # 生成 dist/，assets 绑定需要
npm run dev                       # wrangler dev :8787
npm run dev:web                   # Vite :5173，/api 与 /file 代理到 8787
```

本地使用模拟 R2/KV/DO；登录源需在 `ALLOWED_ORIGINS` 中。

### 9.3 发布

```bash
npx wrangler r2 bucket create midori-drive-private
node scripts/make-secrets.mjs
npm run deploy
npx wrangler secret put ADMIN_PASSWORD_HASH
npx wrangler secret put SESSION_SECRET
```

### 9.4 验证

```bash
npm run lint             # Biome lint
npm run format:check     # Biome 格式检查
npm run check            # worker + web + 两套测试 tsconfig
npm run test:unit        # Vitest 纯函数单测
npm run test:integration # R2/S3 契约与 drive 集成
npm test                 # 单元 + 集成 + 旧自测脚本
npm run build
```

测试分层、目录与新增用例约定见 [docs/testing.md](./testing.md)。

### 9.5 运维注意

- **SESSION_SECRET 轮换**会使登录会话、分享解锁 Cookie、旧版签名上传 token 和 WebAuthn challenge 失效。重新登录后可恢复仍有效的服务端上传会话。
- **ADMIN_PASSWORD_HASH 修改**会在下一次请求时清空全部既有会话（`settings.credentialVersion`）。
- **DO schema 在构造函数中自建/ALTER**；新增字段需要兼容旧实例。
- **未完成 multipart 上传**：现有 Cron 分批终止过期会话。桶生命周期规则为升级前签发的上传和跨存储写入中断兜底。
- 回滚：`npx wrangler deployments list` → `npx wrangler rollback <id>`。
- 日志：`npx wrangler tail`。

---

## 10. 设计边界与扩展点

| 需求 | 当前状态 | 扩展方向 |
|---|---|---|
| 多用户/成员登录 | 邀请制账号、独立私有空间、管理员参数化访问、每账号容量限额 | 账号间目录共享/ACL |
| 私有区服务端搜索 | 在账号目录索引内按文件名匹配并分页 | 目录索引量级增大时可评估全文索引 |
| 目录分享 | 只支持单文件 | 分享记录增加 `type`/目录根，访问时做前缀校验 |
| 目录移动/重命名 | 只支持文件 | 在事务内批量更新子路径、分享路径、隐式父目录 |
| 定时清理 | 每日 03:00 UTC Cron 清理过期登录会话、过期分享、旧发布任务、空收藏、过期 challenge 及未完成 multipart | 存储端暂时不可用时保留上传记录，下次继续清理 |
| 大目录排序/筛选 | 私有区服务端分页，公开区有上限地扫描并可手动继续 | 通过公开文件索引减少大目录扫描 |
| 多管理员并发写 | 单 DO 串行 | 按账号/路径分片 DO，或引入 D1/队列 |
| 缩略图 | 原图直出 | R2 + Images/外部缩略图服务；或客户端生成 |
| 国际化 | 界面文案仍为中文硬编码；品牌/默认用户名/上传上限已走 `/api/config` | 引入 i18n 字典 |

---

## 11. 改动指南（保持不变量）

新增一个 API 时，至少检查：

1. `worker/index.ts` 的路由分派与 `space` 重写是否需要特殊处理。
2. 是否要加入 `privateReadRoutes` / `privateWriteRoutes`。
3. 是否要 `assertOrigin`、限流、`requirePermission`。
4. 错误是否需要中文 `message`（前端会直接展示）。
5. 是否影响 `private_entries` / `shares` / `jobs` 的版本或路径不变量。
6. 前端 `api.ts`、`types.ts`、页面错误映射是否同步。

新增私有写操作时：

- 必须走 `PrivateCatalog.write()` 串行队列。
- 涉及 R2 写/删时，先写 `private_pending` 并 `sync()`，再动 R2，最后更新索引。
- 移动/删除要同步 `shares.path` 或让 `getShare()` 的 JOIN 自然失效。
- 更新 `objectOwner()` 相关逻辑时，确认“移动后旧键仍被引用”的避让规则不被破坏。

新增公开写操作时：

- 优先经 `PublishQueue.serializePublicWrite()`，尤其是覆盖/删除。
- 覆盖前记录 `expectedVersion`，提交前重新校验。
- 考虑 R2 生命周期与缓存失效。

---

## 12. v2：存储后端与多挂载

### 12.1 模型

存储拆成两级，术语见 [GLOSSARY.md](./GLOSSARY.md)，决策见 [docs/adr/0001](./docs/adr/0001-mounts-and-paths.md) 与 [0002](./docs/adr/0002-revisions-as-write-ids.md)。

- **存储后端**（`backends`）：`kind`（`r2` / `s3`）、显示名、非敏感配置（R2 绑定名，或 S3 的 endpoint/region/bucket/addressingMode/signPayload）。
- **挂载**（`mounts`）：所属空间、名称、后端、根前缀、`writable`、`enabled`、排序。
- 同一空间挂载名唯一。同一物理存储下根前缀不能重复或互相嵌套。已有挂载可卸载或切换根前缀。

首次启动时后端和挂载表均为空。管理员可仅保存后端，或同时创建私有或公开挂载。只有选择公开区的挂载才允许匿名直接读取。

已有实例启动时直接使用已保存的后端和挂载记录，包括旧版自动创建的 R2 记录以及引用这些后端的手动挂载。挂载 ID、配置、逻辑路径和对象键保持原值，私有目录索引、分享和快捷方式继续引用原记录，待处理写入按原挂载恢复。旧版手动卸载的挂载继续保持卸载状态。

### 12.2 路径与对象键

具名挂载的逻辑路径为 `<挂载名>/<挂载内相对路径>`。每个空间支持一个名为 `/` 的根挂载，其逻辑路径从挂载内相对路径开始。空间根目录列出根挂载的内容和已启用的具名挂载。同名首段由对应的具名挂载占用，卸载后仍保留该路径直到删除挂载记录。

私有索引保留挂载命名空间。根挂载内部使用 `//` 前缀隔离同名路径，对外返回时去掉该前缀。切换根挂载和具名挂载时，索引和分享继续引用原对象键。

修改根前缀时，私有索引按挂载 ID 和原前缀暂存于 `private_inactive_entries`，回到旧前缀后恢复。暂停使用的索引不会出现在目录和统计中，其分享随对应索引重新可用。切换只更新数据库。上传令牌、导入游标和发布任务绑定挂载的前缀修订，切换前的操作无法写入新前缀。

对象键规则：

- 公开键：`<rootPrefix><相对路径>`
- 私有键：`<rootPrefix><URL 编码账号>/<相对路径>`

`enabled = 0` 表示卸载：根目录不再列出，私有文件、分享元数据与分享下载全部不可访问，索引和数据保留；恢复后按原路径重新可用。所有数据面入口统一校验 `enabled`，写入、删除与发布额外校验 `writable`（只读挂载不能上传、建目录、移动、删除或作为发布目标）。

挂载改名使用二进制前缀匹配（不是 `LIKE`），并显式更新隐式根行的 `path/parent/name`；私有索引、分享、快捷方式与在途发布任务路径同步重写，公开区旧路径直接 404。`deleteBackend` 只允许在挂载全部卸载后执行，并在同一事务内级联清理该后端的私有索引、分享、pending 与 cleanup 记录，桶内对象不删除。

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
- 接口永不回显密钥，只返回 `hasSecret`。轮换 `STORAGE_SECRET` 后需重新录入所有 S3 凭证。

### 12.5 管理 API 与界面

- `GET /api/admin/storage`
- `POST/PUT/DELETE /api/admin/storage/backends[/:id]`、`POST .../:id/test`
- `POST /api/admin/storage/mounts`、`PUT/DELETE .../:mounts/:id`、`POST .../:mounts/:id/restore`
- 权限 `storage:manage`（仅管理员）；所有写操作校验同源。
- 有挂载引用后端时，`PUT` 只能改名称、凭证和 `signPayload`；endpoint/bucket/binding/region/addressingMode 会返回 `BACKEND_IN_USE`。删除后端要求其挂载全部已卸载，并级联清理私有索引。
- UI：`/admin/storage`（`web/src/pages/StoragePage.tsx`），入口在 `/admin` 的“存储”按钮；后端列表显示挂载数，连接配置在挂载存在时禁用编辑。

### 12.6 代码落点

```text
worker/backends/types.ts        后端契约（能力位、ObjectMeta、修订、元数据归一）
worker/backends/r2.ts           原生 R2 适配器
worker/backends/s3/             S3 适配器（SigV4、ListV2、分片、CopyObject、DeleteObjects）
worker/backends/index.ts        R2 工厂与类型出口
worker/mounts.ts                挂载/后端模型、路径拆分、键前缀、后端构造
worker/storage-runtime.ts       按挂载取后端（S3 时解密凭证）
worker/backend-secrets.ts       AES-GCM 信封
worker/drive-state.ts           挂载/后端 schema、迁移、管理方法、私有目录解析
worker/r2.ts                    路径/列表/范围/多部分等应用层封装（后端无关）
worker/publish.ts               发布队列（挂载维度、服务端直拷、改名重写）
worker/shares.ts                分享（mountId + 修订）
web/src/pages/StoragePage.tsx   管理端存储页面
```

### 12.7 已知限制

- S3 适配器按 `backendId + config` 在 isolate 内缓存 60 秒；凭证更新会在当前 isolate 立即失效，其他 isolate 最迟 60 秒。挂载解析仍需每次询问 `DriveState`（1 次 DO RPC），以保证卸载/改名立即生效。
- 公开 `/api/size?fresh=1` 只有登录会话才会绕过 Cache API；匿名请求始终走 10 分钟缓存，避免放大 S3 LIST 成本。
- S3 出口流量与 Worker 时长会计费；R2 原生绑定仍是零出口。
- 发布直拷依赖 provider 的 `CopyObject` 兼容性；失败会记为 `COPY_FAILED`，需重试或改走流式。
- 根前缀重叠检测按物理存储身份执行：R2 按 binding，S3 按 `endpoint + bucket`。通过不同 endpoint 指向同一物理桶仍可能漏检；新增后端时请避免重复登记同一桶。
- 私有 R2 导入按账号前缀分页读取对象元数据。游标绑定挂载、账号和前缀。每页与私有目录写入串行执行，在一个事务中新增文件记录和父目录。已有对象索引、路径冲突、目录占位符和 `.versions/` 内部版本会跳过。桶内对象保持原样。
- 迁移后 `wrangler rollback` 不会回滚 DO 内路径；回滚前需评估。

---

## 13. v3：多账号与独立私有空间

### 13.1 模型

- `accounts(id, username UNIQUE, role, password_hash, display_name, status, last_login_at, must_change_password, created_at)`。
- 用户名是登录标识，创建时统一小写，创建后不可修改；显示名可改。
- `status` 为 `active` / `disabled`。禁用只禁止登录并吊销会话，数据和分享记录保留；重新启用后恢复。
- 不提供账号硬删除。最后一名有效管理员不能被禁用或降级。
- `invites(id, code_hash UNIQUE, created_by, created_at, expires_at, used_at, used_by, revoked_at)`。明文邀请码只在创建时返回一次，数据库只存 SHA-256。
- `private_entries` 的主键为 `(ownerId, path, type)`；每个账号在每个私有挂载下有自己的隐式根行和目录树。
- `shares` 与 `publish.jobs` 记录 `ownerId`；分享只能由文件所属账号创建，管理员可查看/撤销全部分享但不能代成员创建。
- 通行密钥凭据记录 `accountId`，KV 索引按账号分区：`passkeys:index:<accountId>`；旧的全局 `passkeys:index` 在首次访问时迁移给 `owner`。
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

- 首次启动用 `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` 创建 `owner`；之后环境变量不再参与登录。每个账号的密码哈希独立存放在 `accounts.password_hash`。
- 登录按用户名查账号，校验密码哈希和 `status`；成功后更新 `last_login_at`，签发绑定 `accountId` 的 7 天会话。
- 通行密钥登录先输入用户名，再获取该账号的 `allowCredentials`；challenge 绑定账号，验证时要求凭据的 `accountId` 与 challenge 一致。
- 管理员创建一次性邀请链接，被邀请人打开 `/join?code=...` 设置用户名、显示名和密码，创建 `member` 账号并自动登录。
- 管理员重置密码会生成一次性临时密码、吊销该账号全部会话并设置 `mustChangePassword`；用户改密后清除该标记。
- 修改密码 / 禁用账号只吊销该账号的会话；用户可以在 `/account` 主动退出其他会话。

### 13.4 数据面隔离

- 私有读接口先校验会话，再用 `resolvePrivateOwner()` 解析目标账号：默认是当前账号；管理员可以传 `?account=<id>`；成员传其他账号返回 403。
- 上传 token 同时绑定 `accountId`（操作者）和 `ownerId`（目标树）；分片、完成、中止都校验两者。管理员向成员空间上传时，对象键写入该成员的前缀，用量计入该成员。
- 分享和发布的源文件必须是操作者自己的文件；管理员在他人空间只能做上传、建目录、移动、删除等文件管理操作。
- 私有文件名、目录索引、分享 JOIN、发布任务和执行中的复制都按 `ownerId` 限定；对象键继续使用 `uploads/<username>/...`，因此不需要搬迁对象。

### 13.5 新增/调整的 API

| 路径 | 方法 | 权限 | 说明 |
|---|---|---|---|
| `/api/join` | POST | 无（同源 + 限流） | 用邀请码创建账号并登录 |
| `/api/admin/accounts` | GET | `accounts:manage` | 账号列表、用量、容量限额和邀请列表 |
| `/api/admin/accounts/:id` | GET | `accounts:manage` | 单个账号、用量和容量限额 |
| `/api/admin/accounts/:id/disable` | POST | `accounts:manage` | 禁用并吊销会话 |
| `/api/admin/accounts/:id/enable` | POST | `accounts:manage` | 重新启用 |
| `/api/admin/accounts/:id/reset-password` | POST | `accounts:manage` | 生成一次性临时密码 |
| `/api/admin/accounts/:id/role` | POST | `accounts:manage` | 调整角色（含最后管理员保护） |
| `/api/admin/accounts/:id/quota` | POST | `accounts:manage` + 同源 | 保存 `{ quotaBytes }`，`null` 为不限额，非负整数字节数为限额 |
| `/api/admin/accounts/:id/clear-passkeys` | POST | `accounts:manage` | 清除该账号全部通行密钥 |
| `/api/admin/invites` | GET/POST | `accounts:manage` | 邀请列表 / 创建邀请 |
| `/api/admin/invites/:id` | DELETE | `accounts:manage` | 撤销邀请 |
| `/api/admin/password` | POST | 登录 | 修改自己的密码 |
| `/api/admin/profile` | PUT | 登录 | 修改显示名 |
| `/api/admin/sessions/revoke-others` | POST | 登录 | 退出其他会话 |

私有读接口新增可选的 `?account=<id>`；`/api/shares`、`/api/publish` 不接受该参数，源文件始终属于操作者。

### 13.6 前端结构

- 路由：`/login`、`/join`、`/account`、`/admin`、`/admin/users`、`/admin/storage`；`/private/*` 显示为「我的空间」。
- 登录页不再预填管理员用户名；`/api/config` 不再返回 `adminUsername`。
- 管理员在侧栏「我的空间」上方选择账号；切换后 URL 带 `?account=<id>`，内容区顶部显示「正在查看 X 的空间」横幅。
- 侧栏底部用量卡片显示私有空间容量限额进度条与百分比；用量达到限额 90% 后转为错误色；未设置限额或公开区时只显示「不限额」文案。`/api/admin/session` 返回当前账号的 `quotaBytes`。
- `AccountScopeContext` 把 `accountId` 传给 `BrowsePage`、`UploadQueue`、`FolderPicker`、`MoveDialog`、`FileCard`、`DetailsPanel`、`PreviewDialog`，所有私有 API/文件 URL 自动附加 `account`。
- 管理员在他人空间隐藏分享/发布/收藏入口；移动、上传、删除仍可用。
- 管理员账号页 `/admin/users` 显示用户名、显示名、角色、状态、用量、最近登录，提供邀请、禁用/启用、重置密码、改角色、清除通行密钥、打开空间。
- `/account` 提供显示名、改密、通行密钥、退出其他会话；被重置密码后强制先改密。

### 13.7 迁移

- `private_entries` 从 `(path, type)` 主键重建为 `(ownerId, path, type)`，旧行全部归 `owner`；`private_pending` 增加 `ownerId`。
- `shares`、`jobs` 增加 `ownerId` 默认 `owner`；旧分享和发布记录继续有效。
- `accounts` 增加密码哈希、显示名、状态、最近登录、强制改密和创建时间；引导管理员从 env 复制密码哈希，已有会话保持有效。
- 通行密钥在首次访问时从全局索引迁移到 `owner` 的账号索引。
- 迁移单向：一旦第二个账号产生数据，回滚到旧版本不再安全；升级前备份 Durable Object。

### 13.8 代码落点

```text
worker/accounts.ts          账号类型、用户名/密码/显示名校验
worker/auth.ts              每账号密码哈希、会话签发与校验
worker/drive-state.ts       accounts/invites/shares schema、账号与邀请管理、owner 维度私有入口
worker/private-catalog.ts   (ownerId, path, type) 目录索引、pending/cleanup
worker/webauthn.ts          按账号分区凭据、challenge 绑定账号
worker/shares.ts            按 owner 的分享创建/列表/撤销
worker/publish.ts           发布任务 ownerId 与源文件归属校验
worker/index.ts + routes/  /api/join、账号管理、?account= 解析、上传 token ownerId
web/src/pages/LoginPage.tsx / JoinPage.tsx / AccountPage.tsx / AdminUsersPage.tsx
web/src/account-scope.tsx   管理员跨账号浏览的 React 上下文
```

