// @ts-check
import { redactSensitiveXmlTags } from "../../core/one-one-five-diagnostic-redact.js";
import { extractLocal115Code } from "../../core/one-one-five-organize-rules.js";

export const JAVTRAILERS_SEARCH_URL_PREFIX = "https://javtrailers.com/search/";

const DEFAULT_JAVDB_ORIGIN = "https://javdb.com";
const DEFAULT_JAVBUS_ORIGIN = "https://www.javbus.com";
const ALLOWED_EXTERNAL_HOSTS = new Set(["javdb.com", "www.javdb.com", "javbus.com", "www.javbus.com", "javtrailers.com", "www.javtrailers.com", "adult.contents.fc2.com"]);

/** @param {unknown} value @param {string} fallback */
function resolveSafeHttpsOrigin(value, fallback) {
    const raw = String(value ?? "").trim();
    if (!raw) return fallback;
    try {
        const parsed = new URL(raw);
        if (parsed.protocol !== "https:") return fallback;
        if (!ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) return fallback;
        return parsed.origin;
    } catch {
        return fallback;
    }
}

/** @param {unknown} value */
function normalizeFolderId(value) {
    const raw = String(value ?? "").trim();
    return /^\d+$/.test(raw) ? raw : "";
}

/** Build the javtrailers external search fallback URL (external jump only, no direct resolver).
 * @param {unknown} carNum
 */
export function buildJavtrailersFallbackUrl(carNum) {
    return `${JAVTRAILERS_SEARCH_URL_PREFIX}${encodeURIComponent(String(carNum ?? "").trim())}`;
}

/** Build HTTPS-whitelisted external jump URLs with strict encodeURIComponent.
 * @param {unknown} carNum
 * @param {{javdbOrigin?: string, javbusOrigin?: string}} [options]
 */
export function buildExternalJumpUrls(carNum, { javdbOrigin = DEFAULT_JAVDB_ORIGIN, javbusOrigin = DEFAULT_JAVBUS_ORIGIN } = {}) {
    const code = String(carNum ?? "").trim();
    if (!code) return [];
    const encoded = encodeURIComponent(code);
    const dbOrigin = resolveSafeHttpsOrigin(javdbOrigin, DEFAULT_JAVDB_ORIGIN);
    const busOrigin = resolveSafeHttpsOrigin(javbusOrigin, DEFAULT_JAVBUS_ORIGIN);
    const urls = [
        { id: "javdb", label: "JavDB", url: `${dbOrigin}/search?q=${encoded}&f=all` },
        { id: "javbus", label: "JavBus", url: `${busOrigin}/${encoded}` },
    ];
    const fc2Match = code.match(/^FC2[-_\s]*PPV[-_\s]*(\d+)$/i);
    if (fc2Match) {
        urls.push({ id: "fc2", label: "FC2", url: `https://adult.contents.fc2.com/article/${encodeURIComponent(fc2Match[1])}/` });
    }
    return urls;
}

/** Safely open an HTTPS external URL in a new tab.
 * @param {unknown} url
 * @param {{openInTab?: ((url: string, opts?: Record<string, any>) => unknown) | null, windowObj?: {open?: (url: string, target: string, features: string) => unknown} | null}} [options]
 */
export function openSafeExternalUrl(url, { openInTab = /** @type {any} */ (globalThis).GM_openInTab, windowObj = globalThis.window } = {}) {
    let parsed;
    try {
        parsed = new URL(String(url ?? ""));
    } catch {
        return { ok: false, message: "无效的外站链接" };
    }
    if (parsed.protocol !== "https:") {
        return { ok: false, message: "仅允许打开 HTTPS 安全链接" };
    }
    if (typeof openInTab === "function") {
        openInTab(parsed.href, { active: true, insert: true });
        return { ok: true, url: parsed.href };
    }
    if (typeof windowObj?.open === "function") {
        windowObj.open(parsed.href, "_blank", "noopener,noreferrer");
        return { ok: true, url: parsed.href };
    }
    return { ok: false, message: "当前环境不支持打开新标签页" };
}

/**
 * Lightweight native-DOM carNum prompt for search/query only (never renames 115 files).
 * @param {{
 *   document: Document,
 *   title?: string,
 *   message?: string,
 *   defaultValue?: string,
 *   scope?: {signal?: AbortSignal},
 * }} options
 * @returns {Promise<string | null>}
 */
export function promptCarNumForAction({
    document,
    title = "输入番号",
    message = "未从文件名识别出番号，请手动输入：",
    defaultValue = "",
    scope,
}) {
    if (!document?.body) return Promise.resolve(null);
    return new Promise((resolve) => {
        const panel = document.createElement("div");
        panel.className = "jhs-115-carnum-prompt jhs-ui";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-modal", "true");

        const heading = document.createElement("h3");
        heading.textContent = title;

        const desc = document.createElement("p");
        desc.textContent = `${message}（仅用于本次搜索与查询，不会修改 115 文件名）`;

        const input = document.createElement("input");
        input.type = "text";
        input.value = String(defaultValue || "");
        input.placeholder = "例如 SSIS-001";

        const actions = document.createElement("div");
        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = "jhs-btn jhs-btn--primary";
        confirmBtn.dataset.action = "confirm";
        confirmBtn.textContent = "确定";

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "jhs-btn jhs-btn--secondary";
        cancelBtn.dataset.action = "cancel";
        cancelBtn.textContent = "取消";

        actions.append(confirmBtn, cancelBtn);
        panel.append(heading, desc, input, actions);
        document.body.append(panel);

        let settled = false;
        /** @param {string | null} result */
        const finish = (result) => {
            if (settled) return;
            settled = true;
            scope?.signal?.removeEventListener("abort", onAbort);
            panel.remove();
            resolve(result);
        };
        const onAbort = () => finish(null);
        scope?.signal?.addEventListener("abort", onAbort, { once: true });

        confirmBtn.addEventListener("click", () => {
            const value = input.value.trim();
            finish(value || null);
        });
        cancelBtn.addEventListener("click", () => finish(null));
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                const value = input.value.trim();
                finish(value || null);
            } else if (event.key === "Escape") {
                event.preventDefault();
                finish(null);
            }
        });
        input.focus?.();
    });
}

/** @param {Record<string, any>} row @param {Record<string, any>} [options] */
async function resolveCarNumOrPrompt(row, options = {}) {
    const explicit = String(options.carNum ?? "").trim();
    if (explicit) return { carNum: explicit, prompted: false, cancelled: false };
    const extracted = extractLocal115Code(row?.name || "");
    if (extracted) return { carNum: extracted, prompted: false, cancelled: false };
    const promptFn = typeof options.promptCarNum === "function" ? options.promptCarNum : promptCarNumForAction;
    if (!options.promptCarNum && !options.document?.body) {
        return { carNum: "", prompted: false, cancelled: true };
    }
    const entered = await promptFn({
        document: options.document,
        title: options.promptTitle || "手动输入番号",
        message: options.promptMessage || "未从文件名识别出番号，请输入用于本次查询的番号",
        defaultValue: "",
        scope: options.scope,
    });
    const trimmed = String(entered ?? "").trim();
    if (!trimmed) return { carNum: "", prompted: true, cancelled: true };
    return { carNum: trimmed, prompted: true, cancelled: false };
}

/**
 * Open subtitle upload workspace via command bus (zero cross-feature import).
 * Enforces non-empty folderId on lockedMatch.
 * @param {{
 *   row: Record<string, any>,
 *   carNum?: string,
 *   currentCid?: string,
 *   accountId?: string,
 *   offline?: any,
 *   executeCommand: (command: string, payload: Record<string, any>) => Promise<any>,
 *   promptCarNum?: (options: any) => Promise<string | null>,
 *   document?: Document,
 *   scope?: any,
 * }} options
 */
export async function openSubtitleWorkflowForRow({
    row,
    carNum = "",
    currentCid = "",
    accountId = "",
    offline,
    executeCommand,
    promptCarNum,
    document,
    scope,
}) {
    const codeRes = await resolveCarNumOrPrompt(row, {
        carNum,
        promptCarNum,
        document,
        scope,
        promptTitle: "传字幕 — 输入番号",
    });
    if (codeRes.cancelled || !codeRes.carNum) {
        return { ok: false, reason: "cancelled", message: "已取消" };
    }
    const folderId = normalizeFolderId(row?.parentFolderId || currentCid);
    if (!folderId) {
        return { ok: false, reason: "missing-folder-id", message: "未获取到当前父目录 ID，无法打开字幕直传" };
    }
    let resolvedAccountId = String(accountId || "").trim();
    if (!resolvedAccountId && typeof offline?.getAccountIdentity === "function") {
        try {
            const identity = await offline.getAccountIdentity("one115", { scope });
            resolvedAccountId = String(identity?.accountId || "").trim();
        } catch (error) {
            return {
                ok: false,
                reason: "account-check-failed",
                message: redactSensitiveXmlTags(error instanceof Error ? error.message : String(error ?? "读取账号失败")),
            };
        }
    }
    const result = await executeCommand("subtitle.open", {
        carNum: codeRes.carNum,
        lockedMatch: {
            folderId,
            name: String(row?.name || ""),
            accountId: resolvedAccountId,
        },
    });
    return { ok: true, carNum: codeRes.carNum, folderId, accountId: resolvedAccountId, result };
}

/**
 * Upload companion cover via shared scrape service (lazily resolves pickCode if missing).
 * @param {{
 *   row: Record<string, any>,
 *   carNum?: string,
 *   currentCid?: string,
 *   accountId?: string,
 *   scrape: {uploadCompanionCover: (match: Record<string, any>, options: Record<string, any>) => Promise<any>},
 *   resolveRowPickCode?: (row: Record<string, any>, options: Record<string, any>) => Promise<any>,
 *   offline?: any,
 *   conflictMode?: "skip" | "overwrite",
 *   promptCarNum?: (options: any) => Promise<string | null>,
 *   document?: Document,
 *   scope?: any,
 * }} options
 */
export async function uploadCompanionCoverForRow({
    row,
    carNum = "",
    currentCid = "",
    accountId = "",
    scrape,
    resolveRowPickCode,
    offline,
    conflictMode = "overwrite",
    promptCarNum,
    document,
    scope,
}) {
    const codeRes = await resolveCarNumOrPrompt(row, {
        carNum,
        promptCarNum,
        document,
        scope,
        promptTitle: "传伴生封面 — 输入番号",
    });
    if (codeRes.cancelled || !codeRes.carNum) {
        return { ok: false, reason: "cancelled", message: "已取消" };
    }
    const folderId = normalizeFolderId(row?.parentFolderId || currentCid);
    if (!folderId) {
        return { ok: false, reason: "missing-folder-id", message: "未获取到目标目录 ID，无法上传伴生封面" };
    }
    let pickCode = String(row?.pickCode || "").trim();
    if (!pickCode && typeof resolveRowPickCode === "function") {
        const picked = await resolveRowPickCode(row, { offline, scope });
        if (!picked?.ok || !picked?.pickCode) {
            return {
                ok: false,
                reason: picked?.reason || "pickcode-unavailable",
                message: String(picked?.message || "未定位到该文件播放码，无法上传伴生封面"),
            };
        }
        pickCode = String(picked.pickCode);
    }
    try {
        const uploaded = await scrape.uploadCompanionCover(
            {
                folderId,
                fileId: String(row?.fileId || ""),
                name: String(row?.name || ""),
                pickCode,
                accountId: String(accountId || "").trim(),
            },
            {
                carNum: codeRes.carNum,
                accountId: String(accountId || "").trim(),
                conflictMode,
                scope,
            },
        );
        if (uploaded?.status === "skipped") {
            const firstWarning = Array.isArray(uploaded.warnings) && uploaded.warnings.length ? String(uploaded.warnings[0]) : "";
            return {
                ok: false,
                reason: "skipped",
                carNum: codeRes.carNum,
                uploaded,
                message: firstWarning || "未获取到可用公共封面，已跳过伴生封面上传",
            };
        }
        return { ok: true, carNum: codeRes.carNum, uploaded };
    } catch (error) {
        return {
            ok: false,
            reason: "upload-failed",
            message: redactSensitiveXmlTags(error instanceof Error ? error.message : String(error ?? "伴生封面上传失败")),
        };
    }
}

/**
 * Play trailer via dmm.getPreviewForMovie directly, falling back to javtrailers external link on error/miss.
 * @param {{
 *   row: Record<string, any>,
 *   carNum?: string,
 *   dmm: {getPreviewForMovie: (movieRef: {carNum: string}, options?: Record<string, any>) => Promise<any>},
 *   promptCarNum?: (options: any) => Promise<string | null>,
 *   document?: Document,
 *   notify?: (message: string, fallbackUrl?: string) => void,
 *   scope?: any,
 * }} options
 */
export async function runTrailerActionForRow({
    row,
    carNum = "",
    dmm,
    promptCarNum,
    document,
    notify,
    scope,
}) {
    const codeRes = await resolveCarNumOrPrompt(row, {
        carNum,
        promptCarNum,
        document,
        scope,
        promptTitle: "预告片 — 输入番号",
    });
    if (codeRes.cancelled || !codeRes.carNum) {
        return { ok: false, mode: "cancelled", message: "已取消", fallbackUrl: "" };
    }
    const fallbackUrl = buildJavtrailersFallbackUrl(codeRes.carNum);
    try {
        const preview = await dmm.getPreviewForMovie({ carNum: codeRes.carNum }, { scope });
        const hasSources = Boolean(
            preview?.sources
            && typeof preview.sources === "object"
            && (Array.isArray(preview.sources) ? preview.sources.length > 0 : Object.keys(preview.sources).length > 0),
        );
        if (hasSources) {
            return { ok: true, mode: "direct", carNum: codeRes.carNum, preview, fallbackUrl };
        }
        const message = `DMM 暂无 ${codeRes.carNum} 的直连预告片，可点击外链前往 javtrailers 查看`;
        notify?.(message, fallbackUrl);
        return { ok: false, mode: "fallback", carNum: codeRes.carNum, message, fallbackUrl };
    } catch (error) {
        const detail = redactSensitiveXmlTags(error instanceof Error ? error.message : String(error ?? "预告片加载失败"));
        const message = `DMM 预告片不可用（${detail}），已提供 javtrailers 外链跳转`;
        notify?.(message, fallbackUrl);
        return { ok: false, mode: "fallback", carNum: codeRes.carNum, message, fallbackUrl };
    }
}

/**
 * Resolve screenshots via shared ScreenshotService and open in local-document image viewer.
 * @param {{
 *   row: Record<string, any>,
 *   carNum?: string,
 *   screenshotService: {resolve: (movieRef: {carNum: string}, options?: Record<string, any>) => Promise<any>},
 *   openImageViewer: (source: string, options?: Record<string, any>) => any,
 *   settings?: Record<string, any>,
 *   promptCarNum?: (options: any) => Promise<string | null>,
 *   document?: Document,
 *   notify?: (message: string) => void,
 *   scope?: any,
 * }} options
 */
export async function runScreenshotsActionForRow({
    row,
    carNum = "",
    screenshotService,
    openImageViewer,
    settings,
    promptCarNum,
    document,
    notify,
    scope,
}) {
    const codeRes = await resolveCarNumOrPrompt(row, {
        carNum,
        promptCarNum,
        document,
        scope,
        promptTitle: "预览图 — 输入番号",
    });
    if (codeRes.cancelled || !codeRes.carNum) {
        return { ok: false, message: "已取消", images: [] };
    }
    try {
        const images = await screenshotService.resolve(
            { carNum: codeRes.carNum },
            { settings, allowWhenDisabled: true, scope },
        );
        const list = Array.isArray(images) ? images : [];
        if (!list.length) {
            const message = `未找到 ${codeRes.carNum} 的预览图`;
            notify?.(message);
            return { ok: false, message, images: [] };
        }
        // Keep viewer inside current document to avoid cross-frame broken Blob URLs.
        const firstUrl = typeof list[0] === "string" ? list[0] : String(list[0]?.url ?? "");
        if (!firstUrl) {
            const message = `未找到 ${codeRes.carNum} 的有效预览图地址`;
            notify?.(message);
            return { ok: false, message, images: list };
        }
        const session = openImageViewer(firstUrl, { images: list, preferLocalDocument: true });
        if (!session) {
            const message = `未能打开 ${codeRes.carNum} 的预览图灯箱`;
            notify?.(message);
            return { ok: false, message, images: list };
        }
        return { ok: true, carNum: codeRes.carNum, images: list, session };
    } catch (error) {
        const message = `预览图加载失败：${redactSensitiveXmlTags(error instanceof Error ? error.message : String(error ?? ""))}`;
        notify?.(message);
        return { ok: false, message, images: [] };
    }
}
