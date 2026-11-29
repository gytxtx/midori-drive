# 小绿网盘（midori-drive）术语表

部署在 Cloudflare Workers 上的自托管网盘：公开区匿名浏览，登录用户拥有各自的私有空间，文件内容存放在对象存储，元数据存放在 Durable Objects。

## Language

**空间（Space）**:
访问边界。公开区对匿名访客可读，私有空间必须登录。空间不是物理位置。
_Avoid_: 区、盘、bucket

**存储后端（Backend）**:
一份对象存储及其访问配置：类型（R2 / S3 兼容）、端点、桶、凭证、签名选项。同一个后端可以被多次挂载。
_Avoid_: 存储、桶、provider、S3

**挂载（Mount）**:
把某个存储后端的根前缀映射到空间的根目录或具名顶层目录，带可写、启用和排序标记。
_Avoid_: 盘、location、storage、卷

**根挂载（Root mount）**:
挂载名为 `/` 的挂载。它的内容直接出现在空间根目录，逻辑路径从挂载内相对路径开始。每个空间最多一个。
_Avoid_: 默认盘、主挂载

**具名挂载（Named mount）**:
挂载名不是 `/` 的挂载。挂载名就是逻辑路径的第一段，例如 `/r2/docs`。
_Avoid_: 子盘、目录挂载

**逻辑路径（Path）**:
空间内用户可见的文件或目录路径。具名挂载的路径以挂载名开头，根挂载从空间根目录开始。私有路径只在所属账号的树内唯一。
_Avoid_: key、对象键、URL 路径

**私有空间 / 账号树（Owner tree）**:
某个账号在某个挂载下的目录树，由 `private_entries.ownerId` 标识。不同账号可以有相同的逻辑路径而互不影响。
_Avoid_: 私有区、共享目录

**账号（Account）**:
用户名、密码哈希、角色、状态、显示名和容量限额的集合。登录标识不可修改；成员只能访问自己的私有空间，管理员可以通过 `account` 参数访问任意账号的空间。
_Avoid_: 用户、管理员、owner

**邀请（Invite）**:
管理员生成的一次性注册链接，7 天有效、可撤销，数据库只保存码的 SHA-256 哈希。
_Avoid_: 注册码、邀请码、token

**对象键（Object key）**:
存储后端内部的实际键，与逻辑路径解耦；移动文件不改对象键。
_Avoid_: 路径、文件名

**修订（Revision）**:
一次对象写入的标识，用于确认当前对象仍是引用建立时的那一次写入。R2 使用原生 `version`；S3 使用 `midoriUploadId`，缺失时回退 ETag。只在同一个挂载内可比。
_Avoid_: 版本号、ETag、version

**写入 ID（Write ID）**:
上传或发布时写入对象元数据的应用级标识（`midoriUploadId` / `midoriPublishId`）。用于崩溃恢复、重复完成识别和 S3 修订。
_Avoid_: 上传 ID、multipart ID

**前缀修订（Prefix revision）**:
挂载的 `prefixRevision`。切换根前缀时递增，上传令牌、导入游标和发布任务都绑定它；旧操作不能写入新前缀。
_Avoid_: 版本、generation

**私有目录索引（Private catalog）**:
`private_entries` 及其 pending/cleanup 辅助表。它是私有区目录的唯一事实来源，不通过列对象存储推导目录。
_Avoid_: 文件表、索引缓存

**挂载卸载（Unmount）**:
把挂载的 `enabled` 置为 0。索引和数据保留，但目录、文件和分享暂停访问；恢复后按原路径重新可用。
_Avoid_: 删除、移除

**发布（Publish）**:
把私有区的文件复制到公开区的动作，产生一份独立对象。
_Avoid_: 上传、同步、移动

**分享（Share）**:
指向私有区单个文件的免登录链接，绑定逻辑路径、对象键与修订。
_Avoid_: 外链、公开链接

**统计（Stats）**:
目录的文件数、文件夹数和字节数。公开区通过递归列对象计算，私有区通过 SQL 索引计算；`complete=false` 表示达到扫描上限。
_Avoid_: 大小、用量

**容量限额（Quota）**:
每个账号的私有区字节上限。`null` 表示不限额；配额检查同时覆盖启用和暂存的私有索引。
_Avoid_: 磁盘大小、上限

**账号范围（Account scope）**:
管理员通过 `?account=<id>` 选择要查看的账号树。成员只使用自己的账号范围。
_Avoid_: 代理、模拟登录

**改密门禁（Password change gate）**:
管理员重置密码后设置的 `must_change_password`。服务端只放行改密、会话、登出、个人资料和退出其他会话接口，直到用户设置新密码。
_Avoid_: 强制登录、临时密码

**限流（Rate limit）**:
本地内存窗口 + 16 分片 `RateLimiter` Durable Object + 平台 Rate Limiting binding 兜底。超限返回 429 和 `Retry-After`。
_Avoid_: 节流、配额
