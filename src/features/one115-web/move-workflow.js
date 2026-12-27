// @ts-check
import { redactSensitiveXmlTags } from "../../core/one-one-five-diagnostic-redact.js";
import { open115FolderPicker } from "../../ui/detail/one115-folder-picker.js";

export const MOVE_BATCH_SIZE = 20;
export const MOVE_VERIFY_BACKOFF_MS = Object.freeze([0, 800, 1600, 3200]);
export const MOVE_AUTO_RETRY_DELAY_MS = 800;
export const MOVE_TRANSIENT_ERROR_CODES = new Set(["RATE_LIMITED", "TIMEOUT", "NETWORK_ERROR"]);
const FATAL_MOVE_ERROR_CODES = new Set(["AUTH_REQUIRED", "TOKEN_EXPIRED", "ACCOUNT_MISMATCH", "SUBMISSION_ACCOUNT_CHANGED", "PAN115_ACCOUNT_MISMATCH"]);
const MAX_VERIFY_PAGES = 20;

/** @param {unknown} value */
export function normalizeFolderId(value) {
    const raw = String(value ?? "").trim();
    return /^\d+$/.test(raw) ? raw : "";
}

/** @param {Record<string, any> | null | undefined} item */
function getItemId(item) {
    if (!item || typeof item !== "object") return "";
    return String(item.isFolder ? (item.folderId || item.folderCid || item.fileId || "") : (item.fileId || item.folderId || item.folderCid || "")).trim();
}

/** @param {unknown} error */
export function classifyMoveError(error) {
    const rawCode = String(/** @type {any} */ (error)?.code ?? "").trim().toUpperCase();
    const rawName = String(/** @type {any} */ (error)?.name ?? "").trim().toUpperCase();
    const rawMessage = error instanceof Error ? error.message : String(error ?? "115 移动失败");
    const message = redactSensitiveXmlTags(rawMessage) || "115 移动失败";
    const code = rawCode || (rawName === "ABORTERROR" ? "ABORTED" : "UNKNOWN");
    return {
        code,
        transient: MOVE_TRANSIENT_ERROR_CODES.has(code),
        fatal: FATAL_MOVE_ERROR_CODES.has(code),
        message,
    };
}

/** @param {number} delayMs @param {AbortSignal | undefined} signal */
function defaultSleep(delayMs, signal) {
    if (signal?.aborted) return Promise.reject(Object.assign(new Error("操作已取消"), { code: "ABORTED" }));
    if (delayMs <= 0) return Promise.resolve();
    return new Promise((/** @type {(value?: void) => void} */ resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(Object.assign(new Error("操作已取消"), { code: "ABORTED" }));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, delayMs);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

/**
 * Validate destination folder against same-parent, self, and descendant moves.
 * @param {{
 *   items: readonly Record<string, any>[],
 *   targetFolderId: unknown,
 *   sourceFolderId?: unknown,
 *   targetAncestorIds?: readonly unknown[],
 * }} options
 * @returns {{ok: true, targetFolderId: string} | {ok: false, reason: "invalid-target" | "empty-items" | "same-parent" | "self" | "descendant", message: string}}
 */
export function validateMoveTarget({ items, targetFolderId, sourceFolderId = "", targetAncestorIds = [] }) {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) return { ok: false, reason: "empty-items", message: "没有可移动的条目" };
    const targetId = normalizeFolderId(targetFolderId);
    if (!targetId) return { ok: false, reason: "invalid-target", message: "目标目录 ID 无效" };

    const sourceId = normalizeFolderId(sourceFolderId);
    if (sourceId && targetId === sourceId) {
        return { ok: false, reason: "same-parent", message: "不能将条目移入当前所在目录" };
    }
    const ancestorSet = new Set(
        (Array.isArray(targetAncestorIds) ? targetAncestorIds : []).map((id) => normalizeFolderId(id)).filter(Boolean),
    );
    for (const item of list) {
        const parentId = normalizeFolderId(item?.parentFolderId);
        if (parentId && parentId === targetId) {
            return { ok: false, reason: "same-parent", message: "不能将条目移入其同源父目录" };
        }
        if (item?.isFolder) {
            const folderId = normalizeFolderId(getItemId(item));
            if (folderId && folderId === targetId) {
                return { ok: false, reason: "self", message: "不能将文件夹移入自身" };
            }
            if (folderId && ancestorSet.has(folderId)) {
                return { ok: false, reason: "descendant", message: "不能将文件夹移入其子文件夹" };
            }
        }
    }
    return { ok: true, targetFolderId: targetId };
}

/** @param {any} offline @param {string} folderId @param {{scope?: any, maxPages?: number}} [options] */
async function readDirectoryIds(offline, folderId, { scope, maxPages = MAX_VERIFY_PAGES } = {}) {
    /** @type {Set<string>} */
    const ids = new Set();
    let offset = 0;
    let hasMore = true;
    let pages = 0;
    while (hasMore && pages < maxPages) {
        scope?.assertActive?.();
        const page = await offline.listDirectory("one115", folderId, { offset, limit: 100, scope });
        const entries = Array.isArray(page?.items) ? page.items : [];
        for (const entry of entries) {
            const id = getItemId(entry);
            if (id) ids.add(id);
        }
        pages += 1;
        const nextOffset = Number(page?.nextOffset);
        offset = Number.isFinite(nextOffset) && nextOffset >= 0 ? nextOffset : offset + entries.length;
        hasMore = Boolean(page?.hasMore) && entries.length > 0;
    }
    return { ids, complete: !hasMore };
}

/**
 * Verify moved items by querying BOTH source and target directories with backoff.
 * Never treats disappearance from source alone as success.
 * @param {{
 *   offline: any,
 *   items: readonly Record<string, any>[],
 *   sourceFolderId: string,
 *   targetFolderId: string,
 *   backoffs?: readonly number[],
 *   sleep?: (ms: number, signal?: AbortSignal) => Promise<void>,
 *   scope?: any,
 *   maxPages?: number,
 * }} options
 */
export async function verifyMoveBatchDualDir({
    offline,
    items,
    sourceFolderId,
    targetFolderId,
    backoffs = MOVE_VERIFY_BACKOFF_MS,
    sleep = defaultSleep,
    scope,
    maxPages = MAX_VERIFY_PAGES,
}) {
    const schedule = Array.isArray(backoffs) && backoffs.length ? backoffs : MOVE_VERIFY_BACKOFF_MS;
    const pending = [...items];
    /** @type {Set<string>} */
    const landedIds = new Set();
    /** @type {Set<string>} */
    const lastSourceIds = new Set();
    /** @type {Set<string>} */
    const lastTargetIds = new Set();
    /** @type {string[]} */
    const verifyErrors = [];
    let targetVerified = false;

    for (const delayMs of schedule) {
        if (delayMs > 0) await sleep(delayMs, scope?.signal);
        scope?.assertActive?.();
        const [sourceRes, targetRes] = await Promise.allSettled([
            sourceFolderId ? readDirectoryIds(offline, sourceFolderId, { scope, maxPages }) : Promise.resolve({ ids: new Set(), complete: true }),
            readDirectoryIds(offline, targetFolderId, { scope, maxPages }),
        ]);

        if (sourceRes.status === "fulfilled") {
            lastSourceIds.clear();
            for (const id of sourceRes.value.ids) lastSourceIds.add(id);
        } else {
            verifyErrors.push(redactSensitiveXmlTags(sourceRes.reason instanceof Error ? sourceRes.reason.message : String(sourceRes.reason)));
        }
        let roundTargetComplete = false;
        if (targetRes.status === "fulfilled") {
            roundTargetComplete = targetRes.value.complete === true;
            lastTargetIds.clear();
            for (const id of targetRes.value.ids) lastTargetIds.add(id);
            for (const item of pending) {
                const id = getItemId(item);
                if (id && lastTargetIds.has(id)) landedIds.add(id);
            }
        } else {
            verifyErrors.push(redactSensitiveXmlTags(targetRes.reason instanceof Error ? targetRes.reason.message : String(targetRes.reason)));
        }
        targetVerified = roundTargetComplete;

        if (pending.every((item) => landedIds.has(getItemId(item)))) break;
    }

    /** @type {Record<string, any>[]} */ const landed = [];
    /** @type {Record<string, any>[]} */ const stillInSource = [];
    /** @type {Record<string, any>[]} */ const unverified = [];
    for (const item of pending) {
        const id = getItemId(item);
        if (id && landedIds.has(id)) {
            landed.push(item);
        } else if (id && lastSourceIds.has(id)) {
            stillInSource.push(item);
        } else {
            unverified.push(item);
        }
    }
    return {
        landed,
        stillInSource,
        unverified,
        missingFromTarget: [...stillInSource, ...unverified],
        targetVerified,
        verifyErrors,
    };
}

/**
 * Move one batch keeping underlying moveItems retryCount at 0.
 * On failure/timeout, perform dual-directory verification first; retry at most ONCE
 * on confirmed-unlanded items when the error is transient.
 * @param {{
 *   offline: any,
 *   items: readonly Record<string, any>[],
 *   sourceFolderId: string,
 *   targetFolderId: string,
 *   expectedAccountId?: string,
 *   backoffs?: readonly number[],
 *   retryDelayMs?: number,
 *   sleep?: (ms: number, signal?: AbortSignal) => Promise<void>,
 *   scope?: any,
 * }} options
 */
export async function moveBatchWithDualDirVerify({
    offline,
    items,
    sourceFolderId,
    targetFolderId,
    expectedAccountId = "",
    backoffs = MOVE_VERIFY_BACKOFF_MS,
    retryDelayMs = MOVE_AUTO_RETRY_DELAY_MS,
    sleep = defaultSleep,
    scope,
}) {
    const ids = items.map((item) => getItemId(item)).filter(Boolean);
    if (!ids.length) {
        return { succeeded: [], unresolved: [...items], autoRetried: false, attempts: 0, fatal: false, warnings: ["条目缺少有效 ID"] };
    }

    /** @type {Record<string, any>} */
    const moveContext = { scope };
    if (expectedAccountId) moveContext.expectedAccountId = expectedAccountId;

    // Never pass retryCount here; one115 manifest keeps POST file.move at retryCount: 0.
    try {
        await offline.moveItems("one115", ids, targetFolderId, moveContext);
        return { succeeded: [...items], unresolved: [], autoRetried: false, attempts: 1, fatal: false, warnings: [] };
    } catch (firstError) {
        const info = classifyMoveError(firstError);
        /** @type {string[]} */
        const warnings = [`移动批次失败（${info.code}）：${info.message}`];
        const verification = await verifyMoveBatchDualDir({
            offline,
            items,
            sourceFolderId,
            targetFolderId,
            backoffs,
            sleep,
            scope,
        });
        if (verification.verifyErrors.length) {
            warnings.push(`回查目录提示：${verification.verifyErrors[0]}`);
        }
        const succeeded = [...verification.landed];
        const remaining = [...verification.missingFromTarget];
        if (!remaining.length) {
            return { succeeded, unresolved: [], autoRetried: false, attempts: 1, fatal: false, warnings };
        }
        if (!info.transient || !verification.targetVerified) {
            return { succeeded, unresolved: remaining, autoRetried: false, attempts: 1, fatal: info.fatal, warnings };
        }

        const retryIds = remaining.map((item) => getItemId(item)).filter(Boolean);
        if (!retryIds.length) {
            return { succeeded, unresolved: remaining, autoRetried: false, attempts: 1, fatal: false, warnings };
        }

        await sleep(Math.max(0, retryDelayMs), scope?.signal);
        scope?.assertActive?.();

        try {
            await offline.moveItems("one115", retryIds, targetFolderId, moveContext);
            return {
                succeeded: [...succeeded, ...remaining],
                unresolved: [],
                autoRetried: true,
                attempts: 2,
                fatal: false,
                warnings,
            };
        } catch (retryError) {
            const retryInfo = classifyMoveError(retryError);
            warnings.push(`自动补试未完成（${retryInfo.code}）：${retryInfo.message}`);
            const recheck = await verifyMoveBatchDualDir({
                offline,
                items: remaining,
                sourceFolderId,
                targetFolderId,
                backoffs,
                sleep,
                scope,
            });
            return {
                succeeded: [...succeeded, ...recheck.landed],
                unresolved: recheck.missingFromTarget,
                autoRetried: true,
                attempts: 2,
                fatal: retryInfo.fatal,
                warnings,
            };
        }
    }
}

/** @param {{offline: any, targetFolderId: string, expectedAccountId?: string, scope?: any, now?: () => number}} options */
async function touchTargetFolder({ offline, targetFolderId, expectedAccountId = "", scope, now = Date.now }) {
    if (typeof offline?.createFolder !== "function" || typeof offline?.deleteFiles !== "function") {
        return { ok: false, warning: "目标目录更新时间刷新跳过：当前适配器不支持创建/删除临时标记" };
    }
    const markerName = `.jhs-touch-${now()}`;
    /** @type {Record<string, any>} */
    const ctx = { scope };
    if (expectedAccountId) ctx.expectedAccountId = expectedAccountId;
    try {
        const created = await offline.createFolder("one115", markerName, targetFolderId, ctx);
        const markerId = normalizeFolderId(created?.folderId);
        if (!markerId) return { ok: false, warning: "目标目录更新时间刷新未完成：未返回临时标记 ID" };
        await offline.deleteFiles("one115", [markerId], ctx);
        return { ok: true, warning: "" };
    } catch (error) {
        const detail = redactSensitiveXmlTags(error instanceof Error ? error.message : String(error ?? ""));
        return { ok: false, warning: `移动已成功，但刷新目标目录更新时间失败：${detail || "未知原因"}` };
    }
}

/**
 * Run the full 115 move-and-merge workflow with target guard, 20-item batches,
 * dual-dir verification, max 1 auto retry, optional touchFolder, and manual retry hook.
 * @param {{
 *   items: readonly Record<string, any>[],
 *   sourceFolderId?: string,
 *   targetFolderId?: string,
 *   targetAncestorIds?: readonly string[],
 *   offline: any,
 *   openFolderPicker?: (options: any) => Promise<any>,
 *   folderPickerOptions?: Record<string, any>,
 *   settings?: Record<string, any>,
 *   expectedAccountId?: string,
 *   scope?: any,
 *   sleep?: (ms: number, signal?: AbortSignal) => Promise<void>,
 *   backoffs?: readonly number[],
 *   retryDelayMs?: number,
 *   batchSize?: number,
 *   onProgress?: (info: {done: number, total: number, batchIndex: number, batchCount: number}) => void,
 *   now?: () => number,
 * }} options
 */
export async function runOne15MoveWorkflow({
    items,
    sourceFolderId = "",
    targetFolderId = "",
    targetAncestorIds = [],
    offline,
    openFolderPicker = open115FolderPicker,
    folderPickerOptions = {},
    settings = {},
    expectedAccountId = "",
    scope,
    sleep = defaultSleep,
    backoffs = MOVE_VERIFY_BACKOFF_MS,
    retryDelayMs = MOVE_AUTO_RETRY_DELAY_MS,
    batchSize = MOVE_BATCH_SIZE,
    onProgress,
    now = Date.now,
}) {
    const list = Array.isArray(items) ? items : [];
    const normalizedSource = normalizeFolderId(sourceFolderId || list[0]?.parentFolderId);
    let resolvedTarget = normalizeFolderId(targetFolderId);
    let resolvedAncestors = [...(Array.isArray(targetAncestorIds) ? targetAncestorIds : [])];

    if (!resolvedTarget) {
        if (openFolderPicker === open115FolderPicker && (!folderPickerOptions?.document || !folderPickerOptions?.dialog)) {
            const message = "无法打开目录选择器：缺少必需的 document 或 dialog 上下文";
            return {
                status: "failed",
                sourceFolderId: normalizedSource,
                targetFolderId: "",
                succeeded: [],
                unresolved: [],
                autoRetriedBatches: 0,
                totalWriteAttempts: 0,
                touched: false,
                warnings: [message],
                message,
                retryUnresolved: null,
            };
        }
        const picked = await openFolderPicker({
            ...folderPickerOptions,
            offline,
            accountId: expectedAccountId || folderPickerOptions.accountId || "",
            initialCid: folderPickerOptions.initialCid || normalizedSource || "0",
            title: folderPickerOptions.title || "选择移动目标目录",
            scope,
        });
        if (!picked) {
            return {
                status: "cancelled",
                sourceFolderId: normalizedSource,
                targetFolderId: "",
                succeeded: [],
                unresolved: [],
                autoRetriedBatches: 0,
                totalWriteAttempts: 0,
                touched: false,
                warnings: [],
                message: "已取消移动",
                retryUnresolved: null,
            };
        }
        resolvedTarget = normalizeFolderId(picked.cid ?? picked.folderId);
        if (Array.isArray(picked.trail)) {
            resolvedAncestors = picked.trail.map((/** @type {any} */ entry) => String(entry?.cid ?? entry?.folderId ?? "")).filter(Boolean);
        }
    }

    const validation = validateMoveTarget({
        items: list,
        sourceFolderId: normalizedSource,
        targetFolderId: resolvedTarget,
        targetAncestorIds: resolvedAncestors,
    });
    if (!validation.ok) {
        return {
            status: "blocked",
            reason: validation.reason,
            message: validation.message,
            sourceFolderId: normalizedSource,
            targetFolderId: resolvedTarget,
            succeeded: [],
            unresolved: [],
            autoRetriedBatches: 0,
            totalWriteAttempts: 0,
            touched: false,
            warnings: [validation.message],
            retryUnresolved: null,
        };
    }

    const effectiveBatchSize = Math.max(1, Math.trunc(batchSize || MOVE_BATCH_SIZE));
    const batchCount = Math.ceil(list.length / effectiveBatchSize);
    /** @type {Record<string, any>[]} */ const succeeded = [];
    /** @type {Record<string, any>[]} */ const unresolved = [];
    /** @type {string[]} */ const warnings = [];
    let autoRetriedBatches = 0;
    let totalWriteAttempts = 0;

    for (let i = 0; i < batchCount; i += 1) {
        if (scope?.signal?.aborted) {
            unresolved.push(...list.slice(i * effectiveBatchSize));
            warnings.push("移动已中止，未处理条目已保留在未完成列表");
            break;
        }
        const chunk = list.slice(i * effectiveBatchSize, (i + 1) * effectiveBatchSize);
        const batchRes = await moveBatchWithDualDirVerify({
            offline,
            items: chunk,
            sourceFolderId: normalizedSource,
            targetFolderId: validation.targetFolderId,
            expectedAccountId,
            backoffs,
            retryDelayMs,
            sleep,
            scope,
        });
        succeeded.push(...batchRes.succeeded);
        unresolved.push(...batchRes.unresolved);
        warnings.push(...batchRes.warnings);
        if (batchRes.autoRetried) autoRetriedBatches += 1;
        totalWriteAttempts += batchRes.attempts;
        onProgress?.({ done: succeeded.length + unresolved.length, total: list.length, batchIndex: i, batchCount });
        if (batchRes.fatal) {
            unresolved.push(...list.slice((i + 1) * effectiveBatchSize));
            break;
        }
    }

    let touched = false;
    const touchEnabled = settings?.enable115WebMoveTouchFolder === true;
    if (touchEnabled && succeeded.length > 0) {
        const touchRes = await touchTargetFolder({
            offline,
            targetFolderId: validation.targetFolderId,
            expectedAccountId,
            scope,
            now,
        });
        touched = touchRes.ok;
        if (touchRes.warning) warnings.push(touchRes.warning);
    }

    const status = unresolved.length === 0 ? "completed" : succeeded.length > 0 ? "partial" : "failed";
    const retryUnresolved = unresolved.length > 0
        ? () => runOne15MoveWorkflow({
            items: unresolved,
            sourceFolderId: normalizedSource,
            targetFolderId: validation.targetFolderId,
            targetAncestorIds: resolvedAncestors,
            offline,
            openFolderPicker,
            folderPickerOptions,
            settings,
            expectedAccountId,
            scope,
            sleep,
            backoffs,
            retryDelayMs,
            batchSize: effectiveBatchSize,
            onProgress,
            now,
        })
        : null;

    return {
        status,
        sourceFolderId: normalizedSource,
        targetFolderId: validation.targetFolderId,
        succeeded,
        unresolved,
        autoRetriedBatches,
        totalWriteAttempts,
        touched,
        warnings,
        message: status === "completed" ? `已移动 ${succeeded.length} 项` : `已完成 ${succeeded.length} 项，${unresolved.length} 项未完成`,
        retryUnresolved,
    };
}
