# 测试规范（Testing）

> 适用于 `tests/**`、`scripts/*-selftest.mjs` 与 CI。新增测试前先读本文。
> 当前计数为 2026-11-29 工作区实测；架构说明见 [ARCHITECTURE.md](../ARCHITECTURE.md)，当前问题见 [ISSUES.md](../ISSUES.md)。

## 1. 分层

| 层 | 位置 | 运行环境 | 用途 |
|---|---|---|---|
| 单元测试 | `tests/unit/**` | Node（Vitest） | 纯函数、编解码、校验、签名/XML、前端纯逻辑 |
| 契约/集成 | `tests/integration/**` | Node + Miniflare / 假 S3 | R2/S3 适配器契约、drive 全链路（认证、账号、目录、分享、发布、上传、浏览） |
| 前端组件 | `tests/web/**` | jsdom + Testing Library | 页面/对话框/上传队列/权限路由 |
| 旧自测脚本 | `scripts/*-selftest.mjs` | `node --test` / `node` | 兼容入口，覆盖尚未迁出的 drive 存储域 |
| E2E | 暂不启用 | Playwright | 真实浏览器冒烟（后续独立排期） |

## 2. 命令

```bash
npm run test:unit          # tests/unit
npm run test:integration   # tests/integration
npm run test:web           # tests/web（jsdom）
npm test                   # Vitest 全部项目 + 旧自测脚本
npm run test:coverage      # 仅 unit/integration 的覆盖率
npm run check              # worker + web + 两套测试 tsconfig
```

CI（`.github/workflows/ci.yml`）依次执行：`npm ci` → `npm run lint` → `npm run format:check` → `npm run check` → `npm test` → `npm run build`。

三个 Vitest 项目共用 `vitest.config.ts`。`unit` 和 `integration` 使用 Node，`web` 单独使用 jsdom 与 Testing Library 的初始化脚本。

### 2.1 密码限流用例

`accounts.test.ts` 的「rate limits password changes by address and by account」会连续提交 15 次错误密码。密码哈希是 PBKDF2-SHA256 210,000 次迭代，因此该用例显式使用 30 秒超时；不要把它改回默认 5 秒，也不要通过降低迭代次数来提速。

## 3. 目录

```text
tests/
  helpers/
    bundle.ts          # esbuild 打包/导入 Worker 模块
    miniflare.ts       # 统一 Miniflare 初始化（KV/R2/DO/SQLite），兼容日期从 wrangler.jsonc 读取
    s3.ts              # 假 S3 端点：请求记录/reset/XML
    drive.ts           # Vitest 侧 drive harness（客户端 helper + 确定性队列推进）
    drive-test-worker.mjs # /__test/* 路由与 DriveState/PublishQueue 子类的唯一来源（两套 harness 共用）
    wrangler-config.ts # 解析 wrangler.jsonc
  unit/
    shared/            # access / browse
    worker/            # paths / accounts / http / crypto / mounts / r2 / limiter / backend-secrets /
                       # private-catalog / backends/types / s3/{signing,xml} / webauthn / ratelimit /
                       # wrangler-config
    web/               # util / preview-text / errors / passkeys / session / folder-upload
  integration/
    backends/          # r2-contract / s3/adapter
    drive/             # auth / accounts / catalog / catalog-maintenance / mount-cleanup /
                       # multipart-lifecycle / private-browse-cursor / public-search / publish /
                       # shares / uploads
  web/
    setup.ts           # jest-dom、matchMedia、ResizeObserver、scrollTo
    api.test.ts
    components/        # FileCard / FolderPicker / JoinPage / Layout / LoginPage / MkdirDialog /
                       # PreviewDialog / TopBar / UploadDock / UploadQueue
    hooks/             # useBrowseActions / useBrowseSelection / useBrowseStats / useCopyToClipboard
    pages/             # BrowsePage / SharePage
    ui/                # ConfirmDialog / CopyField / EmptyState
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
- 兼容日期从 `wrangler.jsonc` 读取，避免测试与部署运行时漂移。
- S3 测试使用 `S3Client({ fetch, now })` 注入假端点，不要替换 `globalThis.fetch`；必须替换时在 `afterEach` 恢复。
- 断言 HTTP 状态码 + 错误 `code` + 关键 `message`；不要只断言 200/500。
- 大文件测试（≥25 MiB）成本高，集中放在发布/上传用例，避免每个文件重复。
- 需要跨 DO 协作的用例，用 `drive.ts` 的 publish control / restart helper，不要在测试里 sleep 轮询。

### 4.3 前端测试

- 使用 Testing Library 的 role/label/text 查询；`data-testid` 仅用于无法用语义定位的场景。
- 需要 `matchMedia`/`ResizeObserver`/`scrollTo` 时由 `tests/web/setup.ts` 统一提供。
- 上传重试等定时逻辑用 `vi.useFakeTimers()`，不要在测试里真实等待 61 秒。
- 路由测试直接渲染 `PermissionRoute`/页面，mock `api` 与 `session`，不要起真实 Worker。
- Dialog 的可访问名称、错误字段关联和忙碌状态应纳入断言。

## 5. 当前覆盖与缺口

实测（2026-11-29）：

| 项目 | 文件 | 用例 | 结果 |
|---|---:|---:|---|
| unit | 23 | 244 | ✅ |
| integration | 14 | 71 | ✅ |
| web | 20 | 101 | ✅ |
| Vitest 串联 | 57 | 416 | ✅ |
| backend 脚本 | 1 | 1 | ✅ |
| S3 脚本 | 1 | 15 | ✅ |
| drive 脚本 | 1 | 34 | ✅ |
| WebAuthn 脚本 | 1 | 自测 | ✅ |

已覆盖：

- **纯函数**：路径/账号/Cookie/加密信封/Range/MIME/挂载路径/SigV4/XML/CSV/文本解码/权限矩阵/兼容日期读取。
- **契约**：R2 全操作、S3 请求形状与错误。
- **drive**：登录/会话/登出/畸形 Cookie/WebAuthn challenge、密码哈希升级、邀请/账号隔离/角色/禁用/配额、空目录/移动/跨挂载/同名冲突/根挂载/重命名、卸载级联清理、私有根用量与配额同源、根游标绑定挂载集合、Origin 负向、429 + `Retry-After`、私有搜索、发布、分享、上传续传、multipart 生命周期、abort 待办与交接失败后的重启恢复。
- **WebAuthn**：注册、断言、篡改、畸形 DER、计数器重放、凭据 ID 冲突、旧 KV 跨账号迁移、SQLite 并发注册唯一性。
- **前端组件**：文件卡片、文件夹选择器、登录/加入/分享页、布局/顶栏、预览、上传队列/上传坞、浏览选择/动作/统计、通用 UI。

仍缺：

- **E2E**：公开浏览、登录、私有上传、分享、发布尚未有 Playwright 冒烟。
- **存储管理页面级集成**：`StoragePage` / `AdminUsersPage` 的完整交互主要由 `drive.ts` 后端集成覆盖，前端页面级测试尚未补齐。
- **真实 S3 供应商**：假端点契约测试覆盖请求形状，真实 endpoint 的 `CopyObject`、`Content-Length`、`UNSIGNED-PAYLOAD` 兼容性未验证。
- **大规模数据**：超大目录统计/搜索、私有 R2 导入的分页吞吐、长时间发布队列。
- **旧脚本迁移**：`/__test/*` 与 DO 子类已抽到 `tests/helpers/drive-test-worker.mjs`，但 `scripts/drive-selftest.mjs` 仍保留独立的客户端 helper 与 Miniflare 构造；等这些差异也收敛后再删除旧脚本。
- **串联稳定性**：Vitest 全绿；密码限流用例显式使用 30 秒超时。

## 6. 新增用例检查清单

- [ ] 选了正确的层（纯函数 → unit；跨 DO/R2/S3 → integration；DOM → web）。
- [ ] 文件命名 `*.test.ts` / `*.test.tsx`，放在对应目录。
- [ ] 使用共享 helper，没有复制 Miniflare/esbuild 脚手架。
- [ ] 断言了状态码、错误 code 与关键副作用。
- [ ] 测试独立、可并行、无顺序依赖；不依赖默认超时。
- [ ] 前端测试用语义查询，并覆盖错误/忙碌/空态。
- [ ] `npm run check`、对应 `test:*`、`npm test` 通过；如触发超时，先判断是性能问题还是测试设计问题。
