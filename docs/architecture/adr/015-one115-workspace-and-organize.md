# ADR-015 115 跨标签页离线整理、站内适配、媒体库多协议扩展与匿名磁力验车边界

- **Status**: Accepted
- **Scope**: 7.0 `develop`（基于 `5193736`；扩展 ADR-005、ADR-006、ADR-007、ADR-008、ADR-009、ADR-010、ADR-011、ADR-013）

## Decision

1. **跨标签页接力替代常驻后台（PR 2）**：用户脚本运行于页面沙箱无 Service Worker。离线整理任务经 `SERVICE.storage` 持久化为按 `accountId` 隔离的 `version: 1` 队列（`jhs_one15_organize_jobs_v1`）；同 Origin 借 `navigator.locks` 秒级接管，跨 Origin 经共享 Leader 租约（20s TTL、6s 续租、300ms settle 回读确认）互斥接力；无 `navigator.locks` 时遵循 ADR-013 暂停自动整理并明示原因。
2. **写操作保守防呆、认证缓存不落盘与事务版本隔离（PR 1–5）**：所有含副作用、外部第三方流量或主动打断流的新能力默认关闭；115 登录态匹配严格遵守 ADR-007，严禁将匹配结果写入 L2 `IndexedDB`、`localStorage` 或任何跨会话/跨标签页持久化存储（不建持久资产库，通过既有字幕上传记录、离线任务队列与影片下载状态零存储复用辅助展示），仅允许在当前标签页 `sessionStorage` 中按 `origin` 与 `accountId` 隔离缓存脱敏的 115 列表徽章展示摘要（关闭标签页即销毁；严禁存储 `fileId`、`videoId`、`pickCode`、`folderId`、文件名、路径、直链或凭证）；115 删/移/改名强制 `expectedAccountId` 校验、`retryCount: 0`、回收站软删（`rb/delete`）与清理安全锁；`ensureFolderPath` 默认 `create: false` 只读；字幕覆盖事务升级 `RECORD_VERSION = 2`（兼容 v1、对 `version > 2` fail-closed），仅在终态记录允许覆盖且必须先经 SHA-1 核实新文件落地后再软删旧同名文件；目录收藏、整理队列、跨源只读摘要与限时直链均留本机，不进入 WebDAV 同步或诊断日志。
3. **115 设置二级弹窗化与 `115.com` 宿主隔离（PR 1 & PR 5）**：维持 8 个主设置分类与云盘 `115` 组单屏视口门禁，将重型子配置收敛为 4 个 `openOwnedDialog` 二级弹窗回写 `FullSettingsSession` 草稿；`115.com` 通过新增 `One115HostAdapter`（覆盖新旧 DOM + `iframe[rel="wangpan"]` + 单实例防重 + 网格回避）接入，保留 `--jhs-*` 主题与 UI 基元但跳过主站宿主布局覆盖，跨源配置与限容只读摘要（`jhs_one15_web_summary_v1`）通过 GM 共享存储桥接并联动失效。
4. **复用 `media-library` 扩展多协议与匿名零泄露磁力验车（PR 6）**：不另建平行媒体库系统，将 `src/integrations/media-library/` 抽象为 `probe / collectItems / resolveItemLink` 深 Seam，接入 `fnos`（串行 `/emby` 探测 + `/v/{movie|tv}/{id}`）与 `webdav`（有界 BFS `PROPFIND Depth: 1`）并向 Emby/Jellyfin/fnOS 统一开放加密存储的账号密码认证（AccessToken 仅驻内存 6h），完全复用现有 `jhs_media_connections_v1` 加密 DAG 与 owner-scoped `user-local` 动态授权；磁力验车预览作为独立匿名 `builtin-public` 集成接入，强制剥离磁链 `dn=`/`tr=` 至最小 `btih`、禁用 Cookie 与 `innerHTML`、截图强制 `no-referrer` 且默认关闭。

## Consequences

- 保持了 JHS 7.0 零架构豁免与 2.0 MB 打包硬上限内的健康余量。
- 当浏览器关闭全部匹配 JHS 的标签页时，后台离线整理会安全暂停并于下次打开任意 JHS 页面时自动续跑。
- `PotPlayer` 直链依赖 115 客户端非公开接口，上游协议变更时通过一键回退 `115vod` 官方网页保证播放可用性。
