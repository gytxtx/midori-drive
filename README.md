# 小绿网盘 · midori-drive

部署在 Cloudflare Workers 上的网盘，提供可匿名访问的公开区，以及每个登录用户各自独立的私有空间。

- **访客**：免登录浏览目录、搜索公开子目录中的文件名、网格/列表切换、图片/视频/音频/文本/Markdown/PDF 预览、Range 拖动播放、下载、复制直链。目录预览可切换上一项和下一项，文本预览支持 UTF-8、UTF-16 BOM 和 GB18030，CSV 可切换表格和原文。
- **成员**：使用用户名和密码或通行密钥登录，拥有独立的私有空间，可以上传、建目录、移动、删除自己的文件，管理自己的分享和通行密钥。看不到其他成员的文件。
- **管理员**：创建一次性邀请链接、禁用/启用账号、重置密码、调整角色、清除通行密钥；可以通过账号切换器进入任意成员的空间帮助整理文件。管理员自己的私有空间与其他成员隔离。
- **分享**：每位登录用户都可以为自己的私有文件创建免登录链接，可选密码保护，管理页显示成功打开的次数。有效期可选 1、7 或 30 天，默认 7 天。链接绑定文件版本，支持逐条撤销，同一版本在私有目录内移动后链接仍有效。管理员可以看到并撤销全部成员的分享。
- **发布**：管理员选择公开目录和文件名，把自己的私有文件复制到公开区。任务在后台运行，支持查看进度和重试复制失败的任务。
- **隔离**：公开区挂载 `saibamidori/public/`。每个账号的私有文件写入专用桶 `midori-drive-private`，对象键为 `uploads/<账号>/<目录>/<文件名>`；逻辑上账号之间互不可见，管理员可通过 `?account=<id>` 显式进入某个账号的空间。
- **多存储**：存储拆成「存储后端 + 挂载」。默认挂载名为 `r2`（公开 `public/`、私有 `uploads/`），逻辑路径为 `/r2/...` 与 `/private/r2/...`；可在 `/admin/storage` 添加 S3 兼容后端与更多挂载。挂载是逻辑视图，对象键不会因为加挂载而移动。
- **挂载状态**：卸载后文件、分享元数据和分享下载都立即不可访问；`writable=false` 的挂载不能上传、建目录、移动、删除或作为发布目标。删除后端前必须卸载其挂载，删除时会清理私有索引但保留桶内对象。
- **凭证**：S3 access key 用 `STORAGE_SECRET` 派生的 AES-GCM 密钥加密后存进 Durable Object；管理接口只返回“是否已保存”，永不回显密钥。有挂载引用时不能修改后端连接配置，只允许改名称、凭证和签名开关。
- **限流**：按 IP 的精确滑动窗口（Durable Object，16 分片），平台 Rate Limiting binding 仅作降级兜底。

线上地址：`https://pan.saibamidori.com`

> 架构说明见 [ARCHITECTURE.md](./ARCHITECTURE.md)，已知问题与修复状态见 [ISSUES.md](./ISSUES.md)。

## 架构

```
浏览器 ──► pan.saibamidori.com (Worker: midori-drive)
              ├─ 静态 SPA（React + MUI，M3 主题；assets 不计费）
              ├─ /api/*  ─► 鉴权 / 列目录 / 上传编排 / 限流
              ├─ /file/* ─► 流式读取公开文件（Range → 206）
              └─ /api/private/* 与 /api/share/* ─► 校验权限后流式读取私有桶

绑定：
  BUCKET         R2      saibamidori（public/）
  PRIVATE_BUCKET R2      midori-drive-private（uploads/<username>/）
  AUTH           KV      通行密钥公钥凭据
  LIMITER        DO      按 IP 的滑动窗口
  DRIVE_STATE    DO      账号、可吊销会话、共享目录索引和分享记录
  PUBLISH_QUEUE  DO      持久化发布队列和分片进度
  ASSETS   Assets  dist/（SPA）
  RL_*     Rate Limit  降级兜底
  STORAGE_SECRET  secret  加密 S3 凭证
```

- 会话使用 7 天有效的签名 Cookie 和服务端会话记录。每个会话绑定固定账号 ID，登出删除本次会话。密码变更或禁用账号只吊销该账号的会话。由上一版签发的、仍有效的管理员会话可继续使用。
- 每个账号拥有独立的一棵私有目录树。权限模型为 `administrator` / `member`：成员在自己的空间内可读、上传、管理文件并创建分享；发布到公开区、写入公开区、账号管理和存储管理仅限管理员。
- 私有目录索引以 `(ownerId, 路径)` 为唯一键，把界面路径对应到该账号的 R2 对象。比如 admin 的 `r2/资料/合同.pdf` 对应 `uploads/admin/资料/合同.pdf`，其他账号可以有同名路径而互不影响。空目录也能浏览。
- 同一账号的同一路径只有一份当前文件。确认覆盖后，当前版本写入该账号的前缀，旧分享链接随版本失效。
- 移动只更新目录索引和匹配的分享记录。已有对象继续保存在原来的对象键下；重新上传到已释放的旧路径时，如果该对象键仍属于已移动的文件，新文件使用独立的对象键。
- 旧 `files/` 下的对象保留在桶内。从 v2 起，网盘只读取私有目录索引中的文件，旧 `files/` 对象的旧分享链接不再可用。分享和发布记录保存创建者的账号 ID；分享记录同时保存所属账号，禁用账号后其分享立即不可访问，重新启用后恢复。
- 发布任务通过 Durable Object 告警唤醒。源与目标在同一 S3 后端且支持服务端复制时走 `CopyObject`，否则分片从源后端流式复制，全部写完后提交公开对象。S3 分片上传会转发已知的 `Content-Length`；若供应商拒绝 `UNSIGNED-PAYLOAD`，可在后端设置中开启“签名请求体”。
- 私有挂载以目录索引为唯一事实来源，不会扫描桶内已有对象；新增指向已有私有数据的挂载时目录为空，需要重新上传或另行导入。每个账号在每个挂载下都有独立的树，新账号创建时会补上根行，新增挂载后首次访问时懒创建。
- 上传分片走 Worker，每片 25 MiB，最多 10,000 片。

## 目录

```
shared/
  access.ts      角色和权限
worker/
  index.ts       路由、上传编排、限流挂载点
  auth.ts        每账号密码校验、会话、权限和同源校验
  accounts.ts    账号类型、用户名/密码/显示名校验和旧记录归属
  drive-state.ts 账号、邀请、会话、挂载/后端、私有目录索引与分享记录
  private-catalog.ts 共享目录、挂载维度对象定位和上传提交
  shares.ts      分享版本校验、元数据和读取
  publish.ts     持久化后台复制、服务端直拷和公开文件提交
  mounts.ts      存储后端/挂载模型、路径拆分与键前缀
  storage-runtime.ts 按挂载解析后端（S3 时解密凭证）
  backend-secrets.ts AES-GCM 凭证信封
  backends/      R2 与 S3 适配器（S3 含 SigV4 / XML / ListV2 / CopyObject）
  webauthn.ts    CBOR + 断言校验（ES256 / RS256 / Ed25519）
  r2.ts          列目录、Range、分片、mkdir、删除、统计（后端无关）
  limiter.ts     Durable Object 滑动窗口
  ratelimit.ts   DO + 本地窗口 + binding 兜底
  paths.ts       前缀隔离、路径规范化与路径校验
web/
  src/pages/     公开与私有浏览、管理员登录、存储管理、分享页、分享管理和发布任务
  src/components/ 卡片/列表、面包屑、预览、上传、README、通行密钥
  src/m3.ts      Material 3 角色值（seed #3daa6a）
  src/theme.ts   MUI 主题映射
scripts/
  gen-theme.mjs        重新生成 M3 配色
  make-secrets.mjs     生成管理员密码 / 哈希 / 会话与存储密钥
  backend-selftest.mjs 存储后端契约测试
  s3-selftest.mjs      S3 适配器假端点测试
  webauthn-selftest.mjs  WebAuthn 离线自测
```

## 本地开发

```bash
npm install
cp .dev.vars.example .dev.vars   # 或运行 node scripts/make-secrets.mjs
npm run build                     # 生成 dist/
npm run dev                       # wrangler dev（:8787，本地模拟 R2/KV/DO）
npm run dev:web                   # Vite（:5173，/api 与 /file 代理到 8787）
```

本地开发使用两个模拟 R2 桶、模拟 KV 和 Durable Objects。`wrangler.jsonc` 的 `ALLOWED_ORIGINS` 已包含 `http://127.0.0.1:8787` 与 `http://localhost:5173`；换端口时同步修改该变量。

## 部署

上线前创建专用私有桶，并在 R2 控制台确认该桶的公开访问为关闭状态。部署会应用 `wrangler.jsonc` 的 `v2` 迁移，创建会话、分享和发布队列所需的 Durable Objects。

```bash
npx wrangler r2 bucket create midori-drive-private

# 1. 首次：创建 KV（已创建则跳过）
npx wrangler kv namespace create AUTH
#    把返回的 id 写进 wrangler.jsonc 的 kv_namespaces

# 2. 生成密码与密钥（会写 .dev.vars 并打印一次密码）
node scripts/make-secrets.mjs

# 3. 构建并部署
npm run deploy

# 4. 写入 secrets
npx wrangler secret put ADMIN_PASSWORD_HASH
npx wrangler secret put SESSION_SECRET
npx wrangler secret put STORAGE_SECRET
```

自定义域名已在 `wrangler.jsonc` 的 `routes` 中声明（`pan.saibamidori.com`，`custom_domain: true`）；Cloudflare 会自动创建 DNS 记录和证书，不需要 DNS 权限。

### 关键配置

| 名称 | 类型 | 值 |
|---|---|---|
| `BUCKET_PREFIX` | var | `public/` |
| `ADMIN_USERNAME` | var | `admin`；仅用于首次启动创建引导管理员，之后以账号表为准 |
| `ALLOWED_ORIGINS` | var | `https://pan.saibamidori.com`（本地开发再加 `http://127.0.0.1:8787`、`http://localhost:5173`） |
| `ADMIN_PASSWORD_HASH` | secret | `pbkdf2-sha256:10000:<salt>:<hash>`；仅用于首次启动写入引导管理员 |
| `SESSION_SECRET` | secret | 64 位 hex |
| `STORAGE_SECRET` | secret | 64 位 hex；轮换后需重新录入所有 S3 凭证 |

> 密码是 32 位随机字符串（约 190 bit 熵），迭代数 10k 足够，且稳稳落在 Workers 免费套餐 10 ms CPU 预算内。
>
> 首次启动会用 `ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH` 创建引导管理员。之后账号、密码、通行密钥和邀请都以 `DRIVE_STATE` 为准；修改 env secret 不会改变已存在账号的密码，也不会让旧会话失效。忘记引导管理员密码时，用另一个管理员在 `/admin/users` 重置，或直接修改 Durable Object 中的数据。

## 限流

| 面 | 阈值 | 实现 |
|---|---|---|
| 列目录 / 统计 / README | 60 / 60 s / IP | Durable Object |
| 完整下载（无 Range） | 20 / 60 s / IP | Durable Object |
| Range 播放（视频拖动） | 120 / 60 s / IP | Durable Object |
| 文件名搜索 | 20 / 60 s / IP | Durable Object |
| 上传初始化 | 60 / 60 s / IP | Durable Object |
| 登录 / 通行密钥 | 5 / 60 s / IP | Durable Object |
| 解锁受保护分享 | 5 / 60 s / IP / 链接，且 20 / 60 s / IP | Durable Object |

- 超限返回 `429` + `Retry-After: 60`。
- Durable Object 调用失败时退回平台 Rate Limiting binding（按机房、近似、允许突发）。
- 分片上传本身不按请求计数，靠会话 + HMAC 签名 token 保护，避免大文件被误伤。
- 管理员与访客共用同一套 IP 限额；管理员大量拖动视频时可能被 120/min 限制。

## 安全

- 路径规范化拒绝 `..`、反斜杠和控制字符。公开与私有请求分别解析到各自的桶和前缀。
- 每个私有请求先校验有效会话，再解析所属账号；成员只能使用自己的账号 ID，管理员可以通过 `?account=<id>` 显式访问其他账号的空间。目录索引、上传 token 和分享记录都绑定 `ownerId`。
- 私有目录和文件请求逐次检查分享记录、所属账号状态、有效期、当前对象键和对象版本。私有和分享文件响应禁止缓存，包括预览、HEAD 和 Range。
- 写操作校验 `Origin` 必须命中 `ALLOWED_ORIGINS`（防 CSRF）。
- 会话 cookie：`HttpOnly; Secure; SameSite=Lax`，HMAC-SHA256 签名。会话记录绑定账号，禁用账号或重置密码只吊销该账号的会话。
- 上传 token：HMAC 签名 `{key, uploadId, accountId, ownerId, exp}`，6 小时有效，服务端不存状态。
- 邀请链接：随机 24 字节，只在创建时显示一次；数据库只存 SHA-256 哈希，一次性、7 天有效、可撤销。兑换接口校验同源并按 IP 限流。
- 通行密钥：`attestation: none`，校验 `clientDataJSON`、`rpIdHash`、UP flag、签名、`signCount`；凭据绑定账号，challenge 放签名 cookie（5 分钟、一次性）并绑定账号。
- 响应头：CSP、HSTS、`nosniff`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`。静态资源通过 `web/public/_headers` 下发，`/file/*` 允许同源 iframe（PDF 预览）。

## 运维

- 回滚：`npx wrangler deployments list` → `npx wrangler rollback <version-id>`。多用户迁移是单向的；一旦第二个账号产生数据，回滚到旧版本不再安全，升级前请备份 Durable Object。
- 日志：`npx wrangler tail`。
- 改配色：编辑 `scripts/gen-theme.mjs` 的 `SEED` → `npm run gen:theme` → 把值同步进 `web/src/m3.ts`。
- 改密码：登录后打开 `/account`；管理员也可以在 `/admin/users` 为成员生成一次性临时密码。`ADMIN_PASSWORD_HASH` 只影响首次引导，不再用于已存在账号。
- 为 `saibamidori` 与 `midori-drive-private` 两个 R2 桶配置“中止未完成的分片上传”生命周期规则，避免关闭页面后残留分片。
- 每天 03:00 UTC 的 Cron 会清理过期会话/分享、30 天前的发布任务和空收藏记录。
- 重建通行密钥：管理页删除后重新添加；**通行密钥绑定域名**，换域名必须重新注册。

## 已知限制

- 目录统计最多扫描 20,000 个对象，超出会显示「部分」。
- 单目录一次列 500 项，更多用「加载更多」。
- 公开区搜索单次最多读取 5 页 R2 对象，返回最多 150 个匹配文件。页面会标明结果是否因上限截断。
- 文件夹上传根据所选文件的相对路径恢复目录结构。空文件夹不会出现在文件选择结果中。上传的文件必须大于 0 字节。
- 每个账号有独立的私有空间；不设硬性存储配额，只在界面显示用量。
- 账号之间不支持目录级共享或 ACL；跨用户协作通过管理员进入对方空间或成员自行创建分享链接完成。
- 不提供账号硬删除，只能禁用；禁用后文件和分享记录保留，重新启用即可恢复。
- 分享范围为单个私有文件，不支持目录分享。
- 公开文件可通过删除下架。已有公开文件响应可缓存 5 分钟，目录统计缓存 10 分钟；覆盖或下架后缓存内容仍可用到缓存到期。
- 浏览器不支持 WebAuthn 时只能密码登录。
- Cloudflare 自动注入的 Web Analytics beacons 被 CSP 拦截（不影响站点功能；需要访问统计可直接看 Cloudflare 后台）。

## 验收清单

```bash
# 匿名列表
curl -s https://pan.saibamidori.com/api/list?path=

# Range 206
curl -s -o /dev/null -D - -H 'Range: bytes=0-1023' \
  'https://pan.saibamidori.com/file/Enter%20The%20Nyangeon/Android/Enter%20The%20Nyangeon%20v%200.3.3.4.apk'

# 隔离
curl -s -o /dev/null -w '%{http_code}\n' https://pan.saibamidori.com/file/uploads/1/x.txt   # 404
curl -s -o /dev/null -w '%{http_code}\n' 'https://pan.saibamidori.com/api/list?path=../uploads'  # 400

# 未登录写操作
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://pan.saibamidori.com/api/upload/init \
  -H 'Origin: https://pan.saibamidori.com' -H 'content-type: application/json' \
  -d '{"path":"","name":"x","size":1}'   # 401
```

### 公私访问验收

- 未登录时，私有列表、大小、README、文件 HEAD 和 Range 均返回 401。
- 管理员在 `/admin/users` 创建邀请链接，用无会话窗口打开 `/join?code=...` 创建成员账号；再次打开同一链接应提示无效。
- 成员登录后只能看到自己的空间；用管理员会话在 `/api/private/list?account=<成员 id>` 可以看到成员的文件，成员请求 `?account=owner` 应返回 403。
- 登录后在自己的空间上传文件，再用无会话窗口打开分享链接，确认可以预览和下载。为同一文件创建两条链接，撤销其中一条，确认另一条仍有效。覆盖私有文件后，再访问旧链接应得到「链接不可用」。
- 管理员在 `/admin/users` 禁用成员账号：该成员的会话立即失效、分享链接不可访问；重新启用后恢复。
- 发布一个大于 25 MiB 的私有文件到公开区。确认发布任务显示进度，完成后可以用公开直链下载，私有区仍有原文件。同名发布需要显式确认覆盖。
- 从两个独立浏览器会话分别登录，在其中一个退出。确认退出的会话无法读取私有文件，另一个会话仍可访问。

`npm run test:drive` 在本地模拟环境检查公私隔离、账号与邀请、跨账号隔离、管理员参数访问、按账号归档、权限、分享归属、旧分享失效和分片发布。

WebAuthn 服务端逻辑可离线验证：`npm run test:webauthn`（注册、断言、篡改签名、计数器重放）。
