# 重构记录（已归档）

> 状态：**主体完成，方案归档**。本文记录 2026-11 的架构/界面/测试重构，以及截至当前仍保留的边界。
> 当前架构、路由和数据模型以 [ARCHITECTURE.md](../ARCHITECTURE.md) 为准；未修复问题见 [ISSUES.md](../ISSUES.md)。

## 1. 目标

1. 把 `worker/index.ts` 和 `worker/drive-state.ts` 的巨型单体拆成有明确边界的模块。
2. 把 `web` 的巨型页面拆成容器 + hooks + 子组件，并统一界面规范。
3. 引入 Vitest、Biome 和 CI 门禁，补齐纯函数、契约、集成和前端测试。

## 2. 完成情况

| 里程碑 | 状态 | 结果 |
|---|---|---|
| M0 基线复原 | ✅ | 固定 Node 版本，`npm ci` 可复现 |
| M1 测试底座 | ✅ | Vitest + jsdom + Testing Library；`tests/unit` |
| M2 工程规范 | ✅ | Biome lint/format + CI 门禁 |
| M3 Worker 拆分 | ✅ | `worker/index.ts` 降至约 96 行，路由拆到 `worker/routes/*` |
| M4a 界面组件化 | ✅ | `components/ui/*`、`hooks/useCopyToClipboard`、Storage/AdminUsers/Activity 拆分 |
| M4b BrowsePage 拆分 | ✅ | `pages/browse/BrowsePage` 容器 + 7 个 hooks + `BrowseView` |
| M4c 设计 token | ✅ | `mdRadius`、`mdSurface`、M3 CSS 变量 |
| M5 测试补强 | ✅ | R2/S3/WebAuthn 契约、drive 按域拆分、前端组件测试 |
| M6 文档收口 | ✅ | README/ARCHITECTURE/ISSUES、测试与界面规范 |

当前规模：

- `worker/index.ts` 约 96 行；路由、上传、游标、目标解析、限流和存储适配器分属独立模块。
- `worker/drive-state.ts` 仍是最大的 DO 类，包含账号、邀请、分享、后端、挂载和私有目录入口；`PrivateCatalog`/`UploadSessions` 承担索引与上传会话。
- `web/src/pages/BrowsePage.tsx` 只负责组合；偏好、统计、README、选择、拖拽、弹层、动作在 `pages/browse/useBrowse*.ts`。
- `web/src/components/ui/` 提供 `PageContainer`、`PageHeader`、`SectionCard`、`EmptyState`、`LoadingState`、`ErrorAlert`、`ConfirmDialog`、`CopyField`、`StatusChip`。

## 3. 未执行/保留项

- **`drive-state.ts` 的 SQL 仓库拆分未执行**：账号、邀请、分享、快捷方式仍直接在该类内写 SQL。事务边界和 DO RPC 签名保持集中；拆分会触及 `private_pending`/`recover`/改名级联，收益低于风险。
- **旧自测脚本未删除**：`scripts/drive-selftest.mjs` 仍覆盖 storage 等尚未迁出的域；在 parity 完成前保留为兼容入口。
- **E2E 未排期**：Playwright 冒烟（公开浏览、登录、私有上传、分享、发布）仍未落地。
- **`m3.ts` 仍手动同步**：`scripts/gen-theme.mjs` 只生成 `theme.generated.json`。
- **真实 S3 供应商未验证**：假端点契约测试覆盖请求形状，真实 provider 的 `CopyObject`/`Content-Length`/`UNSIGNED-PAYLOAD` 兼容性仍是已知限制。

## 4. 保持的不变量

重构没有改变以下契约：

- 路由 first-match-wins 顺序；`/api/share/` 在 `/api/shares` 前；具体 passkey 路由在通用 `DELETE /api/admin/passkey/:id` 前。
- 私有门禁：未登录访问未知私有路径返回 401；`privateReadRoutes` / `privateWriteRoutes` 集合。
- 错误 `{ error, message }` 形状；`json()` 的 `no-store`；公开统计的 `public, max-age=600`。
- 三种游标格式（私有明文 JSON、HMAC 浏览游标、数字 `before`）。
- 上传 token 字段、6 小时 TTL、`.versions/<uuid>` 避让、25 MiB 分片 / 10,000 片。
- DO RPC 方法名与签名；`guarded()` 的 `{ value } | { status, error, message }` 形状。
- SQL 表名/列名和 `DriveState` 构造迁移顺序。
- 前端 `md-*` 存储键和事件语义；`App.tsx` 的 `lazy()` 路由与 `BrowsePage` 的 `key="public"/"private"`。

## 5. 后续建议

1. 先解决 [ISSUES.md](../ISSUES.md) 中 P2 的 multipart 生命周期、挂载/索引一致性和配额口径。
2. 迁移剩余 storage drive 用例后删除 `scripts/drive-selftest.mjs`，并去掉 `tests/helpers/drive.ts` 的重复脚手架。
3. 增加 Playwright 冒烟；把真实 S3 兼容性作为一次独立验证任务。
4. 若 `drive-state.ts` 继续增长，再按「SQL 仓库只接收 `SqlStorage`、事务边界留在 DO 类内」的方式拆分。
