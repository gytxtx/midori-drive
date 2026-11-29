# 小绿网盘（midori-drive）问题清单

> 基于当前工作区审查，日期：2026-11-29。
> 基线验证（2026-11-29）：`npm run check`、`npm run lint`、`npm run format:check`、`npm test`（unit 230 + integration 37 + backend 1 + s3 15 + drive 34 + webauthn 1）、`npm run build` 均通过。
> 架构与流程说明见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

严重度：

- **P1**：可能造成数据错误/丢失，或安全边界被削弱，建议优先修。
- **P2**：影响可靠性、成本或主要体验，应在下一轮迭代处理。
- **P3**：一致性、可维护性、边缘体验问题。

## 本轮修复状态（2026-11-28）

> 下面的详细分析保留为修复前的记录，代码行号可能因修复而移动；状态以本节为准。

**已修复**

- P1-1：目录切换时重置删除/新建对话框，避免把旧目录操作带到新目录。
- P1-2：WebAuthn challenge 写入 `DRIVE_STATE.passkey_challenges`，验证时原子消费；登录成功清除 `md_chal`；新增集成测试。
- P1-3：公开 multipart 写入 `midoriUploadId`，`completeUpload` 在版本变化时识别本次写入；新增幂等重试测试。
- P2-1：`fresh=1` 改为一次性标记，路径切换恢复边缘缓存。
- P2-2：私有区基于目录索引做整目录排序、类型筛选和递归文件名搜索。公开区按批扫描并标明范围，可手动继续扫描。
- P2-3：新增 `web/src/errors.ts`，页面统一展示中文错误。
- P2-5：新增每日 03:00 UTC Cron，清理过期会话/分享、30 天前任务、空收藏、过期 challenge。
- P2-7：私有/公开/发布均检查文件-文件夹及父级冲突；新增集成测试。
- P2-8：新增 `ConfigProvider`，品牌、默认管理员名、上传上限从 `/api/config` 读取。
- P2-9：密码变更改为显式吊销该账号的会话；多账号下不再使用全局 `credentialVersion`。
- P2-10：`verifyJson` 对畸形 Cookie 返回 `null`；新增集成测试。
- P3-1：HEIC/HEIF 不再显示破图，改为不可预览提示。
- P3-2：摘要/详情区分“本级/已加载页”和“含子目录”的全量统计。
- P3-3：收藏与最近页补移动端底部留白。
- P3-4：页面按路由 `React.lazy` 拆包；主包从 675 KB 降到 388 KB（gzip 129 KB）。
- P3-8：登出/会话失效时同时清理公开与私有上传 token。
- P3-9：卡片键盘事件只响应容器本身，避免拦截内部复选框/菜单。

**部分修复**

- P2-6：新增邀请制账号、成员登录、每账号独立私有空间与管理员参数化访问；成员仍不能发布或管理存储。
- P2-11：`/api/admin/session` 已加 60/min/IP 限流；未登录响应不再读取 KV 或暴露通行密钥数量。
- P2-12：Vitest（unit 230 + integration 37）、Biome lint/format、CI 门禁已落地；R2/S3/WebAuthn 契约已迁移，drive 已拆分 auth/accounts/catalog；UI 测试与剩余 drive 域待补。
- P3-5：移除未使用的 `listPasskeys`，修正 M3 注释与 README；`gen-theme.mjs` 仍需手动同步 `m3.ts`。
- P3-7：README 已补充统计缓存说明；缓存策略本身未改。

**存储架构加固（2026-11-28，v2 多挂载）**

- 挂载改名改为二进制前缀匹配并按 `mountId` 限定，显式修复隐式根行的 `path/parent/name`；新增大小写不同挂载的回归测试。
- `enabled` / `writable` 统一在数据面强制：卸载后分享文件 404、私有/公开删除拒绝、只读挂载不能作为发布目标；新增策略测试。
- 有挂载引用时锁定后端连接配置；删除后端时级联清理私有索引/pending/cleanup/分享，避免孤儿条目阻塞 `recover()`。
- 挂载改名/卸载/删除与 `PrivateCatalog` 写队列串行；`recover()` 对已删除挂载清掉 pending。
- 后端创建/更新把凭证加密与配置写入放入同一事务；S3 分片上传转发 `Content-Length`，可重放请求对 429/5xx 重试一次。
- S3 适配器按后端缓存 60 秒；匿名 `fresh=1` 不再绕过统计缓存。README/ARCHITECTURE 已同步。

**多用户改造（2026-11-28，v3）**

- 账号表增加密码哈希、显示名、状态、最近登录、强制改密；引导管理员从 env 一次性写入，之后以数据库为准。
- 邀请制注册：一次性、7 天、可撤销，数据库只存 SHA-256；新增 `/join` 与账号管理 API/UI。
- `private_entries` 主键改为 `(ownerId, path, type)`；私有读接口支持管理员 `?account=`，上传 token 绑定操作者与目标树。
- 分享/发布记录增加 `ownerId`；成员只能管理自己的分享，管理员可查看/撤销全部。
- 通行密钥按账号分区，challenge 绑定账号；旧全局索引首次访问时迁移给 `owner`。
- 新增 `/login`、`/join`、`/account`、`/admin/users`；侧栏账号切换器与跨空间横幅。
- `npm test` 扩展为 drive 34 个用例，覆盖成员隔离、邀请、改密、禁用、最后管理员保护、旧通行密钥迁移。

**架构 / 界面 / 测试规范化（2026-11-29）**

- P2-4 已修复。Durable Object 持久化上传会话和已确认分片。重新选择原文件可续传，现有 Cron 会终止过期 multipart。
- `worker/index.ts` 从 1322 行降到 96 行：路由拆到 `worker/routes/*`，helper 拆到 `request`/`cursors`/`targets`/`upload-token`/`public-query`/`storage-validation`，上传编排抽到 `upload.ts`。
- 前端删除死代码 `Uploader.tsx`；新增 `PageContainer`/`LoadingState`/`ErrorAlert`/`SectionCard`/`CopyField` 与 `useCopyToClipboard`；Storage/AdminUsers/Activity/Browse 页面全部改为容器 + 子组件/hooks。
- 引入 Vitest + Biome；新增 220 个纯函数单测、47 个契约/集成用例；CI 增加 lint/format/test:unit/test:integration。
- 新增 `docs/ui-guidelines.md`、`docs/testing.md`；README/ARCHITECTURE 同步新目录与命令。
- 仍待：UI 组件测试、剩余 drive 域迁移、Playwright E2E。

**仍待处理**

- 账号间目录共享/ACL 与硬性配额。
- 账号硬删除与文件转移流程。
- P3-6：公开 Markdown/README 的外部图片隐私。
- P3-5 的自动生成 `m3.ts`。
- 私有 S3/R2 挂载的“扫描已有对象并重建索引”导入功能（当前新增挂载从空索引开始）。
- S3 真实供应商的 `Content-Length` / `UNSIGNED-PAYLOAD` 兼容性验证（假端点测试已覆盖请求形状）。

---

## 优先级总览

| ID | 严重度 | 领域 | 问题 |
|---|---|---|---|
| P1-1 | P1 | 前端数据安全 | 删除/新建目录对话框在目录切换后不重置，可能操作到新目录 |
| P1-2 | P1 | 认证安全 | WebAuthn 登录 challenge 实际不是一次性，存在 5 分钟重放窗口 |
| P1-3 | P1 | 上传可靠性 | 公开区 `upload/complete` 非幂等，成功响应丢失后会误报失败 |
| P2-1 | P2 | 性能/成本 | `fresh=1` 状态粘滞，reload 后所有目录统计都绕过边缘缓存 |
| P2-2 | P2 | 逻辑/体验 | 分页目录的排序/筛选/私有搜索只作用于已加载页 |
| P2-3 | P2 | 体验 | 多处直接展示 `ALREADY_EXISTS`、`BAD_NAME` 等服务端错误码 |
| P2-4 | P2 | 运维/成本 | 关闭页面/刷新不会 abort 未完成 multipart，且没有生命周期规则说明 |
| P2-5 | P2 | 运维 | 没有 Cron 清理；会话、分享、发布任务、收藏记录会长期累积 |
| P2-6 | P2 | 架构 | `member` 角色没有可用登录/管理入口；收藏权限与 `public:manage` 耦合 |
| P2-7 | P2 | 数据模型 | 同一路径可同时存在文件与文件夹，列表出现同名项 |
| P2-8 | P2 | 配置/体验 | `SITE_NAME` / `/api/config` 未接入前端，品牌与登录默认用户名硬编码 |
| P2-9 | P2 | 安全 | 修改管理员密码不会吊销已有 7 天会话，也没有“全部登出” |
| P2-10 | P2 | 健壮性 | 畸形 `md_session` Cookie 会抛 500，而不是按未登录处理 |
| P2-11 | P2 | 安全/成本 | `/api/admin/session` 未登录可触发 KV 读取且无限流，并泄露通行密钥数量 |
| P2-12 | P2 | 工程质量 | 没有 UI 测试、CI、lint/format 配置，回归主要靠手工 |
| P3-1 | P3 | 预览 | HEIC 被识别为图片，但预览 `<img>` 无法显示，出现破图 |
| P3-2 | P3 | 信息一致性 | 摘要中的文件夹/文件数是“已加载页”，大小却是全量统计 |
| P3-3 | P3 | 移动端 | 收藏与最近页缺少底部导航留白，内容可能被遮挡 |
| P3-4 | P3 | 性能 | 单包 675 KB / gzip 212 KB，Admin/Share/Preview/marked 未拆分 |
| P3-5 | P3 | 可维护性 | `/api/config`、`listPasskeys` 等死代码；M3 生成脚本与 `m3.ts` 手动同步 |
| P3-6 | P3 | 隐私 | 公开 README/Markdown 可加载任意外部图片，泄露访客 IP |
| P3-7 | P3 | 缓存一致性 | 公开文件 5 分钟、统计 10 分钟缓存，覆盖/删除后旧内容仍可见 |
| P3-8 | P3 | 隐私 | 公开上传 token 存在 localStorage，登出不会清理 |
| P3-9 | P3 | 无障碍 | 卡片把复选框/菜单按钮包在 `role="button"` 内，键盘事件会冲突 |

---

## P1-1 删除/新建目录对话框在目录切换后不重置

**证据**

- `web/src/pages/BrowsePage.tsx:170-181`：路径变化时重置了 `selected`、`filter`、`infoOpen`、`preview`、`uploadOpen`、`shareTarget`、`publishTarget`、`moveFiles`，但**没有重置** `pendingDelete`、`deleting`、`mkdirOpen`、`folderNameInput`。
- `web/src/pages/BrowsePage.tsx:371-393`：`confirmDelete()` 使用**当前** `path` 拼删除路径。
- `web/src/pages/BrowsePage.tsx:395-410`：`createFolder()` 同样使用当前 `path`。

**影响**

在目录 A 打开删除确认框后，用浏览器后退/前进（对话框不会拦截浏览器导航）切到目录 B，再点“删除”，会删除 B 中同名文件/文件夹，而不是 A。新建文件夹对话框也有类似问题，只是后果较轻。

**建议**

- 在 `useEffect(..., [path])` 中补上：

  ```ts
  setPendingDelete(null);
  setDeleting(false);
  setMkdirOpen(false);
  setFolderNameInput('');
  ```

- 更稳妥的做法：`pendingDelete` 保存 `{ path, entry }` 快照，提交时使用快照路径，而不是渲染时的 `path`。
- 增加一个“打开删除框 → 改变 URL → 确认”的 UI 测试。

---

## P1-2 WebAuthn 登录 challenge 不是一次性

**证据**

- `worker/webauthn.ts:281-288`：`readChallenge()` 只校验签名、类型、过期时间和 origin，没有“已使用”记录。
- `worker/index.ts:380-390`：注册验证成功后会调用 `clearChallengeCookie()`。
- `worker/index.ts:401-416`：登录验证成功后只设置 session Cookie，**没有**清除 `md_chal`，也没有服务端去重。
- `README.md:144` 写着 challenge “5 分钟、一次性”。

**影响**

如果攻击者能拿到一次 WebAuthn 断言和对应的 `md_chal` Cookie，在 5 分钟内可以重复提交，创建多个新会话。`signCount` 检查能拦截一部分 authenticator，但很多同步/平台通行密钥的 `signCount` 恒为 0，不能依赖。

**建议**

- 登录验证成功时同时返回 `clearChallengeCookie()`（需要正确合并多个 `Set-Cookie`）。
- 更严格：把 challenge 的 hash 写入 `DRIVE_STATE`（带过期时间），验证时原子删除；或使用短期 KV key。
- 如果决定保留当前行为，应修改 README，不要声称“一次性”。

---

## P1-3 公开区 `upload/complete` 非幂等

**证据**

- 公开上传完成：`worker/index.ts:500-508` → `worker/publish.ts:135-143`。
- `completeUpload()` 在 `expectedVersion` 与当前 head 版本不一致时直接返回 `false`。
- 前端重试逻辑：`web/src/upload-queue.tsx`（原 `Uploader.tsx`，已删除）；遇到 `DESTINATION_CHANGED` 会删除已保存的 token 并报错。

**影响**

如果 R2 已经完成 multipart、但响应在网络上丢失，前端会保留 token 并重试。第二次 `complete` 时，目标版本已经变成“本次上传的新版本”，不等于 init 时的 `expectedVersion`，于是返回 `409 DESTINATION_CHANGED`。文件实际上已经上传成功，但 UI 显示失败，用户可能重复上传。

私有区通过 `private_catalog.ts` 的 `writeId` + 对象元数据实现了幂等；公开区没有对应机制。

**建议**

- 公开 multipart 创建时写入自定义元数据，例如 `midoriUploadId=<init 时生成的 writeId>`。
- `completeUpload` 在版本不匹配时先检查当前对象元数据是否等于本次 `writeId`；相等则视为已成功并返回 `true`。
- 或在 `PUBLISH_QUEUE` 里记录 `uploadId → completed` 的短期状态（注意 DO 重启/迁移）。

---

## P2-1 `fresh=1` 状态粘滞，统计缓存失效

**证据**

- `web/src/pages/BrowsePage.tsx:210-221`：

  ```ts
  api<Stats>(`${driveApi(space, 'size')}?path=...&fresh=${reloadToken ? '1' : '0'}`)
  ```

- `reloadToken` 一旦因上传/删除/手动刷新变为非 0，就再也不会回到 0；之后切换到任何目录，统计请求都带 `fresh=1`。
- `worker/index.ts:283-300`：`fresh=1` 时跳过 `caches.default.match`，重新执行 `dirStats()`（最多 20 页 ×1000 个对象）。

**影响**

- 首次刷新后，整个会话内每次进入目录都会做一次完整递归 listing，边缘缓存形同虚设。
- 公开区 `/api/size?fresh=1` 匿名可调用，60 次/分钟/IP；攻击者可放大 R2 Class A 操作成本。

**建议**

- 把“本次刷新是否强制”与 `reloadToken` 解耦：例如 `reload()` 时设置 `statsFresh` 一次性标记，请求后立即清除；普通路径切换始终使用缓存。
- 对 `fresh=1` 使用更严格的限流，或要求管理员会话。
- 写入后通过版本化 cache key（如 `?v=<mutationCounter>`）让旧缓存自然失效，而不是所有请求都 `fresh`。

---

## P2-2 分页目录的排序/筛选/私有搜索只作用于已加载页

**证据**

- `web/src/pages/BrowsePage.tsx:280-298`：`folders/files` 是从 `entries`（当前已加载页）过滤、排序得到的。
- `web/src/pages/BrowsePage.tsx:244-263`：`loadMore()` 只是把下一页追加到 `entries`。
- 服务端单页上限：`worker/r2.ts:111-138`（公开 500）、`worker/private-catalog.ts:84-96`（私有 500）。
- 私有搜索条件：`BrowsePage.tsx:414` 只在公开区走 `/api/search`；私有区仅本地过滤。

**影响**

- 超过 500 项的目录，按名称/时间/大小排序只对已加载部分成立。
- 类型筛选、私有区关键词过滤会漏掉未加载页。
- 用户看到“找到 N 项”时，N 不是整个目录的结果。

**建议**

- 短期：在 UI 明确标注“仅搜索/排序已加载的 N 项”，并在筛选时提示“加载更多以获得完整结果”。
- 中期：为私有区增加服务端搜索（`private_entries` + `LIKE`/FTS），并为公开/私有列表增加 `sort`/`filter` 参数。
- 或者一次性加载全部条目（大目录需谨慎）。

---

## P2-3 直接展示服务端错误码

**证据**

- `web/src/api.ts:18-31`：没有 `message` 时使用 `body.error` 作为 `Error.message`。
- `worker/http.ts:91-99`：`HttpError` 的 `message` 默认等于 `code`。
- `web/src/pages/BrowsePage.tsx:199-200`、`405-406` 等直接把 `err.message` 显示给用户。

**影响**

中文界面会出现 `ALREADY_EXISTS`、`BAD_NAME`、`UNAUTHORIZED` 等英文码。部分对话框（Move/Share/Publish）已做映射，但列表、删除、新建文件夹等没有。

**建议**

- 服务端为面向用户的错误补中文 `message`。
- 或在 `web/src/api.ts` / 新 `errors.ts` 建立统一 `code → 中文文案` 映射，页面只消费映射后的文案。
- 保留 `code` 供逻辑判断。

---

## P2-4 未完成 multipart 上传没有清理闭环

**证据**

- `web/src/upload-queue.tsx`：组件卸载时只 abort 本地 `AbortController`，没有调用 `/api/upload/abort`。
- `upload-queue.tsx`：只有用户主动点“取消”才会调用服务端 abort。
- 刷新/关闭标签页/浏览器崩溃时，服务端 multipart 上传会保留到 R2 生命周期规则生效。
- `wrangler.jsonc` 没有相关配置；README 也没有提示为私有桶/公开桶配置未完成 multipart 生命周期规则。

**影响**

长期积累未完成分片会占用 R2 存储并产生费用。服务端虽然允许用过期 token 调 abort，但前端在刷新/关闭页面后一般不会再尝试，也没有兜底清理入口。

**建议**

- 在 `UploadQueue` 卸载/对话框关闭时，对仍在进行的上传调用 abort（注意不要 abort 已成功的）。
- 至少为公开桶和私有桶配置“Abort incomplete multipart uploads after N days”生命周期规则，并写入 README。
- 可增加 Cron 清理无法自动 abort 的残留记录（如果有服务端上传记录）。

---

## P2-5 没有定时清理，元数据会持续增长

**证据**

- `wrangler.jsonc` 没有 `triggers.crons`。
- `worker/drive-state.ts:159-162`：只在 `addSession()` 时删除过期会话。
- `shares`、`jobs`、`folder_shortcuts` 没有过期删除逻辑；`listShares` 只是把过期/撤销记录标成状态。
- `private_cleanup` 只在后续写入时顺带清理。

**影响**

单管理员场景下增长速度有限，但分享/发布任务/最近目录会永久保留；过期分享会一直出现在管理页；DO SQLite 存储只增不减。

**建议**

- 增加 Cron（例如每天一次）清理：
  - `sessions WHERE expires <= now`
  - `shares WHERE expiresAt <= now - 保留期`（或只保留最近 N 条）
  - `jobs WHERE status='completed' AND createdAt <= now - 保留期`
  - `folder_shortcuts` 中 `starredAt IS NULL AND visitedAt IS NULL`
- 在 `DRIVE_STATE` / `PUBLISH_QUEUE` 暴露清理方法，由 Worker scheduled handler 调用。
- 清理策略写入 README。

---

## P2-6 `member` 角色不可用，收藏权限耦合

**证据**

- `shared/access.ts:13-25`：`member` 只有 `private:read`。
- `worker/drive-state.ts:30-39`：构造函数只插入 `owner` 管理员账号。
- `worker/index.ts:326-342`：登录只接受 `ADMIN_USERNAME`。
- 没有创建/管理 member 的 API 或 UI。
- `worker/index.ts:256-281`：`/api/folder-shortcuts` 要求 `public:manage`；`web/src/App.tsx:55-57` 的 `/shortcuts` 也要求 `public:manage`。
- 结果是 member 无法使用收藏与最近目录，也无法登录。

**影响**

代码和 README 暗示了成员模型，但生产环境只有管理员；如果未来加成员，收藏/最近会因权限错配不可用。

**建议**

- 明确当前定位为“单管理员”，删除/隐藏 member 相关描述与测试，或
- 增加账号管理（创建/禁用/重置）、登录查询 `accounts`、按账号隔离私有区或 ACL，并把 shortcuts 权限改为“已登录 + 可读对应空间”。

---

## P2-7 同一路径可同时存在文件与文件夹

**证据**

- `worker/private-catalog.ts:22-26`：主键是 `(path, type)`，允许同 path 不同 type。
- `private-catalog.ts:157-172`：`makeFolder()` 只检查 `type='folder'` 是否已存在。
- `worker/index.ts:440-446`：上传只检查文件是否存在。
- 公开区同理：文件键 `public/a` 与目录标记 `public/a/` 可以共存（`worker/r2.ts:293-301`）。

**影响**

列表会出现两个同名条目；用户难以区分；README “同一路径只有一份当前文件”容易被理解为路径级唯一。部分前端 key 使用 `type:name` 可以区分，但 `DetailsPanel` 多选列表使用 `entry.name` 作为 key，可能出现重复 key。

**建议**

- 建目录、上传、重命名时同时检查 file/folder 两种类型，禁止同名。
- 如果确实需要共存，UI 明确显示“文件/文件夹”并修正所有以 name 为 key 的地方。
- 迁移时检查现有数据是否存在冲突。

---

## P2-8 品牌与配置未接入前端

**证据**

- `worker/index.ts:229-232` 提供 `/api/config`（`siteName`、上传上限、分片大小），但 `web/src` 中没有任何调用。
- `web/src/components/Sidebar.tsx:98`、`TopBar.tsx:127`、`SharePage.tsx:69` 等硬编码“小绿网盘”。
- `web/src/pages/AdminPage.tsx:51` 登录用户名默认硬编码 `admin`，不读 `ADMIN_USERNAME` 或配置。
- `UploadQueue` 未使用 `maxUploadBytes` 做前置校验，只在服务端返回错误。

**影响**

改 `SITE_NAME` / 管理员用户名后，界面仍显示旧品牌/旧默认值；`/api/config` 成为无用接口。

**建议**

- 在 `App` 或 `SessionProvider` 外层加载 `/api/config`，提供 `siteName`、`maxUploadBytes`、`partSize`、`adminUsername`（如果愿意公开）。
- 所有品牌文案使用配置；登录默认用户名使用配置或留空。
- 上传前用 `maxUploadBytes` 给出即时提示。

---

## P2-9 修改管理员密码不吊销已有会话

**证据**

- `worker/auth.ts:24-44`：密码只与 `ADMIN_PASSWORD_HASH` 比对。
- `worker/auth.ts:46-51`：会话创建后写入 `sessions`，有效期 7 天。
- 没有“吊销全部会话”的 API；`revokeSession()` 只删当前会话。
- 修改 `ADMIN_PASSWORD_HASH` 是 Worker secret 操作，不会触碰 DO 中的 `sessions`。

**影响**

密码泄露后，即使立刻更换密码，攻击者已窃取的会话仍可使用最多 7 天。

**建议**

- 在 `DRIVE_STATE` 增加 `sessionEpoch` 或 `credentialVersion`；每次密码/密钥变更时递增，`getSession` 校验 epoch。
- 或在管理页提供“退出所有设备”，删除该账号全部会话。
- 在 README 的“改密码”步骤中说明需要同时吊销会话。

---

## P2-10 畸形 `md_session` Cookie 触发 500

**证据**

- `worker/crypto.ts:64-77`：`verifyJson()` 直接对签名段调用 `b64uToBytes(sig)`；`atob` 对非法字符/非法 padding 会抛异常。
- `worker/auth.ts:53-65`：`getSession()` 没有 try/catch。
- `worker/http.ts:91-99`：非 `HttpError` 统一变成 500。

**影响**

请求带 `Cookie: md_session=a.b` 之类的畸形值时，会得到 500 并写入错误日志，而不是按未登录处理。不会绕过认证，但会造成噪音，且可被用来刷错误日志。

**建议**

- 在 `verifyJson()` 内对 `b64uToBytes(body/sig)` 加 try/catch，失败返回 `null`。
- 增加 token 结构/长度预校验。
- 补一个畸形 Cookie 的集成测试。

---

## P2-11 `/api/admin/session` 未登录可触发 KV 读取且无限流

**证据**

- `worker/index.ts:351-368`：未登录分支调用 `listCredentials(env)`，返回 `{ authenticated:false, passkeyCount }`。
- `worker/webauthn.ts:224-229`：`listCredentials()` 读取 KV 索引和每个凭据。
- 该路由没有 `enforceLimit`。

**影响**

匿名请求可以反复触发 KV 读取（成本/延迟），并获知通行密钥数量。前端每次加载/聚焦都会调用一次，正常使用没问题，但可被滥用。

**建议**

- 给 `/api/admin/session` 加轻量限流（例如 60/min/IP）。
- 未登录时不要读取凭据；单独提供“是否支持通行密钥登录”的轻量接口，或缓存数量。
- 前端只在需要展示登录表单时请求。

---

## P2-12 缺少 UI 测试、CI、lint/format（部分修复）

**现状（2026-11-29）**

- CI 已存在：`npm ci` → `biome lint` → `biome format` → `tsc`（worker/web/两套测试）→ `npm test` → `vite build`。
- Biome 已接入（`biome.json`、`.editorconfig` 2 空格；一次性格式化提交已列入 `.git-blame-ignore-revs`）。
- Vitest 已接入：`tests/unit` 230 例、`tests/integration` 37 例；`scripts/*-selftest.mjs` 保留为兼容入口。
- 已迁移 R2/S3/WebAuthn 契约测试，并按域拆分 auth/accounts/catalog；storage/shares/uploads/publish/browse 仍在旧脚本中。
- `scripts/drive-selftest.mjs` 已纳入版本控制。
- `worker/index.ts` 已拆分为路由/helper（约 96 行）；`BrowsePage` 已拆为容器 + hooks/展示组件。

**仍缺**

- `tests/web` 已有首批 6 文件 / 28 用例（通用 UI、剪贴板 hook、登录页、分享页）；预览对话框交互、上传队列状态机、权限路由、Storage/AdminUsers 页面级集成尚未覆盖。
- Playwright 冒烟（公开浏览、登录、私有上传、分享、发布）尚未排期。
- 剩余 drive 域尚未从 `scripts/drive-selftest.mjs` 迁出。

**建议**

- 按 `docs/testing.md` 补 Testing Library 用例。
- 迁移剩余 drive 域后再删除旧脚本；E2E 单独排期。

---

## P3-1 HEIC 预览破图

**证据**

- `web/src/util.ts:82` 把 `heic` 归为 `image`。
- `web/src/components/FileCard.tsx:60` 排除 HEIC 缩略图。
- `web/src/components/PreviewDialog.tsx:101-109` 对所有 `kind === 'image'` 直接渲染 `<img>`。

**影响**

HEIC 文件会显示破图，而不是“无法预览，请下载”。

**建议**

- 在 `isPreviewable()` 或 `PreviewDialog` 中排除 HEIC/浏览器不支持的格式，显示统一提示。
- 或引入转换服务/客户端解码（成本较高）。

---

## P3-2 摘要与详情的计数口径不一致

**证据**

- `web/src/pages/BrowsePage.tsx:300-301`：`folderCount` / `fileCount` 来自 `entries`（已加载页）。
- `BrowsePage.tsx:429-437`：摘要同时使用这些计数和 `stats.bytes`（整个子树）。
- `DetailsPanel.tsx:248-249`：文件夹详情同样混用已加载计数和全量大小。

**影响**

大目录会显示“3 个文件夹、5 个文件，合计 10 GB”，其中 3/5 只是当前页，10 GB 是全部；用户难以理解。

**建议**

- 用 `stats.files` / `stats.folders`（注意它们是递归计数）作为全量口径，并单独标注“当前页”。
- 或在 UI 上明确写“当前已加载 N 项 / 全量 M 项”。

---

## P3-3 收藏与最近页缺少移动端底部留白

**证据**

- `web/src/pages/FolderShortcutsPage.tsx:51-52`：外层 `Stack` 只有 `m`/`p`，没有底部安全区/导航高度留白。
- 移动端底部导航固定 56px + `safe-area-inset-bottom`（`Layout.tsx:138-183`）。

**影响**

列表最后几项可能被底部导航遮挡。

**建议**

加 `pb: { xs: 'calc(84px + env(safe-area-inset-bottom))', md: 2 }`，与 `BrowsePage` 保持一致。

---

## P3-4 单包偏大，页面未拆分

**证据**

- `npm run build`：`dist/assets/index-*.js` 675.67 kB，gzip 211.87 kB。
- `App.tsx` 同步导入 `BrowsePage`、`AdminPage`、`SharePage`、`Activity` 页面。
- `PreviewDialog` 顶部同步导入 `marked`、`DOMPurify`。
- 1002 个模块进入主 chunk。

**影响**

首屏（尤其是分享页）需要加载管理/预览等非必要代码；移动网络下 TTFB 后仍有较大下载量。

**建议**

- `React.lazy` 拆分 `AdminPage`、`SharePage`、`Share/Publish` 管理页、`PreviewDialog`。
- 将 `marked`/`DOMPurify` 延迟到首次打开 Markdown/README 时加载。
- 关注 Vite `manualChunks`，但不要过度拆分。

---

## P3-5 死代码与手动同步

**证据**

- `/api/config`（`worker/index.ts:229-232`）没有前端消费者。
- `web/src/passkeys.ts:84-89` 的 `listPasskeys()` 未被使用。
- `scripts/gen-theme.mjs:69-70` 只写 `theme.generated.json`；`web/src/m3.ts:1` 的注释却声称由脚本生成，实际需要手动同步。
- `README.md` 仍提到“表格”组件，但 `web/src/components/FileTable.tsx` 已删除。

**影响**

配置/主题/文档容易漂移；新开发者可能修改 `theme.generated.json` 却发现运行时不生效。

**建议**

- 删除未使用接口/函数，或真正接入。
- 让 `gen-theme.mjs` 直接生成 `web/src/m3.ts`，或让运行时读取 `theme.generated.json`。
- 更新 README 的组件描述。

---

## P3-6 公开 Markdown/README 可加载外部图片

**证据**

- `worker/http.ts:27-40` 的 CSP `img-src 'self' data: blob: https:`。
- `PreviewDialog.tsx:83-87` 与 `ReadmePanel.tsx:6-10` 使用 `marked` + `DOMPurify`，允许 `<img src="https://...">`。

**影响**

公开 README 或 Markdown 预览中的外链图片会由访客浏览器直接请求，泄露 IP/UA 等；内容本身由管理员上传，风险有限，但属于隐私面。

**建议**

- 预览时把外部图片替换为链接/占位，或通过同源代理加载。
- 若保留，需在文档中说明。

---

## P3-7 公开缓存导致覆盖/删除后短暂旧内容

**证据**

- `worker/r2.ts:205`：公开文件 `Cache-Control: public, max-age=300`。
- `worker/index.ts:283-300`：公开目录统计缓存 10 分钟。
- `README.md` 已说明文件响应可缓存 5 分钟，但未说明统计缓存。

**影响**

覆盖/删除公开文件后，已有缓存可能继续提供旧内容；统计也可能短暂不一致。属于性能与一致性的取舍。

**建议**

- 在 README 补充统计缓存说明。
- 如需更快一致性，给公开文件 URL 加版本查询参数，或使用 Cache API 的版本化 key + 主动清理。
- 不要在分享/私有响应前加缓存规则。

---

## P3-8 公开上传 token 长期留在 localStorage

**证据**

- `web/src/upload-queue.tsx`（原 `Uploader.tsx`，已删除）：公开上传使用 `localStorage`，私有使用 `sessionStorage`。
- `web/src/session.tsx:14-22`：登出只清理 `sessionStorage` 中 `md-private-upload:` 前缀。
- token 5 小时内可继续上传分片；但每个分片/完成请求仍会先校验账号权限，因此单独拿到 token 不能直接使用。

**影响**

共享设备上，登出后公开上传 token 仍保留。由于 part/complete 仍需要有效管理员会话，风险有限；但如果同一浏览器随后登录了另一个管理员会话，残留 token 仍可被复用。属于隐私/卫生问题，而非独立越权。

**建议**

- 登出时同时清理 `md-upload:` 前缀；或统一使用 `sessionStorage`。
- 在 token 中增加会话 ID 绑定，登出即失效（需要服务端会话校验）。

---

## P3-9 卡片内的键盘事件与嵌套控件冲突

**证据**

- `web/src/components/FileCard.tsx:67-75`：卡片容器统一监听 `Enter`（打开）和 `Space`（切换选择）。
- `FileCard.tsx:152-169`、`234-241`、`288-295`、`350-369`、`380-387`：复选框和“更多操作”按钮都嵌在这个 `role="button"` 容器内。
- `commonSx`（`FileCard.tsx:171-179`）把整个卡片做成可聚焦按钮。

**影响**

键盘用户把焦点移到“更多操作”或复选框后按 Enter/Space，事件会先冒泡到卡片容器并被拦截，可能执行“打开文件/切换选择”，而不是激活当前控件。嵌套 interactive 元素本身也不符合 ARIA 规范。

**建议**

- 用真正的链接/按钮作为卡片主操作区域，把复选框、菜单按钮放在其**外部**（或使用 `stopPropagation` 处理键盘事件）。
- 或者只在卡片主内容区域绑定 `onKeyDown`，并在事件目标不是容器本身时直接返回。
- 补键盘操作测试（Tab → 菜单 → Enter；Tab → 复选框 → Space）。

---

## 设计取舍（非缺陷，但需要知晓）

以下行为是有意为之，不建议当作 bug 处理，但应在文档/UI 中说明：

1. **单管理员**：没有注册、成员登录、ACL；`member` 只是预留。
2. **单 DO 状态**：所有私有目录/会话/分享写操作串行；适合个人盘，不适合高并发多租户。
3. **单目录 500 项**：超出用“加载更多”；排序/筛选只对已加载页生效（见 P2-2）。
4. **公开文件 5 分钟缓存 / 统计 10 分钟缓存**：覆盖/删除后可能短暂旧内容。
5. **无 PWA、无缩略图、无在线解压、无跨目录移动文件夹**：当前范围外。
6. **上传必须 >0 字节**；空文件不能上传。
7. **公开区上传/管理仅管理员**；访客只读。
8. **分享只支持单文件**，不支持目录、下载次数上限、收件人账号。
9. **发布单任务串行**；大文件会占用队列，但进度持久化。
10. **Cloudflare Web Analytics 被 CSP 拦截**：不影响功能。

---

## 建议修复顺序

1. **P1-1**：先修跨目录删除，避免真实数据事故。
2. **P1-2**：修 WebAuthn challenge 重放，或先改文档。
3. **P1-3**：公开上传完成幂等，减少“上传成功但报错”。
4. **P2-1 + P2-4 + P2-5**：统计缓存、multipart 生命周期、Cron 清理，控制 R2/DO 成本。
5. **P2-2 + P2-3 + P2-7**：大目录体验、错误文案、文件/目录同名。
6. **P2-6 + P2-8**：明确单管理员定位，或补齐成员与配置接入。
7. **P2-12**：补 UI 测试/CI，防止后续重构回归。
