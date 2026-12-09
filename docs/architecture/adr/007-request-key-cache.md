# ADR-007：RequestKey 与 Cache

状态：Accepted

RequestKey 包含 provider、method、canonical URL、body hash、response type、cache scope、vary headers hash 与 session scope id。公开 GET 可 public cache/dedupe：L1 为页内内存，L2 为 IndexedDB 中带版本前缀、过期时间和 negative 标记的可丢弃条目，最多保留 500 条且最长 30 天；登录 GET 仅 session 内存范围，认证数据不得落入 L2。修改请求默认不缓存也不通用合并。凭证原值不得进入 key、缓存、日志或 Diagnostics。

**115 列表徽章会话缓存例外**：仍严禁将 115 登录态匹配结果写入 L2 `IndexedDB`、`localStorage` 或任何跨会话/跨标签页持久化存储（含 WebDAV 同步与诊断日志）；仅允许在当前标签页 `sessionStorage` 中按 `origin` 与 `accountId` 隔离缓存脱敏的 115 列表徽章展示摘要，关闭标签页即销毁，且严禁存储 `fileId`、`videoId`、`pickCode`、`folderId`、文件名、路径、直链或任何凭证。
