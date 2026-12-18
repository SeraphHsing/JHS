# ADR-005：Detail Surface 与 HostAdapter

状态：Accepted

HostedDetailSurface 只能通过 JavDB/JavBus HostAdapter 读取和定位宿主 DOM；Feature/UI 中宿主 selector 为零。JavDB 原生 `/v/<id>` FC2 条目直达原页（`HostedDetailSurface`）；仅 123AV 及无原页外部条目经 `shouldOpenOwnedFc2Workspace` 路由至 `OwnedDetailSurface`（统一自绘布局，弹窗或独立工作区）。关闭、切换和重挂载必须 dispose，旧异步结果不得写入新 root。
