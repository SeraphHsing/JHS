# JHS 7.0 Feature Matrix

此表按 7.0 的 Feature catalog 列出装配和启动时机。Contribution ID 决定独立启停粒度。FeatureRuntime 在注册时核对各 ID 的归属，启动时将旧 Plugin 名迁移到 Contribution ID。没有贡献的 Feature 可以只提供命令或系统能力。见 [Feature catalog](../../src/features/catalog.js) 和 [ADR](adr/README.md)。

`all` 表示 Feature manifest 未限制该字段；Contribution catalog 仍会进一步限定站点、路由和 Surface。下表按 catalog 顺序列出（共 `34` 项），修改 manifest 时应同步核对。

`detail.shortcuts` 由 Detail Feature 所有；普通详情（含 JavDB 原生 `/v/<id>` FC2，由 `HostedDetailSurface` 承载）与无原页 FC2 自绘工作区在各自实例内挂载共享控制器。Contribution 资格包含列表上的无原页 FC2 弹窗，但不会因此在列表启动整个 Detail Feature。配置 `detailShortcuts` 由 SettingsService 持久化，默认全部留空；设置入口为“列表与详情 → 鉴定快捷键”。

| Feature | Kind | Sites | Routes | Startup | Contributions |
| --- | --- | --- | --- | --- | --- |
| `webdav-sync` | system | javdb, javbus | all | eager | — |
| `settings-effects` | system | all | all | eager | — |
| `settings-entry` | system | javdb, javbus | all | eager | `settings.core` |
| `settings` | system | all | all | on-command | — |
| `diagnostics` | system | all | all | on-command | — |
| `responsive-shell` | system | javdb, javbus | all | idle | `responsive-shell.bottom-bar` |
| `stats` | system | javdb, javbus | all | idle | `stats.dashboard` |
| `enhancement-settings` | system | javdb, javbus | all | on-command | — |
| `translation-tools` | feature | javdb, javbus | all | eager | — |
| `media-library` | feature | javdb, javbus | all | eager | — |
| `personal-ratings` | feature | javdb, javbus | all | eager | — |
| `movie-selection` | feature | javdb, javbus | list | eager | — |
| `movie-lists` | feature | javdb, javbus | all | eager | — |
| `privacy` | feature | javdb, javbus | all | eager | — |
| `subtitle-workspace` | feature | javdb, javbus, one115 | list, detail, owned-detail, other | on-command | — |
| `detail` | feature | javdb, javbus | detail, owned-detail | eager | `detail.javdb-native`, `detail.workspace`, `detail.page-state-actions`, `detail.shortcuts`, `detail.javdb-preview`, `detail.javbus-preview`, `detail.reviews`, `detail.related`, `detail.native-magnets`, `detail.screenshot` |
| `fc2-workspace` | feature | javdb | list, detail, owned-detail | eager | `detail.fc2-owned` |
| `list` | feature | javdb, javbus | list | eager | `list.core`, `list.auto-page`, `detail.fc2-navigation`, `list.fold-category`, `list.actions`, `detail.javbus-images`, `detail.cover-state-actions` |
| `library` | feature | javdb, javbus | all | eager | `library.history`, `library.keyword-filter`, `library.state-actions`, `library.blacklist`, `library.favorite-actresses` |
| `identity` | feature | javdb, javbus | all | eager | `identity.javdb-navigation`, `identity.javbus-navigation`, `identity.image-search`, `detail.javbus-native` |
| `actress-info` | feature | javdb | all | idle | `identity.actress-info` |
| `discovery` | feature | javdb | list | eager | `discovery.hit-show` |
| `ranking` | feature | javdb | list | eager | `discovery.top250` |
| `new-video` | feature | javdb | all | idle | `discovery.new-video` |
| `scheduler` | feature | javdb, javbus | list | idle | `discovery.scheduler` |
| `translation` | feature | javdb, javbus | all | eager | `external-bridge.translation` |
| `external-bridge` | feature | javdb, javbus, 123pan, javtrailers, subtitlecat | all | eager | `external-bridge.offline`, `external-bridge.123pan`, `external-bridge.javtrailers`, `external-bridge.subtitle`, `detail.external-magnets` |
| `magnet-dialog` | feature | javdb, javbus | list, detail, owned-detail | on-command | — |
| `one115-manual-offline` | feature | javdb, javbus | list, detail, owned-detail | on-command | — |
| `fc2-catalog` | feature | javdb | all | idle | `detail.fc2-lookup` |
| `one-one-five` | feature | javdb, javbus | list, detail, owned-detail | idle | `external-bridge.115-match` |
| `one115-web` | feature | one115 | all | eager | — |
| `external-sites` | feature | javdb, javbus | detail, owned-detail | eager | `detail.external-sites` |
| `compatibility` | feature | javdb, javbus | all | eager | `compatibility.enhancements` |

## Route 与验证矩阵

JavDB 页面先按路径及该页面自己的参数识别语义（`src/core/site-context.js`），再由 HostAdapter 定位宿主 DOM。网页和 API 是读取渠道，不形成新的产品分类。

| 页面 | 原生含义 | JHS 增强边界 |
| --- | --- | --- |
| `/rankings/movies?p=…&t=…` | 有码、无码、欧美、FC2 影片分类的日、周、月榜 | 保留原生类别、周期、排名及链接 |
| `/rankings/playback?p=…&t=…` | 热播的日、周、月及高分、全部条件 | 保留原生列表；不解释为 Movies 的类型参数 |
| `/rankings/top?t=…&page=…` | TOP250 总榜、类别榜、年份榜及分页 | 保留原生排名；字幕磁链只过滤当前已加载卡片 |
| `/search_advanced` | 多条件进阶检索 | 增强检索，不归类为榜单 |
| `/tags/fc2?c10=1` | JavDB FC2 分类片库 | 与 FC2 排行榜区分；具备 `/v/<id>` 原页的条目直达原生详情（`HostedDetailSurface`） |
| `/rankings/actors`、`/rankings/fanza_award` | 演员榜、FANZA 奖项 | 不套用影片榜单处理 |
| `/tags/fc2?c10=1&jhs_source=123av` | 123AV 外部 FC2 片库 | 明示来源，独立于 JavDB 榜单；由 `OwnedDetailSurface` 承载自有详情工作区 |

旧 `/advanced_search` 链接在功能挂载前迁到有效页面。旧 TOP250 每页 50 项、原生每页 40 项，迁移按旧页首名次定位；旧字幕参数只保留已加载条目的过滤含义。`movie.rankings()` 作为兼容入口查询 Playback，分类榜与 TOP250 不调用它。榜单算法及高分阈值没有原生说明，不在此定义。

| Surface | HostAdapter route | Release proof | Known boundary |
| --- | --- | --- | --- |
| JavDB List | `list` | Vitest + real-origin Edge/Chromium fixture | 宿主页面可能变化 |
| JavDB Detail | `detail` | Vitest + real-origin Edge/Chromium fixture | 登录态内容可能变化 |
| JavBus List | `list` | Vitest + real-origin Edge/Chromium fixture | 宿主页面可能变化 |
| JavBus Detail | `detail` | Vitest + real-origin Edge/Chromium fixture | 登录态内容可能变化 |
| FC2 Owned Detail | `list` / `detail` / `owned-detail` | Vitest owned-surface contract + browser fixture | 仅服务 123AV 及无 JavDB `/v/<id>` 原页的外部 FC2 条目（JavDB 原生 `/v/<id>` FC2 直达 `HostedDetailSurface`）；弹窗与独立工作区分别验证；第三方资源可能变化 |
| Compact / landscape | profile-driven | Edge/Chromium fixture viewport matrix | 设备字体和浏览器 UI 可能不同 |

`magnet-dialog` 通过 `magnet.open` 命令为列表卡片、详情及 FC2 工作区按需提供磁力聚合弹窗（受 `detail.external-magnets` 贡献开关门控）。`one115-manual-offline` 通过 `offline.manual115` 命令按需加载手动离线与目录选择器弹窗（`contributes: []`，由 `detail` 与 `library` 经 `isCommandAvailable`/`executeCommand` 零跨 Feature 调用，`external-bridge` 提供 `actorFolders`/`folderPins` 注入与离线提交路由）。`settings-entry` 同步向设置弹窗透传 `folderPins` 并挂载 `actor` 与 `web` 子弹窗。`one-one-five` 在 `list`、`detail`、`owned-detail` 路由上负责 115 匹配、列表占位槽紧凑徽章、列表 115 四态筛选条、详情单行匹配栏及「115 匹配选择器」弹窗，严格保持页内内存缓存而不落入 L2 持久存储。`one115-web` 在 `115.com` 站点以 `routes: []`（即 `all`）与 `startup: "eager"` 自动激活，承载顶栏跨源设置气泡、站内信息卡、演员头像、悬浮预览、行内 `PotPlayer`、1+8 右键框架及 5 模式模板整理/智能演员归档；`subtitle-workspace` 在 `one115` 经 `createReadonlySettingsProxy(bridge)` 接收内存只读设置代理并由 `one115-web` 传入 `lockedMatch` 调用 `subtitle.open`。

## 115 离线刮削包与伴生封面（PR 3）

| 能力 | 入口与 UI 形态 | 核心模块与装配路径 | 设置键 / 动作 | 对应测试 |
| --- | --- | --- | --- | --- |
| `UI-02②` 媒体库刮削包设置子窗 | 设置 → 云盘 → 115 二级弹窗网格（ID `"scrape"`，主面板保持 14 行） | `src/ui/settings/one115-scrape-subdialog.js`、`src/app/settings-catalog.js`、`src/services/resource-settings-service.js`、`src/features/settings/resource-settings-controller.js` | `enable115OfflineScrape`、`enable115ScrapeThumb`、`enable115ScrapeExtrafanart`、`oneOneFiveScrapeExtrafanartLimit`（均 `surfaces: []`） | `tests/one-one-five-scrape-settings.test.js`、`tests/resource-settings.test.js` |
| 刮削规则与元数据提取 | 核心模块（`one-one-five-scrape-nfo.js`）零 DOM、零 I/O；详情字段由宿主 `readMovieInfo()` 从页面 DOM 提取；`collectOrganizeMetadata` 不新增网络请求 | `src/core/one-one-five-scrape-nfo.js`、`src/platform/hosts/javdb-host-adapter.js`、`src/platform/hosts/javbus-host-adapter.js`、`src/features/external-bridge/unified-offline-controller.js` | `plan115ScrapeFilenames`、`hasUsableScrapeMetadata`、`build115MovieNfoXml`、`computePortraitCropRect`、`buildCompanionCoverFilename` | `tests/one-one-five-scrape-nfo.test.js`、`tests/movie-metadata-fields.test.js`、`tests/unified-offline-organize.test.js` |
| 公共源刮削服务与上传事务 | `SERVICE.offline.scrape` 深模块（匿名 `arraybuffer` 5 MiB、Canvas `3:4.26` 裁切、先落地后软删旧文件、`extrafanart` 先下后建夹） | `src/services/one-one-five-scrape-service.js`、`src/app/create-app-context.js` | `resolvePublicScrapeBundle`、`uploadVerifiedAsset`、`scrapeTarget`、`fetchPublicCoverBytes`、`uploadCompanionCover` | `tests/one-one-five-scrape-service.test.js` |
| 整理终态自动刮削与面板 `[重新补刮]` | 整理浮窗 `Done` 卡片摘要（`.jhs-115-org-scrape`）与 `[重新补刮]` 按钮 | `src/services/one-one-five-organize-service.js`、`src/features/external-bridge/one-one-five-organize-controller.js`、`src/ui/detail/one115-organize-panel.js` | 自动 `runScrapeForJob`（`conflictMode: "skip"`）；手动 `runScrape(jobId)` / `data-jhs-115-org-action="scrape"`（`overwrite` + `forceRefreshMeta: true`） | `tests/one-one-five-organize-service.test.js`、`tests/one-one-five-organize-panel.test.js` |
| `UI-03` 选择器 `[封面]` 与 `[批量封面]` | 115 匹配选择器行内 `[封面]` 与顶栏 `[批量封面]`（`<视频基名>.jpg`，默认 `portrait: false`（不裁切竖版），按 `requireJpeg: true` 经 Canvas 优先转码 JPEG（无解码/Canvas 环境降级直传原字节并记录 warning），占位锁互斥并刷新字幕徽标） | `src/features/external-bridge/one-one-five-manifest.js`、`src/features/external-bridge/one-one-five-match-controller.js`、`src/ui/detail/one115-chooser.js` | `runChooserSingleCover` / `.jhs-115-chooser__cover`、`runChooserBatchCover` / `.jhs-115-chooser__batch-cover` | `tests/one-one-five.test.js` |
| PR 3-R1 一刀/二刀加固、`extrafanart` 热修与收口清账 | 整理卡片副标题（`.jhs-115-org-card__meta`）、手动选择器防重叠布局与残缺快照预设护栏；PR 3-R1 一刀、二刀、`extrafanart` 热修（`c90d8ce`）与收口清账（`22312f9`）均已落地，详见 ADR-015 第 5/7 条与 `src/services/one-one-five-scrape-service.js`；唯一仍开放的黑盒为真实 userscript 路径上的阿里云 OSS `403` XML `<Code>`（确认前保持方案 A 不改 Step 2 上传报文） | `src/integrations/one115/response-parser.js`、`src/integrations/one115/file-transfers.js`、`src/integrations/one115/manifest.js`、`src/core/one-one-five-diagnostic-redact.js`、`src/core/one-one-five-organize-rules.js`、`src/core/ui-primitives-styles.js`、`src/features/external-bridge/unified-offline-controller.js`、`src/services/one-one-five-scrape-service.js`、`src/services/one-one-five-organize-service.js`、`src/ui/detail/one115-organize-panel.js` | `parseOss403Error`（非 `AUTH_REQUIRED`）、`skipAccountPrecheck`/`assetUploadIntervalMs`、同磁力幂等键、`MAX_BEFORE_DIR_PAGES = 2`、`listRecentDirectoryWindow` + `searchDirectoryCandidates` 三重门禁、`before-snapshot-truncated`/`before-snapshot-failed`、单数字前缀守卫、`pick115CreateTime`（`tp`/`te` 优先）、`parse115TimestampMs` fail-closed、`files/search` 纯数字 `cid` 透传加本地父目录复检、JSON 分页指纹与兄弟认领拆分、共享纯核心 `redactSensitiveXmlTags`、四参 `offline.createFolder("one115", "extrafanart", targetFolderId, context)` 建夹与前序摘要保留、公共源白名单 `buildPublicProviderRef`（防跨源 URL 误报降级） | `tests/integrations/one115-upload.test.js`、`tests/integrations/one115.malformed.test.js`、`tests/one-one-five-organize-rules.test.js`、`tests/unified-offline-organize.test.js`、`tests/one-one-five-scrape-service.test.js`、`tests/one-one-five-organize-service.test.js`、`tests/one-one-five-organize-panel.test.js`、`tests/browser/specs/one-one-five-organize-ui.spec.js` |

静态样式打包同步在 `scripts/prebuild-styles.mjs` 与 `scripts/pack-static-resources.mjs` 登记 `src/ui/settings/one115-scrape-subdialog.js`。相关验证命令：`npm run test`（Node v26 环境加 `NODE_OPTIONS="--no-experimental-webstorage"`）、`npm run check:js`、`npm run check:architecture`、`npm run check:performance`。

## 115 演员文件夹匹配、共享目录选择器与统一手动离线（PR 4）

| 能力 | 入口与 UI 形态 | 核心模块与装配路径 | 设置键 / 命令 / 动作 | 对应测试 |
| --- | --- | --- | --- | --- |
| `UI-02③` 演员文件夹匹配设置子窗 | 设置 → 云盘 → 115 二级弹窗网格（ID `"actor"`，主面板保持 `14` 行） | `src/ui/settings/one115-actor-subdialog.js`、`src/app/settings-catalog.js`、`src/services/resource-settings-service.js`、`src/features/settings/resource-settings-controller.js`、`src/features/settings/settings-controller.js`、`src/features/settings/manifest.js` | `enable115ActorFolderMatch`、`oneOneFiveActorFolderRoot`、`oneOneFiveActorCustomDir`、`enable115ActorAutoSelect`、`enable115ActorMergeFolder`、`oneOneFiveActorMaxResults`、`enable115ActorParseInfo`、`oneOneFiveActorAliases`、`oneOneFiveActorOrder`（均 `surfaces: []`） | `tests/one-one-five-actor-settings.test.js`、`tests/one-one-five-cloud-wiring.test.js`、`tests/resource-settings.test.js`、`tests/settings-registry.test.js` |
| 演员文件夹匹配核心与检索服务 | 5 档打分（100/88/74/70/58）、短拉丁词边界、多行别名、强匹配 `>=88` 早停；只读 `rootPath` + 纯数字 `cid` 限定搜 2 页与本地父目录复检、`60s` 缓存/单飞/`120s` 熔断 | `src/core/one-one-five-actor-match.js`、`src/services/one-one-five-actor-folder-service.js`、`src/app/create-app-context.js` | `SERVICE.offline.actorFolders`（`matchActors`、`invalidateCache`、`clearCircuitBreaker`）、`status: "matched" \| "empty" \| "root-missing" \| "truncated" \| "circuit-open" \| "error"` | `tests/one-one-five-actor-match.test.js`、`tests/one-one-five-actor-folder-service.test.js` |
| 维基别名独立通道与 115 目录搜索节流 | 独立 `lookupAliases`（不破 `info` 7 字段与 `actress-info:v4:`）与 `searchFolders` 节流/超时/无重试/`cid` 支持 | `src/integrations/wikipedia/parser.js`、`src/integrations/wikipedia/manifest.js`、`src/services/actress-info-service.js`、`src/integrations/one115/manifest.js` | `parseWikipediaActressAliases`、`lookupActressAliases`、`ALIAS_CACHE_PREFIX = "actress-aliases:v1:"`、`searchFolders(keyword, { cid, offset, limit, scope })`（`retryCount: 0`） | `tests/integrations/wikipedia.contract.test.js`、`tests/actress-info-service.test.js`、`tests/integrations/one115.contract.test.js` |
| 共享 115 目录选择器与常用钉选 | 面包屑回跳、10 条常用钉选、当前层本地过滤与按需翻页、原地改名、四参主动建夹 | `src/ui/detail/one115-folder-picker.js`、`src/services/one-one-five-folder-pins-service.js`、`src/ui/detail/one115-actor-route-dialog.js` | `SERVICE.offline.folderPins`、`jhs_one115_folder_pins_v1`（`version: 1`、`MAX_ONE115_FOLDER_PINS = 10`、不入 `PORTABLE_DATA_KEYS`）、`open115FolderPicker`、`open115ActorRouteDialog` | `tests/one-one-five-folder-pins.test.js`、`tests/one-one-five-folder-picker.test.js`、`tests/one-one-five-actor-route-dialog.test.js` |
| 统一手动离线与离线前路由接缝 | 详情页与历史面板（含空态 `!history.length` 与有记录态）双入口、单/多行批量推送、4 格式解析与严格 `ed2k` 校验、`allowMissingCode` 四道守卫与 `AUTH_REQUIRED` 止批 | `src/core/one-one-five-manual-offline.js`、`src/ui/detail/one115-manual-offline-dialog.js`、`src/features/external-bridge/one115-manual-offline-manifest.js`、`src/features/external-bridge/unified-offline-controller.js`、`src/features/external-bridge/manifest.js`、`src/features/detail/detail-page-actions-controller.js`、`src/features/detail/manifest.js`、`src/features/library/history-dialog-controller.js`、`src/features/library/manifest.js` | 命令 `offline.manual115`（`startup: "on-command"`）、`normalizeManualOfflineLine`、`parseManualOfflineBatch`、`allowMissingCode`、`bypassActorMatch`、`enable115ActorMergeFolder` 并入 `actor-folder` 专属 `flatten`、`custom` 未开整理零建夹回退 Tier 3/4 | `tests/one-one-five-manual-offline.test.js`、`tests/one-one-five-manual-offline-dialog.test.js`、`tests/detail-page-actions-manual-offline.test.js`、`tests/history-offline-manual-entry.test.js`、`tests/unified-offline-organize.test.js`、`tests/offline-provider.test.js`、`tests/architecture-runtime.test.js` |

PR 4 四个新建样式弹窗（`src/ui/detail/one115-folder-picker.js`、`src/ui/detail/one115-actor-route-dialog.js`、`src/ui/detail/one115-manual-offline-dialog.js`、`src/ui/settings/one115-actor-subdialog.js`）均已双登记于 `scripts/prebuild-styles.mjs` 与 `scripts/pack-static-resources.mjs`，并内置幂等样式自注入。

## 115.com 站内增强（PR 5）

| 能力 | 入口与 UI 形态 | 核心模块与装配路径 | 设置键 / 命令 / 动作 | 对应测试 |
| --- | --- | --- | --- | --- |
| `UI-02④` 115 站内增强设置子窗与 4 列网格 | 设置 → 云盘 → 115 二级弹窗网格（ID `"web"`，宽屏 `#cloud-panel .jhs-setting-body-inner` 放宽至 `min(780px, 100%)`、4 列承载 `organize`/`scrape`/`actor`/`web`） | `src/ui/settings/one115-web-subdialog.js`、`src/ui/settings/one115-subdialogs.js`、`src/ui/settings/setting-styles.js`、`src/app/settings-catalog.js`、`src/services/resource-settings-service.js`、`src/features/settings/resource-settings-controller.js` | 二级弹窗承载 `ONE115_WEB_SETTING_KEYS`（16 项，在 `src/app/settings-catalog.js` 注册且均设 `surfaces: []`）；另 4 项整理偏好（`oneOneFiveOrgTargetDir`、`enable115OrgActorDetect`、`enable115OrgKeepCode`、`oneOneFiveOrgOrder`）在「按模板整理」弹窗（`src/features/one115-web/template-organize-dialog.js`）内读写持久化，共同构成 20 项 `ONE115_WEB_WRITABLE_KEYS` 跨源同步集合 | `tests/one-one-five-web-settings.test.js`、`tests/one-one-five-scrape-settings.test.js`、`tests/one-one-five-cloud-wiring.test.js`、`tests/one-one-five-actor-settings.test.js` |
| 现代 SPA L1 宿主适配与可重入 frame 隔离 | `One115HostAdapter`（`.file-list-item[data-file-id]`、`[data-netdisk-folder-cid]`、右键 `div.fixed button[data-menu-action]`、`detectViewMode` 5 步、网格↔列表双向重挂、`MAX_PICKCODE_SCAN_PAGES = 10` 页内 `Map`） | `src/platform/hosts/one115-host-adapter.js`、`src/core/site-context.js`、`src/app/bootstrap.js`、`src/core/css-injection.js`、`src/features/system/settings-effects-controller.js` | `PORT.host`、`classifyOne15Frame`（`ignored-frame` 早于存储适配器退出）、`observeFrameRoleChange`、`resolveRowPickCode` | `tests/one115-host-adapter.test.js`、`tests/one115-site-isolation.test.js` |
| 跨源摘要桥与 CAS 双向设置桥 | GM 共享存储桥（115 不落本源 `IndexedDB`；`#clean-all` 用 `storage.removeValue` 清理摘要与公共缓存） | `src/services/one-one-five-web-summary-service.js`、`src/services/one-one-five-web-settings-bridge.js`、`src/services/portable-backup-service.js`、`src/features/settings/settings-form-actions.js`、`src/app/create-app-context.js` | `jhs_one15_web_summary_v1`（2000/3000）、`jhs_one115_web_settings_v1`（`writable` 20 / `projection` 9、`(epoch, seq)` CAS 最多 3 次、`onAfterImport` 递增 `epoch`）、`jhs_one115_smart_actor_prefs_v1` | `tests/one-one-five-web-summary.test.js`、`tests/one-one-five-web-settings-bridge.test.js` |
| 公共详情解析、防盗链图片池与本 frame 灯箱 | `JavBus` 详情纯解析、`object-url-pool.js` 引用计数回收与 `preferLocalDocument: true` 本 frame 灯箱 | `src/core/javbus-detail-metadata.js`、`src/platform/hosts/javbus-host-adapter.js`、`src/integrations/javbus/public-detail.js`、`src/core/object-url-pool.js`、`src/core/image-viewer.js` | `parseJavBusDetailMetadata`、`createObjectUrlPool`（`register`/`retain`/`release`/`releaseAll`）、`options.preferLocalDocument` | `tests/integrations/javbus.contract.test.js`、`tests/object-url-pool.test.js`、`tests/one115-image-viewer-local.test.js` |
| 站内信息卡、头像、悬浮预览与行内 `PotPlayer` | 4 模式信息卡、纯演员夹头像（`gfriends`）、悬浮预览与按需 `pickCode` 播放（超限回退 `115vod`） | `src/features/one115-web/public-meta-loader.js`、`src/features/one115-web/info-card-controller.js`、`src/features/one115-web/avatar-and-preview-controller.js`、`src/features/one115-web/inline-potplayer-controller.js`、`src/features/one115-web/styles.js` | `jhs_one15_public_meta_cache_v1`（30 天命中 / 5 分钟缺失 / 1500 条 LRU，仅匿名公共源） | `tests/one115-web-info-card.test.js` |
| 顶栏气泡、1+8 右键框架与字幕扩站 | `OwnedPopover` 同步气泡（`GM_openInTab` 前往主站，禁调 `openSettingsUi`）、移动并合并、改名对比导出、字幕/伴生封面/预告跳转与 5 模式整理/智能演员归档 | `src/features/one115-web/manifest.js`、`src/features/one115-web/quick-settings-popover.js`、`src/features/one115-web/context-menu-controller.js`、`src/features/one115-web/move-workflow.js`、`src/features/one115-web/rename-compare-dialog.js`、`src/features/one115-web/asset-and-jump-actions.js`、`src/features/one115-web/template-organize-dialog.js`、`src/features/one115-web/smart-actor-archive-dialog.js`、`src/features/detail/subtitle-workspace-manifest.js` | `SLIDER_THROTTLE_MS = 200`、`subtitle.open`（`routes` 含 `"other"` + `createReadonlySettingsProxy`）、底层 `moveItems` `retryCount: 0` + 双目录回查补试上限 1 次 | `tests/one115-web-quick-and-menu.test.js`、`tests/one115-web-workflows.test.js`、`tests/one115-web-organize-archive.test.js`、`tests/architecture-runtime.test.js` |

PR 5 六个新建样式模块（`src/ui/settings/one115-web-subdialog.js`、`src/features/one115-web/styles.js`、`src/features/one115-web/rename-compare-dialog.js`、`src/features/one115-web/template-organize-dialog.js`、`src/features/one115-web/smart-actor-archive-dialog.js`、`src/features/one115-web/quick-settings-popover.js`）均已双登记于 `scripts/prebuild-styles.mjs` 与 `scripts/pack-static-resources.mjs`。

## WhatsLink 磁力验车预览（PR 6）

| 能力 | 入口与 UI 形态 | 核心模块与装配路径 | 设置键 / 命令 / 动作 | 对应测试 |
| --- | --- | --- | --- | --- |
| 协议防腐清洗、匿名集成与服务缓存 | Silver 级集成（`id: "whatslink"`、`hosts: ["whatslink.info"]`、集成总数 `24`、`src/main.js` 仅增 `@connect whatslink.info`）；`SERVICE.whatslink` 纯内存 `200` LRU + `10m`/`60s` TTL、异常零缓存、`forceRefresh` 重置域名熔断与脱敏诊断 | `src/core/whatslink-protocol.js`、`src/integrations/whatslink/manifest.js`、`src/app/integration-catalog.js`、`src/main.js`、`src/services/whatslink-service.js`、`src/contracts/tokens.js`、`src/app/create-app-context.js` | `sanitizeWhatsLinkInput`（`magnet:` 复用 `parseMagnetResource`、`ed2k:` 双路径防 `%7c` 走私）、`isWhatsLinkSupportedResource`、`isSafeHttpsImageUrl`、`parseWhatsLinkResponse`、`classifyWhatsLinkError`、`MAX_CACHE_ENTRIES = 200`、`HIT_TTL_MS = 600000`、`UNINDEXED_TTL_MS = 60000` | `tests/whatslink-protocol.test.js`、`tests/integrations/whatslink.contract.test.js`、`tests/integrations/whatslink.malformed.test.js`、`tests/whatslink-service.test.js` |
| 三态预览弹窗、私有样式引用计数与灯箱 Seam | `openOwnedDialog`（`sm` / `body: "scroll"`）+ 子 `LifecycleScope` 三态预览弹窗（Loading / 元信息 / 未收录 / 错误重试）；有截图时切换统一原生灯箱（`referrerPolicy: "no-referrer"` + 纯 `textContent` `metaBar`） | `src/ui/detail/whatslink-preview-dialog.js`、`src/core/image-viewer.js`、`src/core/feedback-styles.js`、`src/ui/detail/magnet-results.js`、`src/ui/detail/magnet-workspace.js` | `WHATSLINK_PREVIEW_STYLE_ID = "jhs-whatslink-preview-ui"`、`WHATSLINK_PREVIEW_STYLES`、`acquireWhatsLinkPreviewStyles`、`createWhatsLinkActionButton`、`createWhatsLinkPreviewController`、`refreshExtraActions()` | `tests/whatslink-preview-dialog.test.js`、`tests/image-viewer-whatslink-seam.test.js`、`tests/magnet-workspace-extra-refresh.test.js` |
| 设置开关与 4 条全磁力入口热切换 | 默认关闭，不创建 `.jhs-whatslink-btn`；开启后在详情原位双页签、详情/列表聚合弹窗、宿主原生磁力行及 FC2 双模式（`native-replace` / `native-dialog`）动态挂载「验车」按钮（Feature 总数保持 `34`、`external-bridge.optionalRequires` 不变） | `src/app/settings-catalog.js`、`src/features/detail/manifest.js`、`src/features/detail/native-magnet-workspace-controller.js`、`src/features/detail/detail-workspace-controller.js`、`src/features/external-bridge/manifest.js`、`src/features/external-bridge/whatslink-native-controller.js`、`src/features/external-bridge/magnet-hub-controller.js`、`src/features/external-bridge/magnet-dialog-manifest.js`、`src/features/detail/fc2-workspace-manifest.js`、`src/features/detail/fc2-workspace-service.js` | `enableWhatsLinkCheck`（`owner: "MagnetFeature"`、`section: "detail"`、`type: "boolean"`、`defaultValue: false`、`effect: "live"`、`surfaces: ["full"]`、保留于常规便携同步集未列入 `LOCAL_ONLY_SETTING_KEYS`） | `tests/whatslink-settings.test.js`、`tests/whatslink-detail-workspace.test.js`、`tests/whatslink-native-entry.test.js`、`tests/whatslink-fc2-entry.test.js`、`tests/browser/specs/whatslink-preview.spec.js` |

PR 6 样式模块 `src/ui/detail/whatslink-preview-dialog.js`（`jhs-whatslink-preview-ui`）已双登记于 `scripts/prebuild-styles.mjs` 与 `scripts/pack-static-resources.mjs`。双端真 Chrome Playwright 端到端验车预览规格已随 PR 6 Wave 4A（`e621bf5`）合入 `tests/browser/specs/whatslink-preview.spec.js`（双项目合计 `14 passed / 0 skipped / 0 failed`）。

性能与请求预算由 `performance-budget.json` 管理（包体软阈值 `4 MB` / 硬阈值 `5 MB`，由 `scripts/release-invariants.mjs` 校验），模块边界由 `npm run check:architecture` 校验。自动检查使用同一个独立 Dev 产物。正式发布验收另行记录登录实站结果和正式构建产物。
