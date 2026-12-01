# 小绿网盘（midori-drive）

小绿网盘是一套部署在 Cloudflare Workers 上的自托管网盘，支持原生 R2 和 S3 兼容存储。公开区供访客浏览和下载，登录用户各有独立的私有空间，可将文件或文件夹通过只读链接分享给访客。

[项目站点](https://pan.saibamidori.com)

## 功能

| 角色 | 可以做什么 |
| --- | --- |
| 访客 | 浏览和搜索公开文件，预览图片、音视频、PDF、Markdown 和文本，下载文件或复制公开直链。 |
| 成员 | 通过邀请加入，用密码或通行密钥登录，上传文件和文件夹，在同一挂载内移动或重命名文件和文件夹，删除文件、收藏目录，并管理自己的分享。 |
| 管理员 | 管理邀请、账号、角色和容量限额，访问成员空间，配置存储后端与挂载，并把私有文件复制到公开区。 |

- **公开区**：匿名可读。目录可以来自任意一个已挂载的公开存储；根挂载直接显示在空间首页。
- **私有空间**：每个账号一棵独立的目录树，对象键带账号前缀，索引按 `ownerId` 隔离。管理员可以用 `?account=<id>` 查看任意账号的空间。
- **上传**：25 MiB 分片、单文件最多 10,000 片（约 244 GiB），创建后 6 小时内可续传；同一文件重复入队会被去重。取消/失败/过期的 multipart 会分批 abort，失败项进入持久化重试队列。
- **分享**：私有文件和文件夹可创建只读外链，支持密码、1/7/30 天有效期和撤销。
- **回收站**：私有文件删除后保留 30 天，可恢复或手动清空。恢复时如遇重名，可在同一挂载内换目录或改名。
- **发布**：把私有文件后台复制到公开区，支持进度、失败重试和同后端服务端直拷。
- **认证**：密码使用 PBKDF2-SHA256（新哈希 100,000 次迭代，旧哈希在成功登录后自动升级），通行密钥按账号分区，会话 7 天且可由服务端吊销。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 边缘运行时 | Cloudflare Workers（TypeScript） |
| 前端 | React 19 + React Router 7 + MUI 9 + Vite 8 |
| 设计系统 | Material 3 颜色角色（seed `#3daa6a`），映射到 MUI 主题 |
| 存储 | R2、S3 兼容后端；KV 保存通行密钥；3 个 Durable Object 保存元数据 |
| 文档/预览 | `marked` + `DOMPurify`；PDF/图片/音视频使用浏览器原生能力 |
| 测试 | Vitest + Miniflare + Testing Library，另有 Node 自测脚本 |

项目不使用 D1：账号、会话、分享、目录索引和发布任务都保存在 Durable Object 的 SQLite 中。

## 本地开发

需要 Node.js `^22.22.2`、`^24.15.0` 或 `>=26`。CI 使用 Node.js 22。

```bash
git clone https://github.com/gytxtx/midori-drive.git
cd midori-drive
npm ci
node scripts/make-secrets.mjs
npm run build
npm run dev -- --infer-origin-from-routes=false
```

打开 <http://127.0.0.1:8787>，用脚本输出的 `username` 和 `password` 登录。Wrangler 在本地模拟 R2、KV 和 Durable Objects。新实例需要在管理界面添加后端并创建挂载，才能上传和浏览文件。

`--infer-origin-from-routes=false` 让 Worker 收到浏览器的本地请求来源，避免 Wrangler 按部署域名改写来源后触发登录和写操作的校验。详见 [Wrangler 本地开发命令](https://developers.cloudflare.com/workers/wrangler/commands/workers/#dev)。

`make-secrets.mjs` 会写入并覆盖 `.dev.vars`，同时打印管理员明文密码、`SESSION_SECRET` 和 `STORAGE_SECRET`。脚本使用与运行时一致的 100,000 次 PBKDF2 迭代；旧实例的兼容哈希会在首次成功登录后自动升级。引导密码只在创建管理员账号时写入，之后请在「账号」页面改密。若管理员仍使用旧版或超限迭代次数的哈希，可重新生成受支持的 `ADMIN_PASSWORD_HASH`；管理员用引导密码首次登录后，数据库哈希会迁移为 100,000 次。

开发前端时，保持 Worker 运行，在另一个终端执行：

```bash
npm run dev:web
```

然后访问 <http://localhost:5173>。Vite 会把 `/api` 和 `/file` 请求代理到 8787 端口。更换地址或端口时，同步修改 `.dev.vars` 的 `ALLOWED_ORIGINS`；更换 Worker 端口时，再修改 [Vite 代理配置](./vite.config.ts)。

如果环境限制 IPv6 回环访问，可将 `http://127.0.0.1:5173` 加入 `.dev.vars` 的 `ALLOWED_ORIGINS` 后重启 Worker，再用 `npm run dev:web -- --host 127.0.0.1` 启动 Vite 并访问该地址。

## 部署到 Cloudflare

### 准备资源和配置

首次部署需要登录 Cloudflare，并创建用于保存通行密钥凭据的 KV 命名空间。已有命名空间时可直接使用其 ID。

```bash
npx wrangler login
npx wrangler kv namespace create AUTH
```

编辑 [wrangler.jsonc](./wrangler.jsonc)，把仓库附带的站点配置替换为自己的配置。

| 配置项 | 如何设置 |
| --- | --- |
| `routes` | 将自定义域名替换为自己账号下 Cloudflare 区域中的域名，保留 `custom_domain: true`。 |
| `vars.ALLOWED_ORIGINS` | 填入站点完整来源，例如 `https://drive.example.com`。多个来源用逗号分隔，所有写操作都会校验来源。 |
| `vars.SITE_NAME`、`vars.ADMIN_USERNAME` | 设定站点名称和首次引导时的管理员用户名。 |
| `kv_namespaces` | 将 `AUTH` 的 `id` 替换为自己的 KV 命名空间 ID。 |
| `r2_buckets` | 使用原生 R2 时，先创建要使用的桶，再设定 `bucket_name`。`BUCKET` 用于公开区，`PRIVATE_BUCKET` 用于私有区。按需移除未使用的绑定。私有桶应关闭 R2 的公开访问。 |
| `durable_objects` / `migrations` | 保留 `LIMITER`、`DRIVE_STATE`、`PUBLISH_QUEUE` 及其迁移。Wrangler 在部署时应用迁移。 |
| `ratelimits` | 保留 `RL_LIST`、`RL_DOWNLOAD`、`RL_RANGE`、`RL_UPLOAD`、`RL_LOGIN`；平台限流在 Durable Object 限流不可用时兜底。 |
| `triggers.crons` | 保留每日 03:00 UTC 的清理任务。 |

`Env` 类型在 [`worker/types.ts`](./worker/types.ts) 中手写维护，项目不使用 `wrangler types` 生成；修改绑定或 `vars` 后请手动同步该文件。这些配置项的语法见 [Cloudflare 自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)、[KV 绑定](https://developers.cloudflare.com/kv/concepts/kv-bindings/) 和 [R2 绑定](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) 文档。

### 设置密钥并发布

在准备部署的检出目录中运行 `node scripts/make-secrets.mjs`，为生产环境生成独立凭证。脚本会覆盖该目录的 `.dev.vars`；需要保留本地开发配置时，可在另一个检出目录中运行。保存脚本输出的管理员明文密码，并按下表将其余三项写入 Git 忽略的 `.tmp/deploy-secrets.json`，格式为键到字符串值的 JSON 对象。

| JSON 键 | 脚本输出字段 | 用途 |
| --- | --- | --- |
| `ADMIN_PASSWORD_HASH` | `verifier` | 初始化管理员的密码校验值；账号密码为空时作为 bootstrap 写入，也可在管理员使用旧版或超限哈希时用于登录迁移。 |
| `SESSION_SECRET` | `sessionSecret` | 签名会话、分享解锁 Cookie 和其他应用令牌。 |
| `STORAGE_SECRET` | `storageSecret` | 加密保存 S3 凭证。 |

首次部署时可随代码一起上传密钥。部署脚本会先构建前端，再发布 Worker。详见 [Cloudflare Workers 密钥文档](https://developers.cloudflare.com/workers/configuration/secrets/)。

```bash
npm run deploy -- --secrets-file .tmp/deploy-secrets.json
```

部署完成后，打开站点并用 `vars.ADMIN_USERNAME` 和生成的明文密码登录。已有实例更新时通常只需执行 `npm run deploy`。升级前应备份 Durable Object 数据，并沿用现有实例的绑定和密钥。

轮换注意事项：

- 轮换 `SESSION_SECRET` 会使现有登录会话、分享解锁 Cookie、旧版签名上传 token 和 WebAuthn challenge 失效。
- 轮换 `STORAGE_SECRET` 后，已保存的 S3 凭证无法解密，需要在「管理存储」中重新录入。
- 修改 `ADMIN_PASSWORD_HASH` 只在管理员账号的密码为空时生效；运行期改 env 不会改变已有密码，也不会吊销会话。
- 通行密钥绑定域名，迁移域名后需要重新注册。

## 配置存储和挂载

1. 管理员登录后打开「管理控制台 → 管理存储」（`/admin/storage`），点击「添加后端」。原生 R2 使用已配置的绑定；S3 兼容后端在此填写端点、桶和访问凭证。
2. 选择「挂载到私有区」或「挂载到公开区」。也可以先选择「仅添加后端」，再在对应区域点击「添加挂载」。挂载到公开区会让该前缀下的文件可被匿名读取。
3. 设置挂载名和桶内根前缀。挂载名填 `/` 时，文件直接出现在空间根目录；填写其他名称时，它会显示为一级目录。「根前缀」指定桶内位置，例如 `uploads/`。同一存储的挂载前缀须互不重叠。
4. 如果要纳入私有原生 R2 桶中已有的文件，在对应挂载旁点击「导入文件」并选择账号。导入会扫描该账号的对象前缀（例如 `uploads/admin/`），按页为可识别的文件补建目录索引；桶内对象保留原位。

公开区入口为 `/`，私有区入口为 `/private`。每个空间可以有一个根挂载和多个具名挂载。只读挂载禁止上传、建目录、移动和删除，也无法作为发布目标。卸载后，挂载内的文件、分享和快捷方式会暂停访问；恢复挂载后可继续访问仍有效的分享。卸载全部挂载、处理完未完成上传和回收站文件后，可以删除后端。删除后端时，仍在私有索引中的对象保留原位。

## 使用要点

### 大文件直连下载

在「管理控制台 → 管理存储 → 大文件直连下载」中，可分别开启私有区和分享直连，并设置最小文件大小和链接有效期。两项直连默认关闭，文件大小阈值默认 512 MiB，链接有效期默认 120 秒。

开启后，达到阈值的新上传文件使用独立的存储键。下载时 Worker 仍校验权限，通过后将浏览器重定向到预签名链接。已存在的普通存储键、预览、文件名与存储元数据不匹配的文件以及缺少签名凭证的请求，继续由 Worker 流式提供。分享撤销后立刻停止签发新链接，已签发的直链可能在到期前仍有效。

S3 兼容挂载使用已配置的凭证，以及浏览器可以访问的 HTTPS 端点。原生 R2 私有挂载需要添加可选的 Worker secret `R2_PRIVATE_DOWNLOAD_SIGNING`。其值为 JSON 字符串，包含 `endpoint`、`bucket`、`accessKeyId` 和 `secretAccessKey`。`endpoint` 使用 R2 的 S3 API 地址，`bucket` 必须对应 `PRIVATE_BUCKET`，凭证使用仅限该桶的对象读取权限。可通过 Cloudflare 控制台配置该 secret，或将字符串值加入现有的部署凭证文件。 [R2 凭证与预签名文档](https://developers.cloudflare.com/r2/api/s3/presigned-urls/#prerequisites)

### 账号、邀请和限额

- 管理员在 `/admin/users` 创建一次性邀请链接（7 天有效、可撤销），被邀请人通过 `/join?code=...` 设置用户名和密码。
- 用户名创建后不可修改；显示名可以修改。禁用账号只禁止登录并吊销会话，数据和分享保留。
- 管理员可以为账号设置容量限额，也可以重置密码。重置后会生成一次性临时密码并吊销该账号的全部会话；用临时密码登录后，服务端只允许访问改密、会话、登出和个人资料接口，必须先改密。
- 通行密钥按账号保存。同一凭据 ID 不能被另一个账号重复注册。

### 上传和续传

- 上传中断后，可在同一账号和目录重新选择原文件，从服务器已确认的分片继续上传。上传会话自创建起有效 6 小时。
- 在私有区移动或重命名文件夹后，原目录和新目录下已有的上传需要重新开始。其他目录的上传可以继续。
- 同一文件在队列中处于 `queued` / `uploading` 时重复拖入会被跳过，避免并发上传两份。
- 现有定时任务会分批终止过期的 multipart 上传；存储桶的未完成 multipart 生命周期规则可为旧版上传或服务中断提供兜底。

### 分享和发布

- 分享链接可设置密码，期限可选 1、7 或 30 天，默认 7 天，也可在「我的分享」撤销。单文件分享绑定创建时的文件版本，移动同一版本后链接仍可访问，覆盖或删除后旧链接失效。
- 在私有文件夹的「更多操作」中选择「分享文件夹」，访客可浏览子目录和下载当前文件。新增、移入或覆盖的内容也会出现在分享中。移动或重命名根文件夹后，链接仍可使用。移出的文件随即离开分享范围，删除后新建的同名文件夹需要重新分享。
- 分享的打开次数按「同一 IP + 同一分享」10 分钟内最多计一次，避免被脚本刷高。
- 发布任务在后台串行执行；源和目标在同一个 S3 后端且大小不超过 5 GiB 时优先服务端直拷，否则按 25 MiB 分片流式复制。

### 回收站与恢复

- 在私有区删除文件后，可从侧栏进入「回收站」。恢复默认使用原路径，原目录缺失时会补建。目标已有文件或目录时会拒绝恢复，可在原挂载中另选目录或改名。
- 回收站文件计入账号容量，直到永久清理完成。清空会立即停止恢复，并分批删除对象。未清理的对象由定时任务续做。
- 删除私有文件会撤销原先的分享，恢复后需要重新生成分享链接。公开区文件和空目录的删除仍直接生效。

## 验证和测试

部署后可用浏览器进行一次冒烟验证：先匿名打开公开区，再登录私有区上传文件，创建分享链接并用无痕窗口打开。若两个空间均已挂载，管理员还可将该文件发布到公开区，确认任务完成后匿名访客能下载。

```bash
npm run check              # Worker、前端及测试的 TypeScript 检查
npm run lint               # Biome 静态检查
npm run format:check       # Biome 格式检查
npm test                   # Vitest（unit/integration/web）+ Node 自测脚本
npm run build              # 构建前端
npm run deploy -- --dry-run # 构建前端并检查 Worker 打包
```

Vitest（unit/integration/web）和 Node 自测脚本当前全部通过。测试分层与覆盖见 [测试规范](./docs/testing.md)，当前未修复问题见 [ISSUES.md](./ISSUES.md)。

## 项目结构

| 路径 | 内容 |
| --- | --- |
| [`web/`](./web/) | React、Vite 和 Material UI 前端。 |
| [`worker/`](./worker/) | API、鉴权、文件传输、存储适配器、路由和 Durable Objects。 |
| [`shared/`](./shared/) | 前后端共用的权限与目录浏览类型。 |
| [`tests/`](./tests/) | Vitest 单元/集成/组件测试及 Miniflare、S3 假端点 helper。 |
| [`scripts/`](./scripts/) | 密钥、主题生成和兼容自测脚本。 |
| [`docs/`](./docs/) | 测试、界面、ADR（架构决策记录）和历史审查报告。 |

实现细节见 [架构说明](./ARCHITECTURE.md) 和 [术语表](./GLOSSARY.md)。开发约定见 [测试规范](./docs/testing.md) 和 [界面规范](./docs/ui-guidelines.md)。已知问题与修复记录见 [ISSUES.md](./ISSUES.md)。

## 许可证

[MIT](./LICENSE)
