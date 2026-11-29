# 测试规范（Testing）

> 适用于 `tests/**`、`scripts/*-selftest.mjs` 与 CI。新增测试前先读本文。

## 1. 分层

| 层 | 位置 | 运行环境 | 用途 |
|---|---|---|---|
| 单元测试 | `tests/unit/**` | Node（Vitest） | 纯函数、编解码、校验、签名/XML、前端纯逻辑 |
| 契约/集成 | `tests/integration/**` | Node + Miniflare / 假 S3 | R2/S3 适配器契约、drive 全链路（认证、账号、目录、分享、发布、上传、浏览） |
| 前端组件 | `tests/web/**` | jsdom + Testing Library | 页面/对话框/上传队列/权限路由 |
| 旧自测脚本 | `scripts/*-selftest.mjs` | `node --test` / `node` | 兼容入口，待逐步被 `tests/**` 取代 |
| E2E | 暂不启用 | Playwright | 真实浏览器冒烟（后续独立排期） |

## 2. 命令

```bash
npm run test:unit          # tests/unit
npm run test:integration   # tests/integration
npm run test:web           # tests/web（jsdom）
npm test                   # 一次运行 unit、integration、web，再运行旧脚本
npm run test:coverage      # 仅 unit/integration 的覆盖率
npm run check              # worker + web + 两套测试 tsconfig
```

CI（`.github/workflows/ci.yml`）依次执行：`npm ci` → `npm run lint` → `npm run format:check` → `npm run check` → `npm test` → `npm run build`。

三个 Vitest 项目共用 `vitest.config.ts`。`unit` 和 `integration` 使用 Node，`web` 单独使用 jsdom 与 Testing Library 的初始化脚本。

## 3. 目录

```text
tests/
  helpers/
    bundle.ts       # esbuild 打包/导入 Worker 模块
    miniflare.ts    # 统一 Miniflare 初始化（KV/R2/DO/SQLite）
    s3.ts           # 假 S3 端点：请求记录/reset/XML
    drive.ts        # drive 全链路 harness（/__test/*、DriveState 子类、上传/轮询 helper）
  unit/
    shared/         # access / browse
    worker/         # paths / accounts / http / crypto / mounts / r2 / limiter / backend-secrets / backends/types / s3/{signing,xml} / webauthn / ratelimit
    web/            # util / preview-text / errors / passkeys / session / folder-upload
  integration/
    backends/       # r2-contract / s3/adapter
    drive/          # auth / accounts / catalog（其余域待迁移）
  web/
    setup.ts        # jest-dom、matchMedia、ResizeObserver、scrollTo
```

## 4. 约定

### 4.1 单元测试

- 使用显式导入：`import { describe, it, expect } from 'vitest'`，不要依赖 globals。
- 不访问网络、不写磁盘、不依赖真实时间；需要时间/随机数时用 `vi.useFakeTimers` 或注入参数。
- 覆盖正常路径 + 边界/异常：路径穿越、控制字符、超长 key、Range 越界、CSV 引号/换行、BOM/GB18030、XML DTD/ENTITY。
- 测试暴露的行为差异以**源码实际行为**为准写断言，并在 PR/提交说明中标注可疑点；不要为了测试改源码。

### 4.2 集成测试

- 每个测试文件独立创建自己的 Miniflare 实例并 seed 所需挂载/账号；**不要依赖其他文件的执行顺序**。
- 通过 `tests/helpers/drive.ts` 的 `createDrive()` 获取 `request/login/upload/...`；不要复制一套脚手架。
- S3 测试使用 `S3Client({ fetch, now })` 注入假端点，不要替换 `globalThis.fetch`；必须替换时在 `afterEach` 恢复。
- 断言 HTTP 状态码 + 错误 `code` + 关键 `message`；不要只断言 200/500。
- 大文件测试（≥25 MiB）成本高，集中放在发布/上传用例，避免每个文件重复。

### 4.3 前端测试

- 使用 Testing Library 的 role/label/text 查询；`data-testid` 仅用于无法用语义定位的场景。
- 需要 `matchMedia`/`ResizeObserver`/`scrollTo` 时由 `tests/web/setup.ts` 统一提供。
- 上传重试等定时逻辑用 `vi.useFakeTimers()`，不要在测试里真实等待 61 秒。
- 路由测试直接渲染 `PermissionRoute`/页面，mock `api` 与 `session`，不要起真实 Worker。

## 5. 当前覆盖与缺口

已覆盖：
- 纯函数：路径/账号/Cookie/加密信封/Range/MIME/挂载路径/SigV4/XML/CSV/文本解码/权限矩阵。
- 契约：R2 全操作、S3 14 组请求形状与错误。
- drive：登录/会话/登出/畸形 Cookie/WebAuthn challenge、邀请/账号隔离/角色/禁用/配额、空目录/移动/跨挂载/同名冲突/根挂载/重命名、Origin 负向、429 + `Retry-After`。
- WebAuthn：注册、断言、篡改、畸形 DER、计数器重放。
- 前端组件：`EmptyState` / `ConfirmDialog` / `CopyField` / `useCopyToClipboard` / `LoginPage` / `SharePage`（6 文件 / 28 用例）。

待迁移（仍在 `scripts/drive-selftest.mjs`）：
- storage：空白存储、升级保留、密钥加密、后端锁定/级联、前缀切换。
- shares：过期/撤销/口令分享/移动保留链接。
- uploads：跨账号 token、multipart 幂等、时效。
- publish：原子发布、队列竞态。
- browse：公共搜索、分页扫描、旧 `files` 前缀、folder shortcuts、文件/目录同名冲突、legacy passkey 迁移。

前端组件测试已有首批 6 文件 / 28 用例（通用 UI、剪贴板 hook、登录页、分享页）；预览对话框交互、上传队列状态机、权限路由、Storage/AdminUsers 页面级集成尚未覆盖。

## 6. 新增用例检查清单

- [ ] 选了正确的层（纯函数 → unit；跨 DO/R2/S3 → integration；DOM → web）。
- [ ] 文件命名 `*.test.ts` / `*.test.tsx`，放在对应目录。
- [ ] 使用共享 helper，没有复制 Miniflare/esbuild 脚手架。
- [ ] 断言了状态码、错误 code 与关键副作用。
- [ ] 测试独立、可并行、无顺序依赖。
- [ ] `npm run check`、对应 `test:*`、`npm test` 通过。
