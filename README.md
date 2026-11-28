# 小绿网盘 · midori-drive

部署在 Cloudflare Workers 上的公开文件站，直接挂现有 R2 桶 `saibamidori` 的 `public/` 前缀。

- **访客**：免登录浏览目录、当前目录搜索、网格/列表切换、图片/视频/音频/文本/Markdown/PDF 预览、Range 拖动播放、下载、复制直链。
- **管理员**：密码 + 可选 WebAuthn/FIDO2 通行密钥登录；拖拽/多选上传（25 MB 分片、刷新后续传、同名覆盖确认）、新建文件夹、删除文件。
- **隔离**：代码只允许访问 `public/`；同一个桶里的 `uploads/`（现有图床数据）永远不可见。
- **限流**：按 IP 的精确滑动窗口（Durable Object，16 分片），平台 Rate Limiting binding 仅作降级兜底。

线上地址：`https://pan.saibamidori.com`

## 架构

```
浏览器 ──► pan.saibamidori.com (Worker: midori-drive)
              ├─ 静态 SPA（React + MUI，M3 主题；assets 不计费）
              ├─ /api/*  ─► 鉴权 / 列目录 / 上传编排 / 限流
              └─ /file/* ─► R2 binding 流式读取（Range → 206）

绑定：
  BUCKET   R2      saibamidori（只读写 public/ 前缀）
  AUTH     KV      通行密钥公钥凭据
  LIMITER  DO      RateLimiter（按 IP 的滑动窗口）
  ASSETS   Assets  dist/（SPA）
  RL_*     Rate Limit  降级兜底
```

- 不建 D1，不建 R2 S3 Token。
- 会话是无状态 HMAC cookie（7 天），登出仅清 cookie。
- 上传分片走 Worker（25 MiB/片），不受 100 MB 请求体上限影响。

## 目录

```
worker/
  index.ts       路由、上传编排、限流挂载点
  auth.ts        密码校验、会话 cookie、同源校验
  webauthn.ts    CBOR + 断言校验（ES256 / RS256 / Ed25519）
  r2.ts          列目录、Range、分片、mkdir、删除、统计
  limiter.ts     Durable Object 滑动窗口
  ratelimit.ts   DO + 本地窗口 + binding 兜底
  paths.ts       前缀隔离 / 路径规范化 / 防穿越
web/
  src/pages/     BrowsePage / AdminPage
  src/components/ 卡片、表格、面包屑、预览、上传、README、通行密钥
  src/m3.ts      Material 3 角色值（seed #3daa6a）
  src/theme.ts   MUI 主题映射
scripts/
  gen-theme.mjs        重新生成 M3 配色
  make-secrets.mjs     生成管理员密码 / 哈希 / 会话密钥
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

本地 R2 是模拟的，不会读取线上桶。要连真实桶请直接部署。

## 部署

```bash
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
```

自定义域名已在 `wrangler.jsonc` 的 `routes` 中声明（`pan.saibamidori.com`，`custom_domain: true`）；Cloudflare 会自动创建 DNS 记录和证书，不需要 DNS 权限。

### 关键配置

| 名称 | 类型 | 值 |
|---|---|---|
| `BUCKET_PREFIX` | var | `public/` |
| `ADMIN_USERNAME` | var | `admin` |
| `ALLOWED_ORIGINS` | var | `https://pan.saibamidori.com`（本地开发再加 `http://127.0.0.1:8787`、`http://localhost:5173`） |
| `ADMIN_PASSWORD_HASH` | secret | `pbkdf2-sha256:10000:<salt>:<hash>` |
| `SESSION_SECRET` | secret | 64 位 hex |

> 密码是 32 位随机字符串（约 190 bit 熵），迭代数 10k 足够，且稳稳落在 Workers 免费套餐 10 ms CPU 预算内。

## 限流

| 面 | 阈值 | 实现 |
|---|---|---|
| 列目录 / 统计 / README | 60 / 60 s / IP | Durable Object |
| 完整下载（无 Range） | 20 / 60 s / IP | Durable Object |
| Range 播放（视频拖动） | 120 / 60 s / IP | Durable Object |
| 上传初始化 | 5 / 60 s / IP | Durable Object |
| 登录 / 通行密钥 | 5 / 60 s / IP | Durable Object |

- 超限返回 `429` + `Retry-After: 60`。
- Durable Object 调用失败时退回平台 Rate Limiting binding（按机房、近似、允许突发）。
- 分片上传本身不按请求计数，靠会话 + HMAC 签名 token 保护，避免大文件被误伤。
- `ADMIN` 与访客共用同一套 IP 限额；管理员大量拖动视频时可能被 120/min 限制。

## 安全

- 路径规范化拒绝 `..`、反斜杠、控制字符；所有 key 强制 `public/` 前缀。
- `uploads/` 不在挂载范围内，直链返回 404。
- 写操作校验 `Origin` 必须命中 `ALLOWED_ORIGINS`（防 CSRF）。
- 会话 cookie：`HttpOnly; Secure; SameSite=Lax`，HMAC-SHA256 签名。
- 上传 token：HMAC 签名 `{key, uploadId, exp}`，6 小时有效，服务端不存状态。
- 通行密钥：`attestation: none`，校验 `clientDataJSON`、`rpIdHash`、UP flag、签名、`signCount`；challenge 放签名 cookie（5 分钟、一次性），不落库。
- 响应头：CSP、HSTS、`nosniff`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`。静态资源通过 `web/public/_headers` 下发，`/file/*` 允许同源 iframe（PDF 预览）。

## 运维

- 回滚：`npx wrangler deployments list` → `npx wrangler rollback <version-id>`。
- 日志：`npx wrangler tail`。
- 改配色：编辑 `scripts/gen-theme.mjs` 的 `SEED` → `npm run gen:theme` → 把值同步进 `web/src/m3.ts`。
- 改密码：重新运行 `make-secrets.mjs` → 更新 `ADMIN_PASSWORD_HASH` secret。
- 重建通行密钥：管理页删除后重新添加；**通行密钥绑定域名**，换域名必须重新注册。

## 已知限制

- 会话无服务端吊销，登出只清 cookie；泄露的 cookie 在 7 天内仍有效。
- 目录统计最多扫描 20,000 个对象，超出会显示「部分」。
- 单目录一次列 500 项，更多用「加载更多」。
- 不支持分享链接、多用户、重命名/移动、在线解压、PWA。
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

WebAuthn 服务端逻辑可离线验证：`npm run test:webauthn`（注册、断言、篡改签名、计数器重放）。
