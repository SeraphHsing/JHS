# ADR-015 115 跨标签页离线整理、站内适配、媒体库多协议扩展与匿名磁力验车边界

- **Status**: Accepted
- **Scope**: 7.0 `develop`（扩展 ADR-005、ADR-006、ADR-007、ADR-008、ADR-009、ADR-010、ADR-011、ADR-013；多协议媒体库扩展属于后续规划 / 未实施边界）

## Decision

1. **跨标签页接力替代常驻后台**：用户脚本运行于页面沙箱无 Service Worker。离线整理任务经 `SERVICE.storage` 持久化为按 `accountId` 隔离的 `version: 1` 队列（`jhs_one115_organize_jobs_v1`）；同 Origin 借 `navigator.locks` 秒级接管，跨 Origin 经共享 Leader 租约（20s TTL、6s 续租、300ms settle 回读确认）互斥接力；无 `navigator.locks` 时遵循 ADR-013 暂停自动整理并明示原因。
2. **写操作保守防呆、认证缓存不落盘与事务版本隔离**：所有含副作用、外部第三方流量或主动打断流的新能力默认关闭。115 登录态匹配严格遵守 ADR-007，严禁落入 L2 `IndexedDB`、`localStorage` 或任何跨会话/跨标签页持久化存储（仅允许在当前标签页 `sessionStorage` 按 `origin` 与 `accountId` 隔离缓存脱敏的列表徽章展示摘要，关闭标签页即销毁，严禁存储 `fileId`、`videoId`、`pickCode`、`folderId`、文件名、路径、直链或凭证）。115 删/移/改名强制 `expectedAccountId` 校验、`retryCount: 0`、回收站软删（`rb/delete`）与清理安全锁；`ensureFolderPath` 默认 `create: false` 只读；字幕覆盖事务为 `RECORD_VERSION = 2`（兼容 v1、高版本 fail-closed），先经 SHA-1 核实新文件落地后再软删旧同名文件。
   - **本机 GM 键边界（全部严禁进入 `PORTABLE_DATA_KEYS`）**：`jhs_one115_organize_jobs_v1`（整理队列）、`jhs_one115_folder_pins_v1`（账号隔离常用钉选，上限 10 条）、`jhs_one15_web_summary_v1`（跨源只读摘要，上限 2000 头像 / 3000 作品）、`jhs_one15_public_meta_cache_v1`（匿名公共元数据缓存，30 天命中 / 5 分钟缺失 / 1500 条 LRU）、`jhs_one115_web_settings_v1`（跨源设置桥）、`jhs_one115_smart_actor_prefs_v1`（智能归档手选偏好）。其中手选目标目录偏好与匿名公共源缓存按 ADR-007 白名单例外处理，仍严禁持久化 115 `fileId`、`videoId`、`pickCode`、目录文件清单、播放直链或 Cookie；`#clean-all` 仅清理摘要与公共缓存。
3. **115 设置二级弹窗化、`115.com` 宿主隔离与跨源桥**：维持 8 个主设置分类，仅在宽屏将云盘容器放宽至 `min(780px, 100%)` 以 4 列承载整理、刮削、演员匹配与站内增强 4 个 `openOwnedDialog` 二级弹窗。`115.com` 通过 `One115HostAdapter`（覆盖现代 SPA 与经典版、按 `classifyOne15Frame` 早退与可重入 `observeFrameRoleChange`、按需 `pickCode` 仅驻页内内存 `Map`）接入，跳过主站宿主布局覆盖。顶栏设置气泡滑块按 `200ms` 节流写入跨源设置桥，「前往主站打开完整设置」通过 `GM_openInTab` 打开主站，严禁在 `115.com` 调用 `openSettingsUi`。`jhs_one115_web_settings_v1` 物理分离 `writable`（20 项）与 `projection`（11 项），经 `(epoch, seq)` CAS 字段级合并（导入后递增 `epoch`）；`subtitle-workspace` 扩站至 `one115` 并仅接收内存只读设置代理；防盗链图片经引用计数池与 `preferLocalDocument: true` 本 frame 灯箱安全回收。`src/features/catalog.js` 注册 `one115-web` 与按需命令清单 `one115-manual-offline` 等共 `34` 项 Feature。
4. **离线标准媒体库刮削包、伴生封面与脱敏观测边界**：
   - **纯核心规则与命名分流**：`src/core/one-one-five-scrape-nfo.js` 零 DOM/I/O，缺关键字段拒写空壳 NFO；独立作品目录（`folder`、`fc2-cd`、`merged`）输出 `movie.nfo`（含 `<uniqueid type="jhs" default="true">` 标识）、`poster.jpg`、`fanart.jpg`、可选 `thumb.jpg` 及可选 `extrafanart/fanart1..N.jpg`（`1..15`）；共享目录（`flattenPlan.enabled`、`flat`、`flat-bundle`）按去重视频基名输出伴生文件且禁建 `extrafanart/`。
   - **公共源隔离与匿名二进制拉取**：`OneOneFiveScrapeService` 经白名单 `buildPublicProviderRef` 隔离公共源引用（仅传 `carNum`、非空 `providerId` 及仅 `javdb` 时传 `movieId`），阻断跨源 URL 误报降级。图片拉取强制 `anonymous: true`、`arraybuffer`、`cacheScope: "none"`、`5 MiB` 上限、公网 HTTPS 重定向复检与响应 MIME/魔数校验；不调用 `media-library` 且不将刮削资产写入 IndexedDB。缺 `titleZh` 时仅经 `translation.peekCached` 读取既有译文缓存。
   - **Canvas `3:4.26` 裁切、上传事务与四参建夹**：仅标准海报启用 `portrait: true` 裁切（常规右对齐、FC2 居中、竖图直传），伴生封面默认 `portrait: false` 优先转码 JPEG，无 Canvas/解码环境降级直传并记录 warning。写入遵循先核实落地（`!remoteSha1 || remoteSha1 === localSha1`）再软删旧同名文件；`extrafanart` 必须先下到有效剧照后，再调用四参 `offline.createFolder("one115", "extrafanart", targetFolderId, context)`（`context` 含 `{ scope, expectedAccountId }`）。自动刮削在整理终态以 `skip` 模式运行并对 `RATE_LIMITED`/非切号 `AUTH_REQUIRED` 柔性降级保留 `Done`；手动补刮以 `overwrite` + `forceRefreshMeta` 运行且不将 `Done` 覆写为 `Blocked`；选择器批量封面在内存复用字节并全程持有占位锁防误关与并发冲突。
   - **共享线性 XML 脱敏与 OSS `403` 观测边界**：`src/core/one-one-five-diagnostic-redact.js` 提供共享纯核心 `redactSensitiveXmlTags(text)`，单趟线性扫描覆盖 `StringToSign`、`SignatureProvided`、`OSSAccessKeyId`、`AWSAccessKeyId`、`Message` 五类标签（含大小写不敏感、自闭合与嵌套深度）。`sampleinitupload.php` 与 OSS `POST` 均以 `"text"` 接收，Step 2 仅白名单提取 `<Code>` 与 `x-oss-request-id` 并抛出非 `AUTH_REQUIRED` 的 `OPERATION_FAILED`（命中 `upload-oss` `403` 时短路同轮后续上传与空建夹并保留前序摘要）。**在获取真实 userscript 路径上的 OSS `403` XML `<Code>` 实测样本前，维持上传报文与 `requestOptions` 不变**，不改动 `src/services/http-service.js` 全局鉴权契约。
5. **离线提交前零建夹、精确时间戳与同磁力幂等去重**：
   - 推送前严格只读由深向浅探测已存在目录，严守**离线提交前零建夹**；提交前快照上限收紧为 `MAX_BEFORE_DIR_PAGES = 2`，残缺快照拆分为 `before-snapshot-truncated` 与 `before-snapshot-failed`（兼容遗留 `before-snapshot-incomplete`）。
   - `pick115CreateTime` 按 `[tp, te, t, create_time]` 优先取精确 Unix 秒/毫秒时间戳；`parse115TimestampMs` fail-closed 仅接受正数时间戳与带显式时区的完整 ISO-8601 字符串，否则返回 `NaN` 退回人工确认。
   - `files/search` 对合法纯数字 `cid` 可选透传，同时保留本地 `parentFolderId`/`folderId === targetFolderId` 复检以防子目录穿透。
   - `listDirectoryPages` 非空页指纹统一使用 `JSON.stringify([fileId, folderId, name])` 防分隔符碰撞；同目录兄弟已持有 ID 拆分为 `claimedRootIds` 与 `claimedMergedChildIds`，保障同番号不同磁力任务并存。`enqueue` 仅按 `accountId` 加归一化 `infoHash`/`taskId`/`resourceUrl` 幂等去重，严禁按番号去重；`extractLocal115Code` 对单数字与分辨率伪前缀施加双重守卫。
6. **演员文件夹匹配、共享目录选择器、统一手动离线与移动回查补试**：
   - `OneOneFiveActorFolderService` 经纯核心 5 档打分（强匹配 `>=88` 早停），填写 `rootPath` 时先只读探路再以纯数字 `cid` 限定 `searchFolders` 最多 2 页并强制本地父目录复检（未扫全返回 `truncated`），内置 `60s` 缓存、单飞与 `120s` 熔断；`root` 与 `global` 双模式均强制经祖先链核验（未核验 fail-closed 剔除），并排除自身、自身子孙、作品目录与默认下载目录；维基别名通过独立通道 `lookupAliases`（`actress-aliases:v1:`）接入，不改既有 `info` 契约。
   - 共享目录选择器 `open115FolderPicker` 仅在用户主动确认时调用四参 `createFolder` 建夹；`115.com` 站内智能演员归档独立于离线开关 `enable115ActorFolderMatch` 运行，缺失演员目录时仅经用户确认与选定父目录后分页查重并调用四参 `createFolder` 建夹（禁静默建于根目录或默认下载目录），离线侧继续维持原开关门控；统一手动离线通过按需命令 `offline.manual115` 挂载（零跨 Feature 依赖），严守 `allowMissingCode` 四道安全守卫（防背景详情串台、无番号跳过整理/演员路由/模板、覆写或提取出番号正常走 Tier 1–4、空番号不调用 `state.patch`）。
   - 共享移动执行路径与底层 `moveItems`（针对显式文件夹集合）施加防自移动与空账号 fail-closed 护栏，且底层 `moveItems` 严守 `retryCount: 0`；上层移动并合并、模板整理与智能演员归档在失败或超时后必须**同时只读回查源目录与目标目录**，已在目标落地直接记成功，仅当目标完整未截断且确认未落地、错误属 `RATE_LIMITED`/`TIMEOUT`/`NETWORK_ERROR` 时最多单次退避自动补试 1 次。
7. **匿名零泄露磁力/ED2K 验车预览**：
   - `src/core/whatslink-protocol.js` 作为单一防腐层：`magnet:` 复用 `parseMagnetResource` 规范化为最小指纹 `magnet:?xt=urn:btih:<40-hex-lower>`（彻底剥离 `dn=`/`tr=`）；`ed2k://` 执行双路径校验防 `%7c` 管道符走私。
   - `whatslink` 作为 Silver 级匿名集成（集成总数 `24`，仅增 `@connect whatslink.info`），强制 `anonymous: true`、`redirect: "error"`、`retryCount: 0`、`cacheScope: "none"`。`WhatsLinkService` 纯内存维护 `200` 条 LRU（命中 `10` 分钟 / 未收录 `60` 秒 / 异常零缓存），诊断零 URL/文件名/Tracker 泄露；`enableWhatsLinkCheck` 默认关闭，支持 4 条全磁力入口热切换。
   - 预览弹窗通过私有引用计数样式与子 `LifecycleScope` 防孤儿遮罩及重复注册，切至统一原生灯箱时强制 `referrerPolicy: "no-referrer"` 与纯 `textContent` `metaBar`（零 `innerHTML`）。
8. **后续规划 / 未实施边界**：多协议媒体库扩展（如 `fnos`、`webdav` 与加密账密登录）当前**尚未实施**，后续规划复用 `src/integrations/media-library/` 的 `probe / collectItems / resolveItemLink` 深 Seam 与既有 `jhs_media_connections_v1` 加密存储，不另建平行媒体库系统。

## Consequences

- 保持了 JHS 7.0 零架构豁免；包体预算由 `performance-budget.json`（`softLimitBytes: 4000000` / `hardLimitBytes: 5000000`，即 `4 MB` / `5 MB`）配置并由 `scripts/release-invariants.mjs` 读取校验。
- 当浏览器关闭全部匹配 JHS 的标签页时，后台离线整理会安全暂停并于下次打开任意 JHS 页面时自动续跑。
- `PotPlayer` 直链依赖 115 客户端非公开接口，上游协议变更时通过一键回退 `115vod` 官方网页保证播放可用性。
- 无 Canvas 或图片解码能力时（如纯 Node 环境或受限宿主），海报裁切会柔性降级直传原图字节并记录 warning，不阻断整理落盘。
