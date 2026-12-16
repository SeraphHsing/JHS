// @ts-check
import { subtitleUploadEnabled } from "../../core/enhancement-controls.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { formatSubtitleUploadName, normalizeSubtitleLangSuffix, subtitleFilename } from "../../core/subtitle-asset.js";
import { RECORD_VERSION, resolveTargets } from "../../services/subtitle-upload-service.js";
import { createSubtitleUploadView, UNAVAILABLE_PATH_LABEL } from "../../ui/detail/subtitle-upload.js";

/** @param {any} settingsSnapshot */
function isMatchEnabled(settingsSnapshot) {
    return [true, "yes", "true"].includes(settingsSnapshot?.enable115Match);
}

/** @param {any} settingsSnapshot */
function readDefaultDir(settingsSnapshot) {
    return typeof settingsSnapshot?.oneOneFiveSubtitleDefaultDir === "string"
        ? settingsSnapshot.oneOneFiveSubtitleDefaultDir.trim()
        : "";
}

/** @param {any} settingsSnapshot */
function readDefaultLangSuffix(settingsSnapshot) {
    return normalizeSubtitleLangSuffix(settingsSnapshot?.oneOneFiveSubtitleLangSuffix ?? "");
}

/** @param {string} filename @param {string} extension @param {string} langSuffix */
function applySuffixToCustomName(filename, extension, langSuffix) {
    const trimmed = filename.trim();
    if (!trimmed) return "";
    const withoutExt = trimmed.replace(/\.(srt|ass|ssa|vtt)$/i, "");
    const withoutKnownSuffix = withoutExt.replace(/\.(?:chs|cht|jpn|eng)$/i, "");
    return formatSubtitleUploadName({ fallbackName: `${withoutKnownSuffix}.${extension}`, extension, langSuffix });
}

/** @param {any} error */
function isAuthOrAbortError(error) {
    const name = String(error?.name || "");
    const code = String(error?.code || "");
    const msg = String(error?.message || "");
    return name === "AbortError" || code === "ABORTED" || code === "AUTH_REQUIRED" || /账号|登录|auth|abort|disposed/i.test(msg);
}

/** Format a readable target directory label without exposing raw folderId.
 * @param {any} item
 * @param {{isRecord?: boolean}} [options]
 */
export function formatUploadTargetLabel(item, { isRecord = false } = {}) {
    const folderPath = typeof item?.folderPath === "string" ? item.folderPath.trim() : "";
    if (folderPath) return `目录 ${folderPath}`;
    if (isRecord) return `目录 ${UNAVAILABLE_PATH_LABEL}`;
    return `目录 ${item?.selectedVideo?.name || item?.name || UNAVAILABLE_PATH_LABEL}`;
}

export class SubtitleUploadController {
    /** @param {{document: Document, dialog: any, ui: any, settings?: any, matching?: any, uploads: any}} options */
    constructor(options) { this.options = options; }

    /** Batch-resolve missing folder paths for stored upload records; non-auth/non-abort errors degrade gracefully.
     * @param {readonly any[]} records @param {LifecycleScope} scope
     * @returns {Promise<Record<string, string>>}
     */
    async resolveRecordFolderPaths(records, scope) {
        const matching = this.options.matching;
        if (typeof matching?.resolveFolderPaths !== "function" || !Array.isArray(records) || !records.length) return {};
        const folderIds = [...new Set(
            records
                .filter(record => !(record?.version > RECORD_VERSION) && !String(record?.folderPath || "").trim() && /^\d+$/.test(String(record?.folderId ?? "").trim()))
                .map(record => String(record.folderId).trim()),
        )];
        if (!folderIds.length) return {};
        try {
            return (await matching.resolveFolderPaths(folderIds, { scope })) || {};
        } catch (error) {
            if (scope?.disposed || isAuthOrAbortError(error)) throw error;
            return {};
        }
    }

    /** Render a record status entry and wire retry button for failed cleanup without touching v>2 records.
     * @param {any} view @param {any} record @param {LifecycleScope} scope @param {() => boolean} [isBusy] @param {(busy: boolean) => void} [setBusy]
     */
    renderRecordResult(view, record, scope, isBusy, setBusy) {
        const { uploads } = this.options;
        const label = formatUploadTargetLabel(record, { isRecord: true });
        if (record.version > RECORD_VERSION) {
            view.result(`${label} · ${record.filename} · 检测到高版本上传记录（v${record.version}），请升级脚本后再核对`);
            return;
        }
        const canRetryCleanup = record.state === "pending" && record.cleanupState === "failed";
        view.result(`${label} · ${record.filename} · ${record.message}`, canRetryCleanup ? {
            label: "重试删旧",
            onClick: async (/** @type {HTMLButtonElement} */ btn, /** @type {HTMLElement} */ row) => {
                if (isBusy?.()) return;
                setBusy?.(true);
                btn.disabled = true;
                try {
                    const updated = await uploads.reconcile(record, { scope });
                    if (scope.disposed) return;
                    const updatedLabel = formatUploadTargetLabel(
                        { ...record, ...updated, folderPath: updated?.folderPath || record?.folderPath },
                        { isRecord: true },
                    );
                    const textNode = row.querySelector("p");
                    if (textNode) textNode.textContent = `${updatedLabel} · ${updated.filename} · ${updated.message}`;
                    if (updated.state === "success" || updated.cleanupState !== "failed") btn.remove();
                    view.message(updated.state === "success" ? "旧同名文件清理重试成功" : updated.message);
                } catch (error) {
                    if (!scope.disposed) view.message(error instanceof Error ? error.message : String(error));
                } finally {
                    if (!scope.disposed) {
                        setBusy?.(false);
                        if (btn.isConnected) btn.disabled = false;
                    }
                }
            },
        } : undefined);
    }

    /** Recovery remains reachable even if the original subtitle source has disappeared. @param {{movie: {carNum: string}, scope: LifecycleScope, trigger: HTMLElement}} input */
    async openRecords(input) {
        const { document, dialog, ui, uploads } = this.options;
        const scope = new LifecycleScope("subtitle-upload-records");
        const release = input.scope.addCleanup(() => scope.dispose());
        scope.addCleanup(release);
        const view = createSubtitleUploadView({ document, scope });
        view.controls.hidden = true;
        view.alignRow.hidden = true;
        view.targets.hidden = true;
        let index = /** @type {number | null} */ (null), busy = false;
        const refresh = async () => {
            if (busy) return;
            busy = true;
            button.disabled = true;
            try {
                const { accountId } = await uploads.currentAccount({ scope });
                const records = await uploads.records({ accountId, carNum: input.movie.carNum });
                scope.assertActive();
                const resolvedPaths = await this.resolveRecordFolderPaths(records, scope);
                scope.assertActive();
                view.results.replaceChildren();
                for (const record of records) {
                    const fallbackPath = String(record?.folderPath || resolvedPaths[String(record?.folderId ?? "")] || "").trim();
                    let current = fallbackPath && !record?.folderPath ? { ...record, folderPath: fallbackPath } : record;
                    if (!(record.version > RECORD_VERSION) && ["pending", "dispatching"].includes(record.state)) {
                        try { current = await uploads.reconcile(record, { scope }); }
                        catch (error) { current = { ...current, message: error instanceof Error ? error.message : String(error) }; }
                        if (fallbackPath && !current?.folderPath) current = { ...current, folderPath: fallbackPath };
                    }
                    scope.assertActive();
                    this.renderRecordResult(view, current, scope, () => busy, value => { busy = value; button.disabled = value; });
                }
                view.message(records.length ? "当前账号上传记录已读取，待确认项已核对远端" : "当前账号暂无该影片的上传记录");
            } catch (error) { if (!scope.disposed) view.message(error instanceof Error ? error.message : String(error)); }
            finally { busy = false; if (!scope.disposed) button.disabled = false; }
        };
        const button = view.button("重新核对", () => void refresh());
        scope.addCleanup(() => { if (index !== null) { const id = index; index = null; dialog.close(id); } view.root.remove(); if (input.trigger.isConnected) input.trigger.focus({ preventScroll: true }); });
        view.root.style.display = "none";
        document.body.append(view.root);
        try {
            index = dialog.open({ type: 1, title: `字幕上传记录 ${input.movie.carNum}`, content: ui.jquery(view.root), area: ui.getResponsiveArea(["70%", "76%"]), scrollbar: false, anim: -1, ui: { body: "table", canShadeClose: () => !busy },
                success: (/** @type {any} */ _root, /** @type {number} */ id) => { index = id; ui.setupEscClose(id); void refresh(); }, end: () => { index = null; scope.dispose(); },
            });
        } catch (error) { scope.dispose(); throw error; }
    }

    /** @param {{movie: {carNum: string, lockedMatch?: Record<string, any> | null}, lockedMatch?: Record<string, any> | null, asset: any, filename: string, scope: LifecycleScope, trigger: HTMLElement}} input */
    async open(input) {
        const { document, dialog, ui, settings, matching, uploads } = this.options;
        const snapshot = settings.snapshot();
        if (!subtitleUploadEnabled(snapshot)) throw new TypeError("115 字幕直传已关闭");
        const lockedMatch = input.lockedMatch ?? input.movie?.lockedMatch ?? null;
        const matchEnabled = isMatchEnabled(snapshot);
        const defaultDir = readDefaultDir(snapshot);
        if (!lockedMatch && !matchEnabled && !defaultDir) {
            throw new TypeError("请先在「云盘与离线」设置中启用 115 匹配或填写字幕默认目录");
        }
        const unavailable = uploads.availability();
        if (unavailable) throw new TypeError(unavailable);

        const scope = new LifecycleScope("subtitle-upload");
        scope.listen(settings, "settings.changed", () => {
            if (!subtitleUploadEnabled(settings.snapshot())) scope.dispose();
        });
        const releaseParent = input.scope.addCleanup(() => scope.dispose());
        scope.addCleanup(releaseParent);

        const initialLangSuffix = readDefaultLangSuffix(snapshot);
        let autoAlign = true;
        const view = createSubtitleUploadView({
            document,
            scope,
            langSuffix: initialLangSuffix,
            conflictMode: "skip",
            autoAlign,
            lockedMatch,
        });

        let index = /** @type {number | null} */ (null), continuation = /** @type {any} */ (null), busy = false, complete = false;
        /** @type {any[]} */ let allMatches = [];
        const pending = new Map();

        const summary = document.createElement("p");
        summary.setAttribute("role", "status");
        view.targets.before(summary);

        const currentLangSuffix = () => normalizeSubtitleLangSuffix(view.langSelect.value);
        const currentConflictMode = () => view.conflictSelect.value || "skip";
        const computeTargetFilename = (/** @type {any} */ target) => {
            if (!autoAlign) return view.filename.value.trim();
            return formatSubtitleUploadName({
                videoName: target?.selectedVideo?.name || "",
                carNum: input.movie.carNum,
                fallbackName: input.filename,
                extension: input.asset.extension,
                langSuffix: currentLangSuffix(),
            });
        };

        const syncPreviewsAndInput = () => {
            view.refreshPreviews(computeTargetFilename);
            if (autoAlign) {
                const selected = view.selected();
                const sampleTarget = selected[0] || view.allTargets()[0];
                view.filename.value = sampleTarget
                    ? computeTargetFilename(sampleTarget)
                    : formatSubtitleUploadName({ carNum: input.movie.carNum, fallbackName: input.filename, extension: input.asset.extension, langSuffix: currentLangSuffix() });
            }
        };

        const ready = () => {
            const selected = view.selected();
            if (!selected.length) return false;
            if (autoAlign) {
                return selected.every((/** @type {any} */ target) => {
                    const name = computeTargetFilename(target);
                    return Boolean(name) && subtitleFilename(name, input.asset.extension) === name;
                });
            }
            const filename = view.filename.value.trim();
            return Boolean(filename) && subtitleFilename(filename, input.asset.extension) === filename;
        };

        const update = () => {
            syncPreviewsAndInput();
            const selected = view.selected();
            const count = selected.length;
            const filename = view.filename.value.trim();
            const names = selected.map((/** @type {any} */ target) => computeTargetFilename(target));
            const allSameName = names.length > 0 && names.every(name => name === names[0]);
            if (!count) {
                summary.textContent = "请选择上传目录";
            } else if (!ready()) {
                summary.textContent = `已选 ${count} 个目录 · 请填写有效的字幕文件名`;
            } else if (autoAlign && !allSameName) {
                summary.textContent = `已选 ${count} 个目录 · 按各自视频自动对齐（首项 ${names[0]}）`;
            } else {
                summary.textContent = `已选 ${count} 个目录 · ${autoAlign ? names[0] : filename}`;
            }
            view.setBusy(busy);
            confirm.disabled = busy || !count || !ready();
            recover.disabled = busy;
            matchFilename.disabled = busy || count !== 1;
            loadMore.disabled = busy;
            loadMore.hidden = complete || Boolean(lockedMatch) || !matchEnabled;
        };

        const buildTargets = (/** @type {any[]} */ matches) => {
            const params = {
                carNum: input.movie.carNum,
                matches,
                lockedMatch,
                defaultDir: readDefaultDir(settings.snapshot()),
                fallbackName: input.filename,
                extension: input.asset.extension,
                langSuffix: currentLangSuffix(),
            };
            return typeof uploads.resolveTargets === "function" ? uploads.resolveTargets(params) : resolveTargets(params);
        };

        const inspectNewTargets = async (/** @type {any[]} */ targetList) => {
            if (typeof uploads.inspectTargets !== "function" || !targetList.length) return;
            const info = await uploads.inspectTargets(targetList, { scope, carNum: input.movie?.carNum || "" });
            scope.assertActive();
            view.applyInspection(info);
        };

        const load = async () => {
            if (busy) return;
            busy = true;
            update();
            try {
                if (lockedMatch) {
                    const targets = buildTargets([]);
                    view.addTargets(targets);
                    complete = true;
                    await inspectNewTargets(targets);
                    view.message(`已锁定单视频直传目标（${lockedMatch.name || lockedMatch.folderPath || "当前匹配视频"}）。`);
                } else if (!matchEnabled) {
                    const targets = buildTargets([]);
                    view.addTargets(targets);
                    complete = true;
                    view.message(`115 匹配已关闭，将延迟创建并直传至字幕默认目录 ${targets[0]?.folderPath || defaultDir}`);
                } else {
                    const result = await matching.matchMovie({ carNum: input.movie.carNum }, { scope, continuation, force: !continuation });
                    scope.assertActive();
                    allMatches = result.matches;
                    continuation = result.continuation;
                    const targets = buildTargets(result.matches);
                    view.addTargets(targets);
                    complete = result.complete;
                    await inspectNewTargets(targets);
                    if (!result.matches.length && targets[0]?.isFallbackDir) {
                        view.message(`未匹配到作品目录，将延迟创建并直传至字幕默认目录 ${targets[0].folderPath}`);
                    } else if (!result.matches.length) {
                        view.message("未匹配到 115 作品目录，且未配置字幕默认目录");
                    } else {
                        const dirCount = new Set(result.matches.map((/** @type {any} */ match) => match.folderId)).size;
                        view.message(`${result.complete ? "匹配完成" : "结果未完整，可继续加载"} · ${dirCount} 个目录。`);
                    }
                }
            } catch (error) { if (!scope.disposed) view.message(error instanceof Error ? error.message : String(error)); }
            finally { busy = false; if (!scope.disposed) update(); }
        };

        const loadMore = view.button("继续加载匹配目录", () => void load());
        const matchFilename = view.button("匹配选中视频文件名", () => {
            const [target, ...other] = view.selected();
            if (!target || other.length) return view.message("请先勾选一个匹配视频");
            const videoName = target.selectedVideo?.name || target.name || "";
            if (!videoName) return view.message("当前目录没有可用于对齐的视频文件名");
            autoAlign = false;
            view.setAutoAlign(false);
            view.filename.value = formatSubtitleUploadName({
                videoName,
                carNum: input.movie.carNum,
                extension: input.asset.extension,
                langSuffix: currentLangSuffix(),
            });
            update();
        });

        const confirm = view.button("上传至所选目录", async () => {
            if (busy || !ready()) return;
            const selected = view.selected();
            if (!selected.length) return;
            const conflictMode = currentConflictMode();
            busy = true;
            let succeeded = 0, failed = 0, needsReview = 0, skipped = 0;
            try {
                update();
                view.results.replaceChildren();
                view.message("正在上传至所选目录…");
                for (const target of selected) {
                    if (scope.disposed || !subtitleUploadEnabled(settings.snapshot())) break;
                    const targetFilename = computeTargetFilename(target);
                    try {
                        const result = await uploads.submit({
                            carNum: input.movie.carNum,
                            accountId: target.accountId,
                            folderId: target.folderId,
                            folderPath: target.folderPath,
                            conflictMode,
                            filename: targetFilename,
                            bytes: input.asset.bytes,
                        }, { scope });
                        if (scope.disposed) return;
                        if (result?.folderPath) {
                            target.folderPath = result.folderPath;
                            if (target.folderId) view.applyInspection({ [String(target.folderId)]: { folderPath: result.folderPath } });
                        }
                        const settledTarget = { ...target, folderPath: result?.folderPath || target.folderPath };
                        if (result.state === "pending" && result.cleanupState === "failed") {
                            const displayRecord = !result.folderPath && settledTarget.folderPath
                                ? { ...result, folderPath: settledTarget.folderPath }
                                : result;
                            this.renderRecordResult(view, displayRecord, scope, () => busy, value => { busy = value; update(); });
                        } else {
                            view.result(`${formatUploadTargetLabel(settledTarget)} · ${result.message}`);
                        }
                        if (result.state === "success") {
                            succeeded++;
                            view.mark(settledTarget, "已完成");
                        } else if (result.state === "skipped") {
                            skipped++;
                            view.mark(settledTarget, "已跳过");
                        } else if (["pending", "dispatching"].includes(result.state)) {
                            needsReview++;
                            pending.set(result.key, settledTarget);
                            view.mark(settledTarget, "待核对");
                        } else {
                            failed++;
                        }
                    } catch (error) {
                        if (scope.disposed) return;
                        failed++;
                        view.result(`${formatUploadTargetLabel(target)} · ${error instanceof Error ? error.message : String(error)}`);
                    }
                }
                if (scope.disposed) return;
                const remaining = selected.length - succeeded - failed - needsReview - skipped;
                const details = [
                    `${succeeded} 个成功`,
                    skipped && `${skipped} 个已跳过`,
                    failed && `${failed} 个失败，可重试`,
                    needsReview && `${needsReview} 个待核对`,
                    remaining && `${remaining} 个未提交`,
                ].filter(Boolean);
                view.message(succeeded === selected.length ? `本次提交已结算，全部 ${succeeded} 个目录上传成功` : `本次提交已结算，${details.join("，")}`);
            } finally {
                busy = false;
                if (!scope.disposed) update();
            }
        });

        const recover = view.button("核对待确认记录", async () => {
            if (busy) return;
            busy = true;
            update();
            try {
                const accountId = allMatches[0]?.accountId || (await uploads.currentAccount?.({ scope }))?.accountId;
                if (!accountId) throw new TypeError("请先确认当前账号与目录");
                const records = await uploads.records({ carNum: input.movie.carNum, accountId });
                scope.assertActive();
                const pendingRecords = records.filter((/** @type {any} */ item) => ["pending", "dispatching"].includes(item.state));
                const resolvedPaths = await this.resolveRecordFolderPaths(pendingRecords, scope);
                scope.assertActive();
                for (const record of pendingRecords) {
                    const target = pending.get(record.key);
                    const fallbackPath = String(record?.folderPath || target?.folderPath || resolvedPaths[String(record?.folderId ?? "")] || "").trim();
                    const withDisplayPath = (/** @type {any} */ item) => (fallbackPath && !item?.folderPath ? { ...item, folderPath: fallbackPath } : item);
                    if (record.version > RECORD_VERSION) {
                        this.renderRecordResult(view, withDisplayPath(record), scope, () => busy, value => { busy = value; update(); });
                        continue;
                    }
                    const result = await uploads.reconcile(record, { scope });
                    if (scope.disposed) return;
                    this.renderRecordResult(view, withDisplayPath(result), scope, () => busy, value => { busy = value; update(); });
                    if (target && result.state === "success") { view.mark(target, "已完成"); pending.delete(record.key); }
                }
                if (!scope.disposed) view.message("待确认记录核对完成");
            } catch (error) { if (!scope.disposed) view.message(error instanceof Error ? error.message : String(error)); }
            finally { busy = false; if (!scope.disposed) update(); }
        });

        scope.listen(view.filename, "input", () => {
            if (autoAlign) {
                autoAlign = false;
                view.setAutoAlign(false);
            }
            update();
        });
        scope.listen(view.autoAlignSwitch, "click", () => {
            if (busy) return;
            autoAlign = !autoAlign;
            view.setAutoAlign(autoAlign);
            update();
        });
        scope.listen(view.langSelect, "change", () => {
            if (!autoAlign) {
                view.filename.value = applySuffixToCustomName(view.filename.value, input.asset.extension, currentLangSuffix());
            }
            update();
        });
        scope.listen(view.conflictSelect, "change", update);
        scope.listen(view.targets, "change", update);
        syncPreviewsAndInput();
        update();

        scope.addCleanup(() => { if (index !== null) { const id = index; index = null; dialog.close(id); } view.root.remove(); if (input.trigger.isConnected) input.trigger.focus({ preventScroll: true }); });
        view.root.style.display = "none";
        document.body.append(view.root);
        try {
            index = dialog.open({ type: 1, title: `字幕上传 ${input.movie.carNum}`, content: ui.jquery(view.root), area: ui.getResponsiveArea(["70%", "76%"]), scrollbar: false, anim: -1, ui: { body: "table", canShadeClose: () => !busy },
                success: (/** @type {any} */ _root, /** @type {number} */ id) => { index = id; ui.setupEscClose(id); void load(); },
                end: () => { index = null; scope.dispose(); },
            });
        } catch (error) { scope.dispose(); throw error; }
    }
}
