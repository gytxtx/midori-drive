# 六条审查线详细清单

每条线按「先读不变量 → 找破坏点 → 给触发路径」的顺序工作。清单是起点，不是上限；发现清单外的问题同样有效，但必须给证据。

---

## Lane 1 存储与数据一致性

**范围**：`worker/private-catalog.ts`、`worker/drive-state.ts`、`worker/mounts.ts`、`worker/storage-runtime.ts`、`worker/publish.ts`、`worker/shares.ts`、`worker/backends/**`

**对应不变量**：`ARCHITECTURE.md` §5.7、§12.2–12.3、§13.4。

检查项：

1. **单一事实来源**：是否有人直接写 `private_entries` / `private_pending` / `private_cleanup` 而绕过 `PrivateCatalog.write()` 串行队列；事务内是否混入 `await` 导致语句间不再原子。
2. **先意图后动作**：覆盖、删除、移动是否先写 pending 并 `sync()` 再动对象存储；`recover()` 对「对象存在/不存在 × writeId 匹配/不匹配」四种组合是否都有确定结果；崩溃窗口是否会丢索引或留孤儿对象。
3. **修订绑定**：`shares` / `publish.jobs` 的 `objectKey + version` 是否在读取时重新校验；移动后 `shares.path` 是否同步；覆盖/删除后旧链接是否必然失效。
4. **对象键归属**：`objectOwner()` 与 `.versions/<uuid>` 避让，在「移动后旧键仍被引用」「同键重复上传」「跨挂载」下是否仍成立。
5. **挂载状态**：`enabled` 是否在所有数据面入口强制（列目录、读文件、分享元数据、分享下载、发布目标）；`writable` 是否覆盖上传、建目录、移动、删除、发布；卸载后是否还有路径能读到对象。
6. **挂载改名**：是否二进制前缀匹配（不是 `LIKE`）、是否按 `mountId` 限定、是否修隐式根行的 `path/parent/name`；大小写不同/含 `_` `%` 的挂载名是否有回归测试。
7. **前缀切换**：`private_inactive_entries` 的暂存与恢复，是否与分享、统计、上传 token、发布任务、快捷方式一致；切换期间在途写入是否被拒绝。
8. **删除后端**：级联清理 `private_entries` / pending / cleanup / shares 是否原子；是否可能误删其他后端的记录。
9. **账号维度**：私有查询是否都带 `ownerId`；管理员 `?account=` 是否只扩大读/管理范围，而不改变对象键归属或 allow 代成员分享。
10. **SQL 与规模**：`ensureColumn` 迁移是否幂等；热查询是否有索引（`parent` 分页、`path` 范围统计）；`LIMIT 501` / `20001` 边界是否与前端分页假设一致。
11. **跨 DO 一致性**：`DriveState` ↔ `PublishQueue` 调用失败、重试、alarm 重入时是否有补偿；单例假设是否被新代码打破。

---

## Lane 2 认证授权与安全

**范围**：`worker/auth.ts`、`worker/webauthn.ts`、`worker/shares.ts`、`worker/http.ts`、`worker/crypto.ts`、`worker/ratelimit.ts`、`worker/limiter.ts`、`worker/limits.ts`、`worker/routes/**`、`worker/index.ts`

**对应不变量**：`ARCHITECTURE.md` §4.1、§6.2、§6.5、§8、§13.2。

检查项：

1. **路由门禁**：`/api/private/*` 未登录访问未知路径返回 401 而非 404；`privateReadRoutes` / `privateWriteRoutes` 是否覆盖新增路由；first-match-wins 顺序（`/api/share/` 在 `/api/shares` 前，具体 passkey 路由在通配前）。
2. **Origin/CSRF**：每个写接口是否 `assertOrigin`（含 logout、邀请、配额、挂载、abort）；Cookie 的 `HttpOnly/Secure/SameSite/Path`；分享 Cookie 是否路径受限。
3. **会话**：HMAC 失败、畸形 Cookie、过期、账号禁用、改密后的处理；`revoke-others` 是否真吊销；会话 token 是否绑定 `sessions.id + accountId`；是否存在会话固定。
4. **WebAuthn**：challenge 是否服务端一次性（原子消费）、是否绑定 `accountId`、是否校验 `type/challenge/origin/rpIdHash/UP/signCount`；注册与登录 challenge 是否隔离；成功后是否清 `md_chal`；`allowCredentials` 是否按账号过滤。
5. **分享**：密码 proof 是否 HMAC + `timingSafeEqual`；每次请求是否重校验撤销/到期/版本；解锁限流是否同时按 IP 与链接；`views` 是否可被匿名刷高。
6. **输入与路径**：`normalizeRel` / `assertObjectName` / `keyFor` 对 `..`、反斜杠、控制字符、超长段、UTF-8 超 1024 字节的处理；是否双重 URL 解码；`?account=` 是否校验存在与类型。
7. **密钥与令牌**：S3 凭证信封 AAD 是否绑定 `backendId`、轮换路径是否明确、接口是否回显；`SESSION_SECRET` 的用途域（会话/分享/上传/挑战）是否可互相冒用；上传 token 是否绑定 operator + owner + 挂载前缀修订 + 过期。
8. **限流**：未认证昂贵端点（`/api/size?fresh=1`、`/api/search`、`/api/admin/session`、分享解锁、`/api/join`）是否覆盖；超限是否 429 + `Retry-After`；DO 故障降级到平台 binding 时是否可被用来绕过窗口。
9. **响应与内容**：CSP、`nosniff`、`X-Frame-Options`、非安全类型强制 attachment、SVG sandbox、私有/分享 `no-store`；CORS 是否只对允许源。
10. **账号生命周期**：邀请码是否只存哈希、一次性、可撤销、7 天；最后一名管理员是否不能被禁用/降级；禁用是否立即吊销会话；临时密码是否强制改密。

---

## Lane 3 上传、发布与生命周期

**范围**：`worker/upload.ts`、`worker/upload-token.ts`、`worker/publish.ts`、`worker/limits.ts`、`worker/routes/transfer*`、`worker/routes/publish*`、`worker/backends/s3/**`、`worker/r2.ts`、`web/src/upload-queue.tsx`（协议部分）

**对应不变量**：`ARCHITECTURE.md` §6.3、§6.6、§6.7、§12.3、§12.7。

检查项：

1. **init**：大小边界 `(0, 244 GiB]`、对象名、父路径文件/目录冲突、覆盖检查、恢复会话的匹配键（操作者、目标账号、挂载及前缀修订、路径、大小、mtime）；超出 `MAX_PARTS` 的拒绝时机。
2. **part**：分片号范围、预期长度、独占 claim 过期、重复/并发分片、流式不整块缓冲、`Content-Length` 转发。
3. **complete**：公开与私有的幂等（`midoriUploadId` / `writeId`）；版本变化且元数据匹配时是否判定为「上次成功」；分片列表是否完整；与 abort 的竞态。
4. **abort**：过期 token 是否允许；在途分片与 complete 的处理；Cron 终止 multipart 的失败项是否留待重试。
5. **发布队列**：目标/源版本二次校验、`.versions` 避让、`serializePublicWrite` 串行化、alarm 每次一片、失败分类（`SOURCE_CHANGED` / `DESTINATION_CHANGED` / `COPY_FAILED`）与可重试性、`midoriPublishId` 崩溃恢复。
6. **S3 适配器**：SigV4 规范化、`UNSIGNED-PAYLOAD`、重试仅限可重放请求、`ListObjectsV2` 分页与编码、`DeleteObjects` 校验和、`CopyObject` 条件（同后端同桶 ≤5 GiB）、错误码映射；60 秒适配器缓存与卸载/改名的可见性。
7. **成本放大**：递归 listing、`fresh=1`、搜索分页扫描、未完成 multipart、预览整文件读取；是否有可被匿名放大的路径。
8. **前端协议一致性**：续传缓存键与 TTL、公开用 `localStorage` / 私有用 `sessionStorage`、登出/401 清理、重试是否复用 token。

---

## Lane 4 前端数据流与竞态

**范围**：`web/src/pages/browse/**`、`web/src/components/browse/**`、`web/src/upload-queue.tsx`、`web/src/session.tsx`、`web/src/account-scope.tsx`、`web/src/App.tsx`、`web/src/api.ts`、`web/src/pages/**`

**对应不变量**：`ARCHITECTURE.md` §7.3–7.4、`docs/ui-guidelines.md` §8。

检查项：

1. **对话框归属**：删除、新建、移动、分享、发布的目标是否保存为快照（path + entry），而不是提交时读当前渲染闭包；目录/账号切换时是否重置所有 pending 状态（P1-1 同类）。
2. **请求竞态**：`AbortController`、过期响应丢弃、`reloadToken` / `fresh` 是否一次性、分页游标是否与目录/筛选/账号绑定；快速切换目录或账号时的旧响应。
3. **选择模型**：`Set<"type:name">` 的一致性；全选/反选、Shift 范围、筛选后隐藏项、跨目录残留、`account` 切换后是否清空。
4. **账号 scope**：每个私有 API、文件 URL、上传目标是否带 `account`；管理员切换账号时缓存、选择、对话框、统计是否重置；成员是否会漏带或误带。
5. **上传队列**：状态机 `queued → uploading → done | error | canceled`、并发上限、取消/重试、组件卸载、重复文件、目录上传路径恢复、完成事件匹配。
6. **会话**：跨标签页登出、401 事件、过期计时、权限路由、member 访问 `/admin` 的重定向。
7. **存储契约**：`md-*` 键与事件语义不得改；新增键是否有清理路径；登出是否清理上传缓存。
8. **性能与内存**：1 MB 文本上限、CSV 200×30、大列表是否无界渲染、预览对象是否及时释放。
9. **错误处理**：是否统一走 `errorMessage()`；静默失败是否只出现在非关键统计/装饰。

---

## Lane 5 界面规范与无障碍

**范围**：`web/src/components/**`、`web/src/pages/**`、`web/src/theme.ts`、`web/src/m3.ts`、`web/src/styles.css`、`docs/ui-guidelines.md`

**对应规范**：`docs/ui-guidelines.md` 全文、`ARCHITECTURE.md` §7.5。

检查项：

1. **页面骨架**：主 Layout 页面是否用 `PageContainer`（`BrowsePage` 例外）、管理页是否用 `AdminShell`、标题是否 `PageHeader`、卡片是否 `SectionCard`。
2. **三态**：空态 `EmptyState`、页面错误 `ErrorAlert`、加载 `LoadingState`；是否还有裸 `Typography` / `Alert severity="info"` / 各处手写 `CircularProgress`。
3. **错误文案**：是否还直接展示服务端 code；是否新增本地错误码字典；是否用 `errorMessage(error, overrides)`。
4. **Dialog**：`aria-labelledby`/`aria-label`、`busy` 禁用与进度、危险操作 `color="error"`、结构（Title → Content → Alert → Actions）、一次性结果是否用 `CopySecretDialog`。
5. **设计 token**：颜色是否只来自 `m3.ts` / MUI 语义 / `--md-sys-color-*`；圆角是否用 `mdRadius`；间距是否 8px 网格；字号是否用 MUI 变体；是否新增散落 hex 或一次性数值。
6. **响应式**：`md` 导航切换、`lg` 信息密度、底部 `calc(88px + env(safe-area-inset-bottom))`、触控目标 ≥44、网格 2 列。
7. **无障碍**：图标按钮 `aria-label`、导航 `aria-current`、切换 `aria-pressed`、自绘可点击元素 Enter/Space、`:focus-visible`、动态结果 `aria-live="polite"`、表单错误关联、`prefers-reduced-motion`。
8. **嵌套交互**：`role="button"` 容器内是否嵌复选框/菜单按钮，键盘事件是否冒泡冲突，是否符合 ARIA。
9. **主题一致性**：dark 对比度、`theme-color` 与 `m3.light.surface` 同源、CSS 变量与 MUI palette 不漂移。

---

## Lane 6 工程、测试与文档漂移

**范围**：`ARCHITECTURE.md`、`README.md`、`ISSUES.md`、`GLOSSARY.md`、`docs/**`、`tests/**`、`scripts/**`、`.github/workflows/**`、`wrangler.jsonc`、`package.json`、`tsconfig*.json`

检查项：

1. **基线**：`check` / `lint` / `format:check`（必要时 `test` / `build`）的结果与首个失败；失败是否被文档声称通过。
2. **架构文档漂移**：§3 目录结构、§4.2 路由表、§9.1 绑定表、§12.6/§13.7 代码落点是否与 `worker/`、`web/`、`wrangler.jsonc`、`worker/types.ts` 一致；测试数量、文件行数、命令是否过时。
3. **README/ISSUES 漂移**：命令、组件名、缓存策略、已修复状态是否与代码一致；`ISSUES.md` 的「当前未修复」是否仍然有效。
4. **测试缺口**：`docs/testing.md` §5 的「待迁移」列表是否仍准确；新增/改动模块是否有对应层测试；断言是否只到 200/500；是否存在顺序耦合、全局 `fetch` 替换、真实计时等待。
5. **CI 门禁**：`npm ci → lint → format:check → check → test → build` 是否都跑；Node 版本与 `engines`/`.nvmrc` 是否一致；是否有未纳入的测试项目。
6. **死代码与重复**：未使用导出/接口/组件（如只服务旧路径的 helper）；三种游标、后端解析、`ensureColumn`、错误映射是否重复实现并已漂移。
7. **配置一致性**：`wrangler.jsonc` 绑定 vs 手写的 `worker/types.ts` vs 文档；`Env` 变更是否手动同步（项目不使用 `wrangler types`）；`triggers.crons` 与 `scheduled()` 是否对应。
8. **可维护性热点**：超长文件/函数、循环依赖（`DriveState` ↔ `PrivateCatalog`）、隐式契约（字符串键的状态、`guarded()` 形状）。
9. **依赖与运行时**：`package.json` 声明与实际 import 是否一致；`allowScripts`、`engines`、`@cloudflare/workers-types` 版本是否匹配。

---

## 跨线去重规则

- 同一根因（例如「挂载卸载后仍有路径可读」）可能同时出现在 Lane 1 和 Lane 2：保留 Lane 1 的存储证据 + Lane 2 的入口证据，合并为一条，标注 `跨 Lane 1/2`。
- 文档漂移如果只是代码缺陷的副作用（例如路由新增但文档未更新），并入该缺陷的「建议」，不单列 P3。
- 前端竞态若根因在服务端契约（例如接口非幂等），归 Lane 3，Lane 4 只写触发路径。
