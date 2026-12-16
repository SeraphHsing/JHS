// @ts-check
import { normalizeCarNum } from "../core/movie-identity.js";
import { ONE115_VIDEO_EXTENSIONS, rank115Candidates } from "../core/one-one-five-file-identity.js";
import { formatSubtitleUploadName, parseSubtitleAsset, SUBTITLE_EXTENSIONS, subtitleFilename } from "../core/subtitle-asset.js";

const PREFIX = "jhs_subtitle_upload_v1_";
export const RECORD_VERSION = 2;
const TERMINAL_STATES = new Set(["success", "failed", "skipped"]);
const EXTERNAL_SUBTITLE_EXTS = new Set([...SUBTITLE_EXTENSIONS, "sub"]);
const VIDEO_EXTS = new Set(ONE115_VIDEO_EXTENSIONS);
const HARD_SUBTITLE_PATTERN = /(?:^|[-_.\s\[【(（])(?:C|UC|CHS|CHT|CN|中字|中文|字幕版|硬字幕)(?=$|[-_.\s\]】)）\.])/i;

/** @param {ArrayBuffer} bytes */
async function digest(bytes) { return [...new Uint8Array(await crypto.subtle.digest("SHA-1", bytes))].map(byte => byte.toString(16).padStart(2, "0")).join(""); }

/** @param {unknown} value */
export function normalizeFolderPath(value) {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (!trimmed) return "";
    if (trimmed === "/") return "/";
    const segments = trimmed.split(/[\\/]+/).map(segment => segment.trim()).filter(Boolean);
    if (!segments.length || segments.some(segment => segment === "." || segment === "..")) return "";
    return `/${segments.join("/")}`;
}

/** @param {any} dir */
function extractDirFolderPath(dir) {
    const direct = normalizeFolderPath(dir?.path);
    if (direct) return direct;
    const parts = Array.isArray(dir?.breadcrumbs)
        ? dir.breadcrumbs.map((/** @type {any} */ b) => String(b?.name ?? "").trim()).filter(Boolean)
        : [];
    return parts.length ? normalizeFolderPath(`/${parts.join("/")}`) : "";
}

/** @param {unknown} name */
function hasHardSubtitleSignal(name) {
    const stem = typeof name === "string" ? name.trim().replace(/\.[^.]+$/, "") : "";
    return Boolean(stem && HARD_SUBTITLE_PATTERN.test(stem));
}

/** @param {any} item */
function isExternalSubtitleItem(item) {
    if (!item || item.isFolder) return false;
    const ext = String(item.name || "").trim().match(/\.([^.]+)$/)?.[1]?.toLowerCase() || "";
    return EXTERNAL_SUBTITLE_EXTS.has(ext);
}

/** @param {any} item */
function isVideoItem(item) {
    if (!item || item.isFolder) return false;
    const ext = String(item.name || "").trim().match(/\.([^.]+)$/)?.[1]?.toLowerCase() || "";
    return VIDEO_EXTS.has(ext);
}

/** @param {any} error */
function isAuthOrAbortError(error) {
    const name = String(error?.name || "");
    const code = String(error?.code || "");
    const msg = String(error?.message || "");
    return name === "AbortError" || code === "ABORTED" || code === "AUTH_REQUIRED" || /账号|登录|auth|abort|disposed/i.test(msg);
}

/** @param {readonly unknown[]} candidates */
function collectCarNums(candidates) {
    /** @type {string[]} */
    const out = [];
    for (const raw of candidates) {
        const normalized = normalizeCarNum(raw);
        if (normalized && !out.includes(normalized)) out.push(normalized);
    }
    return out;
}

/** @param {string} filename @param {Set<string>} existingNames */
function pickUniqueFilename(filename, existingNames) {
    const match = filename.match(/^(.*)\.([^.]+)$/);
    const stem = match ? match[1] : filename;
    const ext = match ? match[2] : "srt";
    for (let index = 1; index <= 999; index++) {
        const candidate = subtitleFilename(`${stem} (${index})`, ext);
        if (!existingNames.has(candidate)) return candidate;
    }
    return subtitleFilename(`${stem} (${Date.now()})`, ext);
}

/** Resolve upload targets from locked match, grouped multi-video directories, or read-only default folder preview.
 * @param {{carNum?: string, matches?: readonly any[], lockedMatch?: any, defaultDir?: string, fallbackName?: string, extension?: string, langSuffix?: string}} [options]
 */
export function resolveTargets({ carNum = "", matches = [], lockedMatch = null, defaultDir = "", fallbackName = "", extension = "srt", langSuffix = "" } = {}) {
    if (lockedMatch && String(lockedMatch.folderId ?? "").trim()) {
        return [{
            accountId: String(lockedMatch.accountId ?? ""),
            folderId: String(lockedMatch.folderId),
            folderPath: String(lockedMatch.folderPath || ""),
            isFallbackDir: false,
            locked: true,
            videos: [lockedMatch],
            selectedVideo: lockedMatch,
            suggestedFilename: formatSubtitleUploadName({ videoName: lockedMatch.name, carNum, fallbackName, extension, langSuffix }),
        }];
    }
    /** @type {Map<string, any[]>} */
    const grouped = new Map();
    for (const match of Array.isArray(matches) ? matches : []) {
        const folderId = String(match?.folderId ?? "").trim();
        if (!folderId) continue;
        const accountId = String(match?.accountId ?? "");
        const key = JSON.stringify([accountId, folderId]);
        const list = grouped.get(key) || [];
        list.push(match);
        grouped.set(key, list);
    }
    if (grouped.size > 0) {
        return [...grouped.values()].map(group => {
            const ranked = rank115Candidates(group);
            const primary = ranked[0];
            return {
                accountId: String(primary?.accountId ?? ""),
                folderId: String(primary.folderId),
                folderPath: String(primary?.folderPath || ""),
                isFallbackDir: false,
                locked: false,
                videos: ranked,
                selectedVideo: primary,
                suggestedFilename: formatSubtitleUploadName({ videoName: primary?.name, carNum, fallbackName, extension, langSuffix }),
            };
        });
    }
    const normalizedDefaultDir = normalizeFolderPath(defaultDir);
    if (!normalizedDefaultDir) return [];
    return [{
        accountId: "",
        folderId: "",
        folderPath: normalizedDefaultDir,
        isFallbackDir: true,
        locked: false,
        videos: [],
        selectedVideo: null,
        suggestedFilename: formatSubtitleUploadName({ carNum, fallbackName, extension, langSuffix }),
    }];
}

export class SubtitleUploadService {
    /** @param {{offline: any, storage: any, matching: any, events?: any, locks?: LockManager | null}} options */
    constructor(options) { this.options = options; this.locks = options.locks === undefined ? globalThis.navigator?.locks : options.locks; }

    availability() { return this.locks?.request ? null : "当前浏览器缺少跨标签互斥能力，暂不能安全上传"; }
    /** @param {{scope?: any}} [options] */
    currentAccount(options = {}) { return this.options.offline.getAccountIdentity("one115", options); }

    /** @param {Parameters<typeof resolveTargets>[0]} options */
    resolveTargets(options) { return resolveTargets(options); }

    /** Resolve readable paths for all unique matched directories and scan up to 6 for subtitle signals.
     * @param {readonly any[]} targets @param {{scope?: any, carNum?: string, accountId?: string}} [options]
     * @returns {Promise<Record<string, {folderPath: string, hasExternalSubtitle: boolean, hasHardSubtitle: boolean}>>}
     */
    async inspectTargets(targets, options = {}) {
        /** @type {any[]} */
        const candidates = [];
        const seenFolderIds = new Set();
        for (const target of Array.isArray(targets) ? targets : []) {
            if (!target || target.isFallbackDir) continue;
            const folderId = String(target.folderId ?? "").trim();
            if (!/^\d+$/.test(folderId) || seenFolderIds.has(folderId)) continue;
            seenFolderIds.add(folderId);
            candidates.push({ ...target, folderId });
        }
        /** @type {Record<string, {folderPath: string, hasExternalSubtitle: boolean, hasHardSubtitle: boolean}>} */
        const summary = {};
        if (!candidates.length) return summary;
        const allFolderIds = candidates.map(target => target.folderId);
        /** @type {Record<string, string>} */
        let resolvedPaths = {};
        if (typeof this.options.matching?.resolveFolderPaths === "function") {
            try {
                resolvedPaths = (await this.options.matching.resolveFolderPaths(allFolderIds, options)) || {};
            } catch (error) {
                if (options.scope?.disposed || isAuthOrAbortError(error)) throw error;
            }
        }
        for (const target of candidates) {
            summary[target.folderId] = {
                folderPath: normalizeFolderPath(resolvedPaths[target.folderId]) || normalizeFolderPath(target.folderPath) || "",
                hasExternalSubtitle: false,
                hasHardSubtitle: (Array.isArray(target.videos) ? target.videos : []).some((/** @type {any} */ video) => hasHardSubtitleSignal(video?.name)),
            };
        }
        /** @type {Set<string>} */
        const updatedFolderIds = new Set();
        /** @type {Set<string>} */
        const updatedCarNums = new Set();
        let emitAccountId = String(options.accountId || this.options.matching?.accountId || "").trim();
        let hasUpdatedState = false;
        for (const target of candidates.slice(0, 6)) {
            options.scope?.assertActive();
            const folderId = target.folderId;
            const entry = summary[folderId];
            const targetAccountId = String(target.accountId || options.accountId || this.options.matching?.accountId || "").trim();
            let scanComplete = false;
            if (typeof this.options.offline?.listDirectory === "function") {
                try {
                    let offset = 0;
                    for (let page = 0; page < 5; page++) {
                        options.scope?.assertActive();
                        const dir = await this.options.offline.listDirectory("one115", folderId, { ...options, offset, limit: 100 });
                        options.scope?.assertActive();
                        if (!entry.folderPath) {
                            const dirPath = extractDirFolderPath(dir);
                            if (dirPath) entry.folderPath = dirPath;
                        }
                        for (const item of Array.isArray(dir?.items) ? dir.items : []) {
                            if (isExternalSubtitleItem(item)) entry.hasExternalSubtitle = true;
                            if (isVideoItem(item) && hasHardSubtitleSignal(item?.name)) entry.hasHardSubtitle = true;
                        }
                        if (!dir?.hasMore || !(dir.nextOffset > offset)) {
                            scanComplete = !dir?.hasMore;
                            break;
                        }
                        offset = dir.nextOffset;
                    }
                } catch (error) {
                    if (options.scope?.disposed || isAuthOrAbortError(error)) throw error;
                }
            }
            if (entry.hasExternalSubtitle || scanComplete) {
                const hadExternalBefore = !entry.hasExternalSubtitle
                    && this.options.matching?.hasSessionExternalSubtitle?.([{ accountId: targetAccountId, folderId }]) === true;
                this.options.matching?.recordFolderSubtitleState?.(targetAccountId, folderId, Boolean(entry.hasExternalSubtitle));
                if (entry.hasExternalSubtitle) {
                    hasUpdatedState = true;
                    if (!emitAccountId && targetAccountId) emitAccountId = targetAccountId;
                    updatedFolderIds.add(folderId);
                    for (const carNum of collectCarNums([target.carNum, options.carNum])) {
                        updatedCarNums.add(carNum);
                        this.options.matching?.recordCarSubtitleState?.(targetAccountId, carNum, true);
                    }
                } else if (hadExternalBefore) {
                    hasUpdatedState = true;
                    if (!emitAccountId && targetAccountId) emitAccountId = targetAccountId;
                    updatedFolderIds.add(folderId);
                    for (const carNum of collectCarNums([target.carNum, options.carNum])) {
                        updatedCarNums.add(carNum);
                    }
                }
            }
        }
        if (hasUpdatedState) {
            await this.options.events?.emit("one115.subtitles.updated", {
                accountId: emitAccountId,
                folderIds: [...updatedFolderIds],
                carNums: [...updatedCarNums],
            });
        }
        return summary;
    }

    /** @param {{accountId?: string, carNum?: string}} [filter] */
    async records(filter = {}) {
        const keys = await this.options.storage.listValues();
        const results = [];
        for (const key of keys) {
            if (!String(key).startsWith(PREFIX)) continue;
            const record = await this.options.storage.getValue(key);
            if (!Number.isInteger(record?.version) || record.version < 1 || record?.key !== key || !/^\d+$/.test(record.accountId) || !/^\d+$/.test(record.folderId)) continue;
            if (filter.accountId && record.accountId !== filter.accountId || filter.carNum && record.carNum !== filter.carNum) continue;
            results.push(record);
        }
        return results.sort((a, b) => b.updatedAt - a.updatedAt);
    }

    /** @param {any} record @param {string} state @param {string} message */
    async save(record, state, message) {
        const folderPath = normalizeFolderPath(record?.folderPath);
        const next = { ...record, state, message, updatedAt: Date.now() };
        if (folderPath) next.folderPath = folderPath;
        else delete next.folderPath;
        await this.options.storage.setValue(record.key, next);
        return next;
    }

    /** @param {any} record @param {{scope?: any}} options */
    async inspect(record, options) {
        const account = await this.options.offline.getAccountIdentity("one115", options);
        if (account.accountId !== record.accountId) throw new TypeError("115 账号已切换，原上传记录已暂停");
        const verified = async (/** @type {any} */ evidence) => {
            options.scope?.assertActive();
            const current = await this.options.offline.getAccountIdentity("one115", options);
            if (current.accountId !== record.accountId) throw new TypeError("115 账号已切换，原上传记录已暂停");
            return evidence;
        };
        let offset = 0;
        const visited = new Set();
        /** @type {any[]} */ const sameNameFiles = [];
        /** @type {Set<string>} */ const existingNames = new Set();
        let folderPath = normalizeFolderPath(record.folderPath);
        for (let page = 0; page < 10; page++) {
            const result = await this.options.offline.listDirectory("one115", record.folderId, { ...options, offset, limit: 100 });
            if (!folderPath) folderPath = extractDirFolderPath(result);
            const fingerprint = result.items.map((/** @type {any} */ item) => `${item.fileId}/${item.name}`).join("|");
            if (fingerprint && visited.has(fingerprint)) throw new TypeError("115 目录分页重复，结果未完整");
            visited.add(fingerprint);
            for (const item of result.items) {
                if (item.name) existingNames.add(String(item.name));
                if (!item.isFolder && item.name === record.filename) sameNameFiles.push(item);
            }
            if (!result.hasMore) {
                const identical = sameNameFiles.find(item => item.size === record.size && (item.sha1 && item.sha1.toLowerCase() === record.sha1 || record.fileId && item.fileId === record.fileId)) || null;
                return verified({ identical, sameName: sameNameFiles.length > 0, sameNameFiles, existingNames, complete: true, ...(folderPath ? { folderPath } : {}) });
            }
            if (!Number.isSafeInteger(result.nextOffset) || result.nextOffset <= offset) throw new TypeError("115 目录分页未推进");
            offset = result.nextOffset;
        }
        const identical = sameNameFiles.find(item => item.size === record.size && (item.sha1 && item.sha1.toLowerCase() === record.sha1 || record.fileId && item.fileId === record.fileId)) || null;
        return verified({ identical, sameName: sameNameFiles.length > 0, sameNameFiles, existingNames, complete: false, ...(folderPath ? { folderPath } : {}) });
    }

    /** Settle a confirmed landed upload, cleaning up older replaced files when recorded.
     * @param {any} record @param {string} landedFileId @param {{scope?: any}} [options]
     */
    async settleAfterLanding(record, landedFileId, options = {}) {
        const deleteIds = (Array.isArray(record.replaceFileIds) ? record.replaceFileIds : [])
            .map((/** @type {unknown} */ id) => String(id ?? "").trim())
            .filter((/** @type {string} */ id) => Boolean(id) && id !== landedFileId);
        if (!deleteIds.length) {
            const cleaned = record.version >= 2 && record.replaceFileIds?.length ? { ...record, replaceFileIds: [], cleanupState: "done" } : record;
            return this.finish(cleaned, landedFileId);
        }
        let pending = await this.save({ ...record, fileId: landedFileId, cleanupState: "pending" }, "pending", "新字幕已核实落地，正在清理旧同名文件");
        try {
            options.scope?.assertActive();
            const current = await this.currentAccount(options);
            if (current.accountId !== record.accountId) throw new TypeError("115 账号已切换，原上传记录已暂停");
            await this.options.offline.deleteFiles("one115", deleteIds, { ...options, expectedAccountId: record.accountId });
            pending = { ...pending, replaceFileIds: [], cleanupState: "done" };
            return this.finish(pending, landedFileId, "已核实上传完成并清理旧同名文件");
        } catch (error) {
            if (options.scope?.disposed || isAuthOrAbortError(error)) throw error;
            return this.save({ ...pending, cleanupState: "failed" }, "pending", "新字幕已落地，但清理旧同名文件失败，可重试删旧");
        }
    }

    /** Only positive remote evidence settles an uncertain dispatch. @param {any} record @param {{scope?: any}} [options] */
    async reconcile(record, options = {}) {
        const blocked = this.availability();
        if (blocked) throw new TypeError(blocked);
        return /** @type {LockManager} */ (this.locks).request(record.key, async () => {
            const current = await this.options.storage.getValue(record.key);
            if (!current || !Number.isInteger(current.version) || current.version < 1) throw new TypeError("上传恢复记录无效");
            if (current.version > RECORD_VERSION) throw new TypeError("检测到高版本上传记录，请升级脚本后再核对");
            const evidence = await this.inspect(current, options);
            const nextRecord = !normalizeFolderPath(current.folderPath) && evidence.folderPath
                ? { ...current, folderPath: evidence.folderPath }
                : current;
            if (evidence.identical) return this.settleAfterLanding(nextRecord, evidence.identical.fileId, options);
            return this.save(nextRecord, "pending", evidence.complete ? "远端证据不足，请保留记录并核对目录" : "目录结果未完整，上传结果待确认");
        });
    }

    /** @param {any} record @param {string} fileId @param {string} [message] */
    async finish(record, fileId, message = "已核实上传完成") {
        const next = await this.save({ ...record, fileId }, "success", message);
        const matching = this.options.matching;
        const accountId = String(record.accountId || matching?.accountId || "").trim();
        const folderId = String(record.folderId || "").trim();
        const carNums = collectCarNums([record.carNum]);
        const hasGranularWriteback = typeof matching?.recordFolderSubtitleState === "function"
            || typeof matching?.recordCarSubtitleState === "function";
        if (hasGranularWriteback) {
            if (folderId) matching.recordFolderSubtitleState?.(accountId, folderId, true);
            for (const carNum of carNums) matching.recordCarSubtitleState?.(accountId, carNum, true);
        } else {
            matching?.clear?.();
        }
        await this.options.events?.emit("subtitle.uploaded", { carNum: record.carNum, folderId: record.folderId, accountId: record.accountId });
        if (folderId || carNums.length) {
            await this.options.events?.emit("one115.subtitles.updated", {
                accountId,
                folderIds: folderId ? [folderId] : [],
                carNums,
            });
        }
        return next;
    }

    /** One durable intent per account/directory/name. A recovered ambiguous request is never replayed.
     * @param {{carNum: string, accountId?: string, folderId?: string, folderPath?: string, conflictMode?: "skip" | "keep-both" | "overwrite", filename: string, bytes: ArrayBuffer}} input
     * @param {{scope?: any}} [options]
     * @returns {Promise<any>}
     */
    async submit(input, options = {}) {
        const blocked = this.availability();
        if (blocked) throw new TypeError(blocked);
        const extension = input.filename.split(".").pop() || "";
        if (subtitleFilename(input.filename, extension) !== input.filename) throw new TypeError("字幕上传目标无效");
        const asset = parseSubtitleAsset(input.bytes, { extension });
        const sha1 = await digest(asset.bytes);
        const conflictMode = input.conflictMode === "keep-both" || input.conflictMode === "overwrite" ? input.conflictMode : "skip";

        let accountId = String(input.accountId ?? "").trim();
        let folderId = String(input.folderId ?? "").trim();
        let resolvedPath = "";
        if (!folderId && input.folderPath) {
            const normalizedPath = normalizeFolderPath(input.folderPath);
            if (!normalizedPath) throw new TypeError("字幕默认目录路径无效");
            const liveAccount = await this.currentAccount(options);
            const liveAccountId = String(liveAccount?.accountId ?? "").trim();
            if (accountId && accountId !== liveAccountId) throw new TypeError("115 账号已切换，原上传记录已暂停");
            accountId = liveAccountId;
            if (!/^\d+$/.test(accountId)) throw new TypeError("115 账号信息无效");
            const folderLockKey = PREFIX + "folder_" + await digest(new TextEncoder().encode(JSON.stringify([accountId, "folder", normalizedPath])).buffer);
            const ensured = await /** @type {LockManager} */ (this.locks).request(folderLockKey, async () => {
                options.scope?.assertActive();
                const resolved = await this.options.offline.ensureFolderPath("one115", normalizedPath, {
                    create: true,
                    expectedAccountId: accountId,
                    scope: options.scope,
                });
                const resolvedId = String(resolved?.folderId ?? "").trim();
                if (!/^\d+$/.test(resolvedId)) throw new TypeError("未能创建或定位 115 字幕默认目录");
                return { folderId: resolvedId, path: normalizeFolderPath(resolved?.path) };
            });
            folderId = ensured.folderId;
            resolvedPath = ensured.path;
        }
        if (!/^\d+$/.test(accountId) || !/^\d+$/.test(folderId)) throw new TypeError("字幕上传目标无效");
        const folderPath = normalizeFolderPath(input.folderPath) || resolvedPath || "";

        const key = PREFIX + await digest(new TextEncoder().encode(JSON.stringify([accountId, folderId, input.filename])).buffer);
        const outcome = await /** @type {LockManager} */ (this.locks).request(key, async () => {
            options.scope?.assertActive();
            let record = await this.options.storage.getValue(key);
            if (record) {
                if (Number.isInteger(record.version) && record.version > RECORD_VERSION) {
                    throw new TypeError("检测到高版本上传记录，请升级脚本");
                }
                if (![1, RECORD_VERSION].includes(record.version) || record.accountId !== accountId || record.folderId !== folderId || record.filename !== input.filename) {
                    throw new TypeError("上传记录版本或目标无效");
                }
            }
            const previous = record?.state;
            const isTerminal = !previous || TERMINAL_STATES.has(previous);
            if (conflictMode === "overwrite") {
                if (!isTerminal && record && record.sha1 !== sha1) {
                    throw new TypeError("该文件名尚有未完成的上传记录，请先核对远端");
                }
            } else if (record && record.sha1 !== sha1) {
                throw new TypeError("该文件名已有另一份上传记录，请更改名称或先核对远端");
            }

            if (!record || (conflictMode === "overwrite" && isTerminal)) {
                const effectiveFolderPath = folderPath || normalizeFolderPath(record?.folderPath);
                record = {
                    version: RECORD_VERSION,
                    key,
                    carNum: input.carNum,
                    accountId,
                    folderId,
                    ...(effectiveFolderPath ? { folderPath: effectiveFolderPath } : {}),
                    filename: input.filename,
                    size: asset.size,
                    sha1,
                    conflictMode,
                    replaceFileIds: [],
                    cleanupState: "none",
                    fileId: "",
                    createdAt: record?.createdAt || Date.now(),
                };
            } else if (!normalizeFolderPath(record.folderPath) && folderPath) {
                record = { ...record, folderPath };
            }
            // This write must complete before directory requests and either POST.
            const initialState = !isTerminal ? previous : "prepared";
            const initialMessage = !isTerminal ? record.message : "已保存上传意图";
            record = await this.save(record, initialState, initialMessage);

            const before = await this.inspect(record, options);
            if (!normalizeFolderPath(record.folderPath) && before.folderPath) {
                record = { ...record, folderPath: before.folderPath };
            }
            if (before.identical) return { result: await this.settleAfterLanding(record, before.identical.fileId, options) };
            if (!isTerminal || (conflictMode !== "overwrite" && previous === "success")) {
                return { result: await this.save(record, "pending", "原请求结果尚未核实，未重复上传") };
            }
            if (!before.complete) return { result: await this.save(record, "failed", "目录结果未完整，未提交上传") };

            let replaceFileIds = /** @type {string[]} */ ([]);
            if (before.sameName) {
                if (conflictMode === "skip") {
                    return { result: await this.save(record, "skipped", "目录已有同名文件，已跳过") };
                }
                if (conflictMode === "keep-both") {
                    const nextFilename = pickUniqueFilename(input.filename, before.existingNames);
                    await this.save(record, "skipped", `目录已有同名文件，已另存为 ${nextFilename}`);
                    return { redirectFilename: nextFilename, folderPath: normalizeFolderPath(record.folderPath) };
                }
                replaceFileIds = before.sameNameFiles
                    .map((/** @type {any} */ item) => String(item.fileId ?? "").trim())
                    .filter(Boolean);
            }

            record = await this.save({
                ...record,
                version: RECORD_VERSION,
                conflictMode,
                replaceFileIds,
                cleanupState: replaceFileIds.length ? "pending" : "none",
            }, "dispatching", "正在上传，意外中断后需核对远端");
            let dispatched = false;
            try {
                const response = await this.options.offline.uploadSubtitle("one115", { ...input, accountId, folderId, bytes: asset.bytes }, { ...options, onMutationDispatch: () => { dispatched = true; } });
                record = await this.save({ ...record, fileId: response.fileId || "" }, "pending", "上传请求已完成，正在核对目录");
                const after = await this.inspect(record, options);
                if (!normalizeFolderPath(record.folderPath) && after.folderPath) {
                    record = { ...record, folderPath: after.folderPath };
                }
                if (after.identical) return { result: await this.settleAfterLanding(record, after.identical.fileId, options) };
                return { result: await this.save(record, "pending", "上传响应已返回，远端文件尚待核实") };
            } catch (error) {
                return { result: await this.save(record, dispatched ? "pending" : "failed", dispatched ? "上传结果不明，请核对远端后继续" : error instanceof Error ? error.message : "上传未提交") };
            }
        });
        if (outcome.redirectFilename) {
            return this.submit({
                ...input,
                accountId,
                folderId,
                folderPath: outcome.folderPath || folderPath,
                filename: outcome.redirectFilename,
                conflictMode: "skip",
            }, options);
        }
        return outcome.result;
    }
}
