# 小绿网盘（midori-drive）问题清单

> 问题清单基于 2026-11-29 工作区整理，验证基线更新至 2026-11-30。架构与流程见 [ARCHITECTURE.md](./ARCHITECTURE.md)，历史审查快照见 [docs/reviews/2026-11-29-full.md](./docs/reviews/2026-11-29-full.md)。

严重度：

- **P1**：可能造成数据错误/丢失，或安全边界被削弱，建议优先修。
- **P2**：影响可靠性、成本或主要体验，应在下一轮迭代处理。
- **P3**：一致性、可维护性、边缘体验问题。

## 验证基线（2026-11-30）

| 命令 | 结果 | 备注 |
|---|---|---|
| `npm run check` | ✅ | worker、web、两套测试 tsconfig 均通过 |
| `npm run lint` | ✅ | 108 条 info（多数为 `useTemplate`），不阻塞 |
| `npm run format:check` | ✅ | 226 个文件 |
| `npm run test:unit` | ✅ | 247 用例 |
| `npm run test:integration` | ✅ | 74 用例 |
| `npm run test:web` | ✅ | 130 用例 |
| `npx vitest run --maxWorkers=1` | ✅ | 61 文件 / 451 用例 |
| `npm run test:backend` / `test:s3` | ✅ | 1 / 15 用例 |
| `npm run test:webauthn` | ✅ | 注册、断言、篡改、畸形 DER、计数器重放 |
| `npm run test:drive` | ✅ | 34 用例 |
| Wrangler + 内置浏览器冒烟 | ✅ | 公开区、登录页、私有路由跳转、失效分享；旧端点返回 404 |
| `npm run build` | ✅ | 主包约 636 kB（gzip 约 200 kB），页面已拆包 |

---

## 已修复（按轮次）

### 2026-11-28：数据安全、认证与清理

- P1-1：目录切换时重置删除/新建对话框，避免把旧目录操作带到新目录。
- P1-2：WebAuthn challenge 写入 `DRIVE_STATE.passkey_challenges`，验证时原子消费；登录成功清除 `md_chal`。
- P1-3：公开 multipart 写入 `midoriUploadId`，`completeUpload` 在版本变化时识别本次写入，重试幂等。
- P2-1：`fresh=1` 改为一次性标记，路径切换恢复边缘缓存。
- P2-2：私有区基于目录索引做整目录排序、类型筛选和递归文件名搜索。
- P2-3：新增 `web/src/errors.ts`，页面统一展示中文错误。
- P2-5：新增每日 03:00 UTC Cron，清理过期会话/分享、30 天前任务、空收藏、过期 challenge。
- P2-7：私有/公开/发布均检查文件-文件夹及父级冲突。
- P2-8：新增 `ConfigProvider`，品牌（`siteName`）与上传上限从 `/api/v1/config` 读取；不返回 `adminUsername`。
- P2-9：密码变更改为显式吊销该账号的会话；多账号下不再使用全局 `credentialVersion`。
- P2-10：`verifyJson` 对畸形 Cookie 返回 `null`。
- P3-1：HEIC/HEIF 不再显示破图，改为不可预览提示。
- P3-2：摘要/详情区分“本级/已加载页”和“含子目录”的全量统计。
- P3-3：收藏与最近页补移动端底部留白。
- P3-4：页面按路由 `React.lazy` 拆包。
- P3-8：登出/会话失效时同时清理公开与私有上传 token。
- P3-9：卡片键盘事件只响应容器本身，避免拦截内部复选框/菜单。

### 2026-11-28：v2 多挂载

- 挂载改名改为二进制前缀匹配并按 `mountId` 限定，显式修复隐式根行的 `path/parent/name`。
- `enabled` / `writable` 统一在数据面强制：卸载后分享文件 404、私有/公开删除拒绝、只读挂载不能作为发布目标。
- 有挂载引用时锁定后端连接配置；删除后端时级联清理私有索引/pending/cleanup/分享。
- 挂载改名/卸载/删除与 `PrivateCatalog` 写队列串行。
- 后端创建/更新把凭证加密与配置写入放入同一事务；S3 分片上传转发 `Content-Length`，可重放请求对 429/5xx 重试一次。
- 私有 R2 挂载导入已交付：`POST /api/v1/admin/storage/mounts/:id/imports` 按页扫描并重建私有索引。

### 2026-11-28：v3 多账号

- 账号表增加密码哈希、显示名、状态、最近登录、强制改密和容量限额；引导管理员从 env 一次性写入。
- 邀请制注册：一次性、7 天、可撤销，数据库只存 SHA-256。
- `private_entries` 主键改为 `(ownerId, path, type)`；私有读接口支持管理员 `?account=`，上传 token 绑定操作者与目标树。
- 分享/发布记录增加 `ownerId`；成员只能管理自己的分享，管理员可查看/撤销全部。
- 通行密钥按账号分区，challenge 绑定账号；旧全局索引首次访问时迁移给 `owner`。
- 新增 `/login`、`/join`、`/account`、`/admin/users`；侧栏账号切换器与跨空间横幅。

### 2026-11-29：工作区复核修复

- 通行密钥注册校验 `body.id` 必填并与 attestation 一致；凭据权威记录迁入 `DRIVE_STATE.webauthn_credentials`，以全局主键和冲突插入原子拒绝重复 ID，旧 KV 凭据首次访问时可重入迁移。
- `requireSession()` 强制 `mustChangePassword`：临时密码只能访问改密、会话、登出、个人资料和退出其他会话；前端监听 `md-password-change-required`。
- 挂载改名意图写入 `mount_rename_pending`，由 `PublishQueue.alarm()` 消费；改名不再因跨 DO 调用丢失而永久遗留旧路径。
- 具名挂载改名重写快捷方式时使用 `INSERT ... ON CONFLICT DO UPDATE` 合并，目标已存在不会整笔回滚。
- 发布复制在旧路径失配时用 `sourceKey` 从私有索引反查当前路径并回写。
- 发布失败、重试和 30 天清理统一把 `uploadId` 写入 `multipart_aborts`，由 alarm 按 1m → 6h 退避；后端删除或凭证不可用时丢弃并记录日志。
- 上传 abort 清理每批 200、8 并发、20 秒预算；失败按 1m → 6h 退避，最多 8 次或过期/取消后 24h，随后先标记 `handoff_pending`，待 `PUBLISH_QUEUE` 确认入队后才删除会话，交接失败可跨重启重试。
- `hasActiveForBackend` 只统计 `status = 'active' AND expiresAt > now`，过期/取消中的会话不再永久阻塞后端删除。
- `complete()` 的 `QUOTA_EXCEEDED` 与其他失败共用 abort 收尾，再返回 507。
- 前缀切换不再删除 `private_cleanup`；cleanup 行按 `rootPrefix` 暂存，切回后继续清理。
- 上传队列按断点续传键去重；分片 `409 UPLOAD_BUSY` 转成 `ApiError`；会话失效先 abort 再清理，`SOURCE_CHANGED` 自动重新 init。
- 新建文件夹错误同时显示在对话框字段和 Snackbar；删除确认保存 `{ path, entries }` 快照，并新增 `BrowsePage` 回归测试。
- 选择模型按 `[目录, 搜索词, 筛选]` 作用域；`touch` 标记选择来源；Shift 连选、Ctrl/⌘ 切换、触控长按多选、全选本页；全选后 Shift 连选会合并范围。
- 批量删除上限 `MAX_BULK_ACTIONS = 100`，与移动接口一致。
- 成员打开 `?account=` 时忽略参数并 replace 到自己的空间；管理员跨账号视图不变。
- 卸载已无目录/inactive/pending/cleanup 行的私有挂载时复用 `deleteMountRecord()`，级联清理该挂载的分享与快捷方式；仍有数据时只置 `enabled = 0` 以便恢复。
- 私有空间根 `/api/v1/private/statistics` 的 bytes/files 改用 `accountUsage()`，与配额和账号页同源（含 inactive 索引）；folders 仍按启用挂载累加。
- 私有空间根浏览游标绑定全部私有挂载的 `id/name/enabled/prefixRevision` 摘要，挂载集合变化返回 `400 BAD_CURSOR`，不会静默重复或漏项。
- `PreviewDialog` 的网络/解析错误统一走 `errorMessage()` 中文兜底。
- 空态统一使用 `EmptyState`（含 compact 变体）；`ConfirmDialog` busy 显示 spinner 和 `aria-busy`；管理 Dialog 和 `CopySecretDialog` 补 `aria-labelledby`/`aria-label`。
- 密码哈希新写入 100,000 次迭代，旧哈希在成功登录后由 `createSession` 升级；管理员账号的旧版或超限哈希可通过受支持的引导哈希在登录时恢复；`make-secrets.mjs` 同步生成 100,000 次哈希；改密接口按 IP + 账号限流。
- 分享打开次数按 IP + 分享 10 分钟内只计一次；分享列表版本校验缓存 60 秒并按账号限流。
- 公开 `/api/v1/public/statistics` 匿名扫描限制 5 页，登录 20 页；匿名与登录使用不同缓存键。
- 私有目录读取在受影响账号上等待 `recover()`；`private_cleanup` 增加 `retryAt`，失败项 1 小时后重试。
- S3 的 `head()`/`list()` 都去掉 ETag 引号；列表 revision 仍不能替代 `midoriUploadId` 做版本绑定（见 P3-1）。
- `STORAGE_SECRET` 不匹配时返回 `503 BACKEND_SECRET_INVALID` 并提示重新录入，不再裸 500。
- 发布错误拆分 `SOURCE_UNAVAILABLE` / `DESTINATION_NOT_FOUND`，前端 `PublishJob` 类型和文案表同步。
- 测试 helper 从 `wrangler.jsonc` 读取 `compatibility_date`；新增 `wrangler-config` 单元测试。
- 旧 `scripts/drive-selftest.mjs` 同步配额拒绝后的 abort/401 语义，`npm run test:drive` 34/34；脚手架仍与 `tests/helpers/drive.ts` 有重复副本（P3-2）。
- 文档全面同步当前实现；测试文档更新计数与覆盖。

---

## 当前未修复

### P1

无。

### P2

无。

### P3

#### P3-1 S3 列表 revision 不能替代写入 ID

- **位置**：`worker/backends/s3/backend.ts` 的 `head()` / `list()`。
- **证据**：`head` 优先返回 `midoriUploadId`，`list` 只有 ETag（现已去掉引号）；两者只在没有写入 ID 时一致。
- **影响**：当前列表结果只用于导入 R2 私有挂载，未用于版本绑定；未来若基于 listing 建立索引，分享/发布会因 revision 不匹配而失效。
- **建议**：保持注释和类型约束，禁止把 list revision 绑定为版本；需要时增加一次 `head` 补全。

#### P3-2 测试脚手架仍有重复副本与未使用导出

- **位置**：`tests/helpers/drive.ts` 与 `scripts/drive-selftest.mjs`；`waitForJob` 等。
- **证据**：`/__test/*` 端点和 `DriveState` 子类各维护一份；部分导出零调用；`waitForJob` 仍是真实轮询。
- **建议**：抽单一模块共用，删除未使用导出与端点；旧脚本迁移完成后再删除。

#### P3-3 `m3.ts` 仍需手动同步

- **位置**：`scripts/gen-theme.mjs`、`web/src/m3.ts`。
- **证据**：脚本只写 `theme.generated.json`，运行时读取的是手写的 `m3.ts`。
- **建议**：让脚本直接生成 `m3.ts`，或让运行时读取生成的 JSON。

#### P3-4 公开 Markdown/README 可加载外部图片

- **位置**：`worker/http.ts` 的 CSP `img-src`；`PreviewDialog` / `ReadmePanel`。
- **证据**：CSP 允许 `https:` 图片，Markdown 中的外链图片由访客浏览器直接请求。
- **影响**：泄露访客 IP/UA；内容由管理员上传，风险有限但属于隐私面。
- **建议**：预览时把外部图片替换为链接/占位，或通过同源代理加载；若保留需在文档说明。

#### P3-5 公开缓存导致覆盖/删除后短暂旧内容

- **位置**：`worker/r2.ts` 的公开文件 `Cache-Control: public, max-age=300`；`worker/routes/browse-routes.ts` 的统计缓存 10 分钟。
- **影响**：覆盖/删除公开文件后，已有缓存可能继续提供旧内容；统计也可能短暂不一致。
- **建议**：给公开文件 URL 加版本查询参数，或使用版本化 Cache API key + 主动清理；不要在分享/私有响应前加缓存规则。

#### P3-6 大目录统计/搜索有扫描上限

- **位置**：`worker/r2.ts` 的 `dirStats`；`worker/private-catalog.ts` 的 `STAT_LIMIT` / `SEARCH_PAGE_SIZE`。
- **证据**：公开统计最多 20 页（匿名 5 页）；私有统计最多 20,000 行；搜索单页 150 条。
- **影响**：超大目录的 `complete:false` 或结果截断需要 UI 明确提示，否则用户会误以为统计/搜索不完整是错误。
- **建议**：在摘要和搜索条继续明确「已扫描/已加载」口径，必要时提供继续扫描入口。

#### P3-7 S3 真实供应商兼容性尚未验证

- **位置**：`worker/backends/s3/`。
- **证据**：假端点契约测试覆盖请求形状；真实供应商的 `CopyObject`、`Content-Length`、`UNSIGNED-PAYLOAD` 行为仍可能不同。
- **建议**：至少用一家真实 S3 兼容供应商跑一次「创建/列目录/分片上传/完成/复制/删除」冒烟，并把结果写入文档。

#### P3-8 `mount_rename_pending` 没有过期/放弃策略

- **位置**：`worker/drive-state.ts`、`worker/publish.ts`。
- **证据**：改名意图失败会一直保留并每分钟重试（`RENAME_RETRY_DELAY = 60_000`），`attempts` 只累加不消费。
- **影响**：极少数持续失败的情况下，alarm 会周期性唤醒；不影响数据正确性。
- **建议**：设置最大尝试次数或告警日志；或把 `attempts` 用于指数退避。

#### P3-9 账号硬删除与文件转移未提供

- **现状**：只支持禁用；禁用保留数据和分享。
- **影响**：需要彻底注销账号时只能手工清理 DO/R2。
- **建议**：设计「转移文件 → 删除索引/分享/凭据 → 删除账号」流程，并在删除前做二次确认。

#### P3-10 轮换 `STORAGE_SECRET` 需要重新录入全部 S3 凭证

- **位置**：`worker/backend-secrets.ts`、管理页。
- **现状**：不匹配时返回 `503 BACKEND_SECRET_INVALID`，并提示重新录入；没有自动重加密路径（重加密需要旧 secret）。
- **影响**：轮换是有计划的中断，不是透明操作；需要在维护窗口逐个重新保存 S3 后端凭证。
- **建议**：保留当前文档说明；如需要零停机，可设计「新旧 secret 双读 + 后台重加密」流程。

#### P3-11 组件内仍有绕过 `mdRadius` 与排版变体的散落数值

- **位置**：`web/src/theme.ts` 的若干组件 `styleOverrides`、`web/src/components/browse/DragDropOverlay.tsx`、`FolderPicker.tsx`、`SelectionBar.tsx` 等。
- **证据**：主要页面已 token 化，但仍存在 `borderRadius: 8/12/16/18`、`'14px'`、`'20px'` 与 `fontSize: 12/13/15/16/17` 之类的字面量；部分图标尺寸属于合理特例，圆角和排版应优先用 `mdRadius`/MUI 变体。
- **影响**：不随主题调整，新增代码容易继续扩散一次性数值。
- **建议**：逐步替换为 `mdRadius.*` 与 MUI 排版变体；只对图标尺寸、滑块等有明确几何约束的场景保留字面量，并在代码旁说明原因。

---

## 统计（2026-11-29 工作区）

| 严重度 | 未修复 | 条目 |
|---|---:|---|
| P1 | 0 | — |
| P2 | 0 | — |
| P3 | 11 | P3-1–P3-11 |
| **合计** | **11** | 无 P1/P2；P3 以约束和收尾为主 |

审查报告共 46 条：**42 条已修复**，**4 条部分修复**（F-16、F-22、F-37、F-46），没有完全未修复项。

### 审查报告 F-xx 对照

| 报告 | 状态 | 对应位置 / 说明 |
|---|---|---|
| F-01 | 已修复 | 2026-11-29 修复记录：`saveCredential` 检查凭据 ID |
| F-02 | 已修复 | `requireSession()` 服务端强制改密门禁 |
| F-03 | 已修复 | `mount_rename_pending` + alarm 消费 |
| F-04 | 已修复 | 快捷方式改名改为 `ON CONFLICT DO UPDATE` 合并 |
| F-05 | 已修复 | `multipart_aborts` |
| F-06 | 已修复 | `hasActiveForBackend` + abort 终态 |
| F-07 | 已修复 | 上传清理分批循环 + 时间预算 |
| F-08 | 已修复 | 上传队列按断点续传键去重 |
| F-09 | 已修复 | Dialog `aria-labelledby` / `CopyField.ariaLabel` |
| F-10 | 已修复 | 删除快照 + `BrowsePage` 回归测试 |
| F-11 | 已修复 | `ARCHITECTURE.md` §9.5 改为按账号吊销 |
| F-12 | 已修复 | `private_cleanup.rootPrefix` 暂存/恢复 |
| F-13 | 已修复 | `unmount()` 无数据分支复用 `deleteMountRecord()` |
| F-14 | 已修复 | 私有根统计改用 `accountUsage()` |
| F-15 | 已修复 | 空间根游标绑定挂载集合摘要 |
| F-16 | 部分修复 | 见 P3-1：`head`/`list` 都去引号，但 list 仍只有 ETag |
| F-17 | 已修复 | 改密接口 IP + 账号双键限流 |
| F-18 | 已修复 | 分享 views 同 IP + 分享 10 分钟去重 |
| F-19 | 已修复 | `ARCHITECTURE.md` §4.1/§4.2 补私有搜索 |
| F-20 | 已修复 | PBKDF2 100,000（Workers 上限）+ 渐进 rehash；旧版或超限管理员哈希支持引导恢复 |
| F-21 | 已修复 | 分享列表限流 + HEAD 结果缓存 60 秒 |
| F-22 | 部分修复 | 见 P3-10：503 `BACKEND_SECRET_INVALID`，无自动重加密 |
| F-23 | 已修复 | 匿名 `/api/v1/public/statistics` 5 页 + 缓存键区分 audience |
| F-24 | 已修复 | 前端发布错误码联合类型与文案补齐 |
| F-25 | 已修复 | 新增 `SOURCE_UNAVAILABLE`，源/目标缺失拆分 |
| F-26 | 已修复 | 上传队列把 `SOURCE_CHANGED` 并入作废并重新 init |
| F-27 | 已修复 | `QUOTA_EXCEEDED` 先 abort 再返回 507 |
| F-28 | 已修复 | 批量删除与移动共用 100 项上限 |
| F-29 | 已修复 | 触控判据统一为 `touchSelectionMode` |
| F-30 | 已修复 | 成员忽略 `?account=` 并 replace |
| F-31 | 已修复 | `ARCHITECTURE.md` §7.4 与界面规范同步 `md-mode` |
| F-32 | 已修复 | 全选后 Shift 连选改为合并范围 |
| F-33 | 已修复 | 空态统一 `EmptyState`（含 `compact`） |
| F-34 | 已修复 | `ConfirmDialog` busy spinner + `aria-busy` |
| F-35 | 已修复 | 新建文件夹字段级错误 + Snackbar |
| F-36 | 已修复 | 主题切换按钮 coarse pointer ≥44px |
| F-37 | 部分修复 | 见 P3-11：主要页面已 token 化，仍有散落数值 |
| F-38 | 已修复 | `PreviewDialog` 统一 `errorMessage()` 中文兜底 |
| F-39 | 已修复 | `docs/testing.md` 与实际测试套件同步 |
| F-40 | 已修复 | 私有 R2 导入已移出待办 |
| F-41 | 已修复 | `/api/v1/config` 不返回 `adminUsername`，文档三方一致 |
| F-42 | 已修复 | `ARCHITECTURE.md` §3/§5.3 同步 v3 schema |
| F-43 | 已修复 | 集成测试断言错误 code；503 `BACKEND_UNAVAILABLE` |
| F-44 | 已修复 | README/AGENTS 改用手写 `Env` 说明 |
| F-45 | 已修复 | 测试 helper 从 `wrangler.jsonc` 读取兼容日期 |
| F-46 | 部分修复 | 见 P3-2：旧脚本仍保留独立 bundle/`__test` 与重复 helper |

---

## 设计取舍（非缺陷，但需要知晓）

1. **单 DO 状态**：所有私有目录/会话/分享写操作串行；适合个人盘和小团队，不适合高并发多租户。
2. **单目录 500/120 项分页**：超出用「加载更多」；私有区服务端排序/筛选，公开区有上限地扫描。
3. **公开文件 5 分钟缓存 / 统计 10 分钟缓存**：覆盖/删除后可能短暂旧内容。
4. **无 PWA、无缩略图、无在线解压、无跨挂载移动文件夹**：当前范围外。
5. **上传必须 >0 字节**；空文件不能上传。
6. **公开区上传/管理仅管理员**；访客只读。
7. **分享支持单文件和实时目录**。下载次数上限和指定收件人账号仍在当前范围外。
8. **发布单任务串行**；大文件会占用队列，但进度持久化。
9. **Cloudflare Web Analytics 被 CSP 拦截**：不影响功能。
10. **旧脚本与 Vitest 并存**：`scripts/drive-selftest.mjs` 仍覆盖 storage/quota 域；迁移完成前保留为兼容入口。

---

## 建议修复顺序

1. **S3 版本语义**（P3-1、P3-7）：把 list revision 仅用于导入，补真实供应商冒烟，避免未来误绑版本。
2. **测试脚手架收口**（P3-2）：把旧 drive 脚本迁到 `tests/helpers/drive.ts` 的同一套端点，删除重复 `DriveState` 子类与零调用导出。
3. **剩余 P3 清理**：`m3.ts` 生成、设计 token 收尾（P3-11）、外部图片策略、公开缓存失效、账号注销流程与 `STORAGE_SECRET` 轮换方案。
