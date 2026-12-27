# ADR-007：RequestKey 与 Cache

状态：Accepted

RequestKey 包含 provider、method、canonical URL、body hash、response type、cache scope、vary headers hash 与 session scope id。公开 GET 可 public cache/dedupe：L1 为页内内存，L2 为 IndexedDB 中带版本前缀、过期时间和 negative 标记的可丢弃条目，最多保留 500 条且最长 30 天；登录 GET 仅 session 内存范围，认证数据不得落入 L2。修改请求默认不缓存也不通用合并。凭证原值不得进入 key、缓存、日志或 Diagnostics。

**115 列表徽章会话缓存例外**：仍严禁将 115 登录态匹配结果写入 L2 `IndexedDB`、`localStorage` 或任何跨会话/跨标签页持久化存储（含 WebDAV 同步与诊断日志）；仅允许在当前标签页 `sessionStorage` 中按 `origin` 与 `accountId` 隔离缓存脱敏的 115 列表徽章展示摘要，关闭标签页即销毁，且严禁存储 `fileId`、`videoId`、`pickCode`、`folderId`、文件名、路径、直链或任何凭证。

**PR 5 手选目标目录偏好与匿名公共源缓存白名单例外（联动 ADR-015）**：用户主动选择的目标目录偏好（`jhs_one115_smart_actor_prefs_v1`，以及 `jhs_one115_web_settings_v1` 中的 `oneOneFiveOrgTargetDir` / `oneOneFiveActorFolderRoot`）与匿名公共源缓存/只读摘要（`jhs_one15_public_meta_cache_v1`、`jhs_one15_web_summary_v1`）不属于 115 登录态响应或目录清单缓存，全部留驻本机 GM 键并严禁进入 `src/core/migration.js` 的 `PORTABLE_DATA_KEYS`；仍绝对禁止持久化 115 `fileId`、`videoId`、`pickCode`、目录文件清单、播放直链或 Cookie。
