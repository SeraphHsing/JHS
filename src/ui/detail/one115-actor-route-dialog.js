// @ts-check

import { openOwnedDialog } from "../../core/dialog-shell.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { offlineErrorLabel } from "../../core/offline-error-label.js";

export const ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID = "jhs-115-actor-route-dialog-style";

const DEFAULT_ORDER = Object.freeze(/** @type {const} */ (["actor", "manual", "custom"]));
const KNOWN_OFFLINE_CODES = new Set([
    "AUTH_REQUIRED",
    "TOKEN_EXPIRED",
    "TOKEN_MISSING",
    "TIMEOUT",
    "NETWORK_ERROR",
    "CIRCUIT_OPEN",
]);
const ACTOR_STRONG_SCORE = 88;
const TRUNCATED_BANNER_TEXT = "根目录未确认扫全，请手动选择";
const ROOT_INVALID_BANNER_TEXT = "演员根目录位于默认下载目录或其子目录，已拒绝匹配。请前往主站「设置 → 云盘 → 演员文件夹匹配」修改根路径，或在当前弹窗手动选择目标目录。";
const PATH_UNVERIFIED_BANNER_TEXT = "演员目录路径或祖先关系未能核验，已阻止未核验候选自动命中。请人工核对、重试或手动选择目标目录。";
const WEAK_MATCH_HINT_TEXT = "弱匹配，建议核对";
const CUSTOM_MISSING_HINT_TEXT = "目标目录尚未创建，未开启自动整理时将回退默认目录";

/** @param {number} total @returns {string} */
function formatFilteredOutBannerText(total) {
    return `已自动拦截 ${total} 条指向自身、子孙、作品目录、默认下载目录或未核验的候选。`;
}

export const ONE115_ACTOR_ROUTE_DIALOG_STYLES = `
.jhs-115-actor-route {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    overflow-x: hidden;
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    box-sizing: border-box;
}
.jhs-115-ar__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--jhs-space-3) var(--jhs-space-4);
    display: grid;
    align-content: start;
    gap: var(--jhs-space-3);
}
.jhs-115-ar__section {
    display: grid;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface-2);
    min-width: 0;
}
.jhs-115-ar__section-title {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
}
.jhs-115-ar__banner {
    margin: 0;
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-ar__banner.is-warning {
    border-color: var(--jhs-warning);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
}
.jhs-115-ar__banner.is-error {
    border-color: var(--jhs-danger);
    background: var(--jhs-danger-tint);
    color: var(--jhs-danger-text);
}
.jhs-115-ar__list {
    display: grid;
    gap: var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-ar__candidate {
    display: grid;
    gap: var(--jhs-space-1);
    width: 100%;
    min-height: var(--jhs-control-height);
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    text-align: left;
    cursor: pointer;
    box-sizing: border-box;
    min-width: 0;
    transition: background-color var(--jhs-motion-fast) var(--jhs-ease),
        border-color var(--jhs-motion-fast) var(--jhs-ease);
}
.jhs-115-ar__candidate:hover {
    border-color: var(--jhs-accent);
    background: var(--jhs-surface-hover);
}
.jhs-115-ar__candidate-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    min-width: 0;
}
.jhs-115-ar__candidate-name {
    font-size: var(--jhs-font-size-sm);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    overflow-wrap: anywhere;
    min-width: 0;
}
.jhs-115-ar__score {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: var(--jhs-space-half) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-pill);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    white-space: nowrap;
}
.jhs-115-ar__score.is-strong {
    border-color: var(--jhs-success-text);
    background: var(--jhs-success-tint);
    color: var(--jhs-success-text);
}
.jhs-115-ar__score.is-weak {
    border-color: var(--jhs-warning);
    background: var(--jhs-warning-tint);
    color: var(--jhs-warning-text);
}
.jhs-115-ar__candidate-meta {
    display: grid;
    gap: var(--jhs-space-half);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-ar__note {
    margin: 0;
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-ar__path {
    margin: 0;
    padding: var(--jhs-space-2) var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
    overflow-wrap: anywhere;
}
.jhs-115-ar__actions-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
}
.jhs-115-ar__footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--jhs-space-2);
    padding: var(--jhs-space-3) var(--jhs-space-4);
    border-top: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
}
@media (max-width: 767px), (pointer: coarse) {
    .jhs-dialog.jhs-115-actor-route-dialog {
        top: auto !important;
        bottom: 0 !important;
        left: 0 !important;
        right: 0 !important;
        width: 100% !important;
        max-width: 100% !important;
        max-height: 85dvh !important;
        border-radius: var(--jhs-radius-lg) var(--jhs-radius-lg) 0 0;
    }
    .jhs-115-ar__body,
    .jhs-115-ar__footer {
        padding-inline: var(--jhs-space-3);
    }
    .jhs-115-ar__candidate,
    .jhs-115-ar__manual-btn,
    .jhs-115-ar__custom-btn,
    .jhs-115-ar__footer .jhs-btn {
        min-height: var(--jhs-touch-target);
    }
    .jhs-115-ar__footer {
        flex-wrap: wrap;
    }
    .jhs-115-ar__footer .jhs-btn {
        flex: 1 1 0;
    }
}
`;

/** @typedef {"actor" | "manual" | "custom"} ActorRouteSectionKey */
/** @typedef {{ cid: string, name: string }} FolderTrailItem */
/**
 * @typedef {
 *   | { action: "actor", folderId: string, name: string, path: string, score: number, strong: boolean, actorName: string }
 *   | { action: "manual", folderId: string, name: string, path: string, trail: FolderTrailItem[] }
 *   | { action: "custom", path: string }
 *   | { action: "skip" }
 * } ActorRouteChoice
 */
/**
 * @typedef {{
 *   folderId?: string | number,
 *   name?: string,
 *   path?: string,
 *   score?: number,
 *   level?: string,
 *   strong?: boolean,
 *   actorName?: string,
 * }} ActorRouteCandidateInput
 */
/**
 * @typedef {{
 *   status?: string,
 *   truncated?: boolean,
 *   strong?: boolean,
 *   matchedActor?: string,
 *   candidates?: readonly ActorRouteCandidateInput[],
 *   errorCode?: string,
 *   error?: unknown,
 *   filteredOut?: { selfOrExcluded?: number, codeFolder?: number, downloadFolder?: number, unverified?: number, total?: number } | null,
 *   pathUnverified?: boolean,
 * }} ActorRouteMatchResultInput
 */
/**
 * @typedef {{
 *   document: Document,
 *   dialog: Pick<import("../../contracts/ports.js").DialogPort, "open" | "close">,
 *   ui?: {
 *     getDialogArea?: (size: string) => string[],
 *     setupEscClose?: (index: number, options?: { requestClose?: (() => unknown) | null }) => void,
 *     releaseEscClose?: (index: number) => void,
 *   },
 *   styles?: { register?: (id: string, css: string) => (() => void) | void },
 *   jquery?: (el: Element) => any,
 *   title?: string,
 *   order?: string | readonly string[],
 *   matchResult?: ActorRouteMatchResultInput | null,
 *   customDir?: string,
 *   customDirExists?: boolean,
 *   organizeEnabled?: boolean,
 *   initialCid?: string | number,
 *   pickFolder?: (context: { initialCid: string, title: string, scope: LifecycleScope, trigger: HTMLButtonElement }) => Promise<{ folderId?: string | number, name?: string, path?: string, trail?: readonly any[] } | null | undefined>,
 *   scope?: LifecycleScope,
 *   trigger?: HTMLElement | null,
 * }} Open115ActorRouteDialogOptions
 */

/** @param {unknown} raw @returns {ActorRouteSectionKey[]} */
function parseRouteOrder(raw) {
    const parts = Array.isArray(raw)
        ? raw.map((item) => String(item ?? "").trim())
        : typeof raw === "string"
            ? raw.split(",").map((item) => item.trim())
            : [];
    const allowed = new Set(DEFAULT_ORDER);
    if (
        parts.length === DEFAULT_ORDER.length
        && new Set(parts).size === DEFAULT_ORDER.length
        && parts.every((item) => allowed.has(/** @type {ActorRouteSectionKey} */ (item)))
    ) {
        return /** @type {ActorRouteSectionKey[]} */ (parts);
    }
    return [...DEFAULT_ORDER];
}

/** @param {unknown} error @param {string} fallback @returns {string} */
function formatSafeError(error, fallback) {
    const code = error && typeof error === "object" && "code" in error
        ? String(/** @type {Record<string, any>} */ (error).code || "")
        : typeof error === "string"
            ? error
            : "";
    if (code === "LOGIN_REQUIRED") return "云盘授权已失效，请重新登录";
    if (code === "RATE_LIMITED") return "请求过于频繁，请稍后重试";
    if (code === "ABORTED") return "操作已取消";
    if (KNOWN_OFFLINE_CODES.has(code)) return offlineErrorLabel(code);
    return fallback;
}

/** @param {unknown} value @returns {string} */
function toSafeString(value) {
    return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

/** @param {ActorRouteCandidateInput} candidate @returns {{ label: string, score: number, strong: boolean }} */
function resolveScoreMeta(candidate) {
    const rawScore = Number(candidate.score);
    const score = Number.isFinite(rawScore) ? Math.round(rawScore) : 0;
    const strong = typeof candidate.strong === "boolean"
        ? candidate.strong
        : candidate.level === "strong" || score >= ACTOR_STRONG_SCORE;
    if (score >= 100) return { label: `精确 ${score}`, score, strong: true };
    if (strong) return { label: score > 0 ? `强 ${score}` : "强匹配", score, strong: true };
    return { label: score > 0 ? `弱 ${score}` : "弱匹配", score, strong: false };
}

/** @param {unknown} rawTrail @returns {FolderTrailItem[]} */
function normalizeTrail(rawTrail) {
    if (!Array.isArray(rawTrail)) return [];
    /** @type {FolderTrailItem[]} */
    const result = [];
    for (const item of rawTrail) {
        if (!item || typeof item !== "object") continue;
        const record = /** @type {Record<string, any>} */ (item);
        const cid = toSafeString(record.cid ?? record.folderId);
        const name = toSafeString(record.name);
        if (!cid || !name) continue;
        result.push({ cid, name });
    }
    return result;
}

/**
 * Inject actor route dialog styles once per document.
 * @param {Document | null | undefined} doc
 * @param {{ register?: (id: string, css: string) => (() => void) | void } | null | undefined} [styles]
 */
function ensure115ActorRouteDialogStyles(doc, styles = null) {
    if (!doc || doc.getElementById(ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID)) return;
    if (typeof styles?.register === "function") {
        styles.register(ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID, ONE115_ACTOR_ROUTE_DIALOG_STYLES);
        return;
    }
    const target = doc.head ?? doc.documentElement;
    if (!target) return;
    const style = doc.createElement("style");
    style.id = ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID;
    style.textContent = ONE115_ACTOR_ROUTE_DIALOG_STYLES;
    target.appendChild(style);
}

/**
 * Open the 115 actor routing dialog.
 * @param {Open115ActorRouteDialogOptions} options
 * @returns {Promise<ActorRouteChoice | null>}
 */
export function open115ActorRouteDialog({
    document,
    dialog,
    ui,
    styles,
    jquery,
    title = "选择 115 演员目标目录",
    order = "actor,manual,custom",
    matchResult = null,
    customDir = "",
    customDirExists,
    organizeEnabled = false,
    initialCid = "0",
    pickFolder,
    scope: parentScope,
    trigger = null,
}) {
    ensure115ActorRouteDialogStyles(document, styles);
    const routeOrder = parseRouteOrder(order);
    const trimmedCustomDir = typeof customDir === "string" ? customDir.trim() : "";
    const normalizedInitialCid = toSafeString(initialCid) || "0";
    const dialogScope = new LifecycleScope("one115-actor-route-dialog");

    /** @type {number | undefined} */
    let dialogId;
    let closing = false;
    let picking = false;
    /** @type {(() => void) | null} */
    let releaseParentCleanup = null;

    const shell = document.createElement("div");
    shell.className = "jhs-115-actor-route jhs-ui";
    shell.hidden = true;

    const body = document.createElement("div");
    body.className = "jhs-115-ar__body jhs-scrollbar";

    const footer = document.createElement("div");
    footer.className = "jhs-115-ar__footer";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "jhs-btn jhs-btn--secondary jhs-115-ar__cancel";
    cancelBtn.textContent = "取消";
    const skipBtn = document.createElement("button");
    skipBtn.type = "button";
    skipBtn.className = "jhs-btn jhs-btn--primary jhs-115-ar__skip";
    skipBtn.textContent = "跳过匹配直接推送";
    footer.append(cancelBtn, skipBtn);

    shell.append(body, footer);

    /** @param {string} text @param {"neutral" | "warning" | "error"} [tone] */
    const createBanner = (text, tone = "neutral") => {
        const banner = document.createElement("p");
        banner.className = "jhs-115-ar__banner";
        if (tone === "warning") banner.classList.add("is-warning");
        if (tone === "error") banner.classList.add("is-error");
        banner.setAttribute("role", tone === "error" ? "alert" : "status");
        banner.textContent = text;
        return banner;
    };

    const restoreTriggerFocus = () => {
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };

    return new Promise((resolvePromise, rejectPromise) => {
        let settled = false;
        /** @param {ActorRouteChoice | null} value */
        const settle = (value) => {
            if (settled) return;
            settled = true;
            resolvePromise(value);
        };

        /** @param {ActorRouteChoice | null} choice */
        const closeDialog = (choice) => {
            if (closing) return;
            closing = true;
            releaseParentCleanup?.();
            releaseParentCleanup = null;
            if (dialogId !== undefined) {
                const id = dialogId;
                dialogId = undefined;
                ui?.releaseEscClose?.(id);
                try {
                    dialog.close(id);
                } catch {
                    /* Layer might already be detached during parent teardown. */
                }
            }
            dialogScope.dispose();
            settle(choice);
            restoreTriggerFocus();
        };

        const requestCancelClose = () => {
            if (dialogScope.disposed) return false;
            closeDialog(null);
            return false;
        };

        /** @returns {HTMLElement} */
        const buildActorSection = () => {
            const section = document.createElement("section");
            section.className = "jhs-115-ar__section";
            section.dataset.routeSection = "actor";

            const heading = document.createElement("h3");
            heading.className = "jhs-115-ar__section-title";
            heading.textContent = "演员目录候选";
            section.append(heading);

            const status = typeof matchResult?.status === "string" ? matchResult.status : "";
            const isRootInvalid = status === "root-invalid";
            const isTruncated = status === "truncated" || matchResult?.truncated === true;
            const isPathUnverified = !isRootInvalid && matchResult?.pathUnverified === true;
            const rawFilteredTotal = matchResult?.filteredOut?.total;
            const filteredTotal = typeof rawFilteredTotal === "number" && Number.isInteger(rawFilteredTotal) && rawFilteredTotal > 0
                ? rawFilteredTotal
                : 0;
            const candidates = Array.isArray(matchResult?.candidates) ? matchResult.candidates : [];
            const validCandidates = isRootInvalid
                ? []
                : candidates.filter(
                    (candidate) => candidate && typeof candidate === "object" && Boolean(toSafeString(candidate.folderId)),
                );
            const defaultActorName = toSafeString(matchResult?.matchedActor);

            if (isRootInvalid) {
                section.append(createBanner(ROOT_INVALID_BANNER_TEXT, "error"));
            } else if (isTruncated) {
                section.append(createBanner(TRUNCATED_BANNER_TEXT, "warning"));
            } else if (status === "root-missing") {
                section.append(createBanner("演员根目录不存在（不会自动创建文件夹），请手动选择目录或跳过匹配。", "warning"));
            } else if (status === "circuit-open") {
                section.append(createBanner("115 目录检索暂时熔断，请稍后重试或手动选择目录。", "warning"));
            } else if (status === "error") {
                const safeErrorCode = toSafeString(matchResult?.errorCode) || toSafeString(matchResult?.error);
                section.append(createBanner(formatSafeError(safeErrorCode, "演员目录检索失败，请手动选择目录或跳过匹配。"), "error"));
            } else if (!validCandidates.length && !isPathUnverified && status === "empty") {
                section.append(createBanner("未找到匹配的演员目录，可手动选择或跳过匹配。", "neutral"));
            } else if (!validCandidates.length && !isPathUnverified) {
                section.append(createBanner("暂无演员候选目录。", "neutral"));
            }

            if (isPathUnverified) {
                section.append(createBanner(PATH_UNVERIFIED_BANNER_TEXT, "warning"));
            }
            if (filteredTotal > 0) {
                section.append(createBanner(formatFilteredOutBannerText(filteredTotal), "warning"));
            }

            const isWeakSelection = matchResult?.strong === false
                || (matchResult?.strong == null && validCandidates.every((candidate) => !resolveScoreMeta(candidate).strong));
            if (validCandidates.length > 0 && isWeakSelection) {
                section.append(createBanner(WEAK_MATCH_HINT_TEXT, "warning"));
            }

            if (validCandidates.length > 0) {
                const list = document.createElement("div");
                list.className = "jhs-115-ar__list";
                for (const candidate of validCandidates) {
                    const folderId = toSafeString(candidate.folderId);
                    const name = toSafeString(candidate.name) || folderId;
                    const path = toSafeString(candidate.path);
                    const actorName = toSafeString(candidate.actorName) || defaultActorName;
                    const scoreMeta = resolveScoreMeta(candidate);

                    const btn = document.createElement("button");
                    btn.type = "button";
                    btn.className = "jhs-115-ar__candidate";

                    const head = document.createElement("span");
                    head.className = "jhs-115-ar__candidate-head";
                    const nameEl = document.createElement("span");
                    nameEl.className = "jhs-115-ar__candidate-name";
                    nameEl.textContent = name;
                    const scoreEl = document.createElement("span");
                    scoreEl.className = `jhs-115-ar__score ${scoreMeta.strong ? "is-strong" : "is-weak"}`;
                    scoreEl.textContent = scoreMeta.label;
                    head.append(nameEl, scoreEl);
                    btn.append(head);

                    if (path || actorName) {
                        const meta = document.createElement("span");
                        meta.className = "jhs-115-ar__candidate-meta";
                        if (path) {
                            const pathEl = document.createElement("span");
                            pathEl.textContent = path;
                            meta.append(pathEl);
                        }
                        if (actorName) {
                            const actorEl = document.createElement("span");
                            actorEl.textContent = `演员：${actorName}`;
                            meta.append(actorEl);
                        }
                        btn.append(meta);
                    }

                    dialogScope.listen(btn, "click", () => {
                        if (picking || closing) return;
                        closeDialog({
                            action: "actor",
                            folderId,
                            name,
                            path,
                            score: scoreMeta.score,
                            strong: scoreMeta.strong,
                            actorName,
                        });
                    });
                    list.append(btn);
                }
                if (list.childElementCount > 0) section.append(list);
            }

            return section;
        };

        /** @returns {HTMLElement} */
        const buildManualSection = () => {
            const section = document.createElement("section");
            section.className = "jhs-115-ar__section";
            section.dataset.routeSection = "manual";

            const heading = document.createElement("h3");
            heading.className = "jhs-115-ar__section-title";
            heading.textContent = "手动选择目录";
            section.append(heading);

            const errorEl = document.createElement("p");
            errorEl.className = "jhs-115-ar__banner is-error jhs-115-ar__manual-error";
            errorEl.setAttribute("role", "alert");
            errorEl.hidden = true;

            const actionsRow = document.createElement("div");
            actionsRow.className = "jhs-115-ar__actions-row";
            const manualBtn = document.createElement("button");
            manualBtn.type = "button";
            manualBtn.className = "jhs-btn jhs-btn--secondary jhs-115-ar__manual-btn";
            manualBtn.textContent = "手动选择 115 目录…";
            const canPick = typeof pickFolder === "function";
            manualBtn.disabled = !canPick;
            actionsRow.append(manualBtn);
            section.append(actionsRow);

            if (!canPick) {
                const note = document.createElement("p");
                note.className = "jhs-115-ar__note";
                note.textContent = "当前环境未接入 115 目录选择器，请使用其他方式。";
                section.append(note);
            } else {
                dialogScope.listen(manualBtn, "click", () => {
                    if (picking || closing || dialogScope.disposed) return;
                    picking = true;
                    manualBtn.disabled = true;
                    manualBtn.setAttribute("aria-busy", "true");
                    errorEl.hidden = true;
                    errorEl.textContent = "";
                    void (async () => {
                        try {
                            const selected = await pickFolder({
                                initialCid: normalizedInitialCid,
                                title: "手动选择 115 目录",
                                scope: dialogScope,
                                trigger: manualBtn,
                            });
                            if (dialogScope.disposed || closing) return;
                            const folderId = toSafeString(selected?.folderId);
                            if (folderId) {
                                const name = toSafeString(selected?.name) || folderId;
                                const path = toSafeString(selected?.path);
                                const trail = normalizeTrail(selected?.trail);
                                closeDialog({ action: "manual", folderId, name, path, trail });
                                return;
                            }
                        } catch (error) {
                            if (!dialogScope.disposed && !closing) {
                                errorEl.textContent = formatSafeError(error, "打开目录选择器失败，请稍后重试。");
                                errorEl.hidden = false;
                            }
                        } finally {
                            picking = false;
                            if (!dialogScope.disposed && !closing) {
                                manualBtn.disabled = false;
                                manualBtn.removeAttribute("aria-busy");
                            }
                        }
                    })();
                });
            }

            section.append(errorEl);
            return section;
        };

        /** @returns {HTMLElement} */
        const buildCustomSection = () => {
            const section = document.createElement("section");
            section.className = "jhs-115-ar__section";
            section.dataset.routeSection = "custom";

            const heading = document.createElement("h3");
            heading.className = "jhs-115-ar__section-title";
            heading.textContent = "自定义目录";
            section.append(heading);

            if (!trimmedCustomDir) {
                const note = document.createElement("p");
                note.className = "jhs-115-ar__note";
                note.textContent = "未配置自定义目录。";
                section.append(note);
                return section;
            }

            const pathEl = document.createElement("p");
            pathEl.className = "jhs-115-ar__path";
            pathEl.textContent = trimmedCustomDir;
            section.append(pathEl);

            if (customDirExists === false && !organizeEnabled) {
                section.append(createBanner(CUSTOM_MISSING_HINT_TEXT, "warning"));
            }

            const actionsRow = document.createElement("div");
            actionsRow.className = "jhs-115-ar__actions-row";
            const customBtn = document.createElement("button");
            customBtn.type = "button";
            customBtn.className = "jhs-btn jhs-btn--secondary jhs-115-ar__custom-btn";
            customBtn.textContent = "使用自定义目录";
            dialogScope.listen(customBtn, "click", () => {
                if (picking || closing) return;
                closeDialog({ action: "custom", path: trimmedCustomDir });
            });
            actionsRow.append(customBtn);
            section.append(actionsRow);

            return section;
        };

        const builders = {
            actor: buildActorSection,
            manual: buildManualSection,
            custom: buildCustomSection,
        };
        for (const sectionKey of routeOrder) {
            body.append(builders[sectionKey]());
        }

        dialogScope.listen(cancelBtn, "click", () => {
            closeDialog(null);
        });
        dialogScope.listen(skipBtn, "click", () => {
            if (picking || closing) return;
            closeDialog({ action: "skip" });
        });
        dialogScope.listen(shell, "keydown", (rawEvent) => {
            const event = /** @type {KeyboardEvent} */ (rawEvent);
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            requestCancelClose();
        });

        if (parentScope && !parentScope.disposed) {
            releaseParentCleanup = parentScope.addCleanup(() => {
                closeDialog(null);
            });
        }

        document.body.append(shell);
        try {
            dialogId = openOwnedDialog(dialog, dialogScope, {
                root: shell,
                type: 1,
                title,
                content: jquery ? jquery(shell) : shell,
                scrollbar: false,
                area: ui?.getDialogArea?.("md"),
                ui: { size: "md", body: "scroll" },
                cancel: requestCancelClose,
                success: (/** @type {any} */ element, /** @type {number} */ layerId) => {
                    dialogId = layerId;
                    shell.hidden = false;
                    const layerEl = element?.nodeType === 1 ? element : element?.[0] ?? null;
                    layerEl?.classList?.add("jhs-115-actor-route-dialog");
                    ui?.setupEscClose?.(layerId, { requestClose: requestCancelClose });
                },
                end: () => {
                    const id = dialogId;
                    dialogId = undefined;
                    if (id !== undefined) ui?.releaseEscClose?.(id);
                    releaseParentCleanup?.();
                    releaseParentCleanup = null;
                    if (!closing) {
                        closing = true;
                        settle(null);
                        queueMicrotask(restoreTriggerFocus);
                    }
                },
            });
        } catch (error) {
            releaseParentCleanup?.();
            releaseParentCleanup = null;
            dialogScope.dispose();
            restoreTriggerFocus();
            rejectPromise(error);
        }
    });
}
