// @ts-check

import { LifecycleScope } from "../../core/lifecycle-scope.js";
import { isAlreadyChineseTitle, templateUses115Variable } from "../../core/one-one-five-file-identity.js";

const PENDING_OR_ERROR_TITLE_ZH_PATTERN = /^(?:翻译中(?:…|\.{3})|翻译失败|翻译已取消|翻译服务|翻译结果被截断)/;

/** Read the original title of a list card before any in-place translation overwrites `.video-title`.
 * @param {Element | null | undefined} card
 * @param {unknown} [fallbackTitle]
 * @returns {string}
 */
export function readOriginalCardTitle(card, fallbackTitle = "") {
    const original = String(card?.getAttribute?.("data-jhs-original-title") ?? "").trim();
    if (original) return original;
    return String(fallbackTitle ?? "").trim();
}

/** @param {string} text */
function isUsableTitleZh(text) {
    return Boolean(text) && !PENDING_OR_ERROR_TITLE_ZH_PATTERN.test(text);
}

/** @param {Element} titleNode */
function readListCardTranslatedText(titleNode) {
    const attrTitle = String(titleNode.getAttribute?.("title") ?? "").trim();
    if (attrTitle) return attrTitle;
    const parts = [];
    for (const child of titleNode.childNodes ?? []) {
        if (child.nodeType === 1 && /** @type {Element} */ (child).tagName === "STRONG") continue;
        parts.push(String(child.textContent ?? ""));
    }
    return (parts.length ? parts.join("") : String(titleNode.textContent ?? "")).trim();
}

/** Read a rendered Chinese title from detail/FC2 `.translated-title` or translated list card `.video-title`.
 * @param {{document?: Document | null, trigger?: Element | null, listItem?: Element | null, fc2Root?: Element | null}} [context]
 * @returns {string}
 */
export function readRenderedPageTitleZh(context = {}) {
    const { document: doc = null, trigger = null, listItem = null, fc2Root = null } = context && typeof context === "object" ? context : {};
    const card = listItem || trigger?.closest?.(".item") || null;
    if (card && !fc2Root) {
        if (!card.hasAttribute?.("data-jhs-translation-key")) return "";
        const titleNode = card.querySelector?.(".video-title");
        if (!titleNode) return "";
        const candidate = readListCardTranslatedText(titleNode);
        if (!isUsableTitleZh(candidate)) return "";
        return candidate !== readOriginalCardTitle(card) ? candidate : "";
    }

    const root = fc2Root || trigger?.closest?.(".jhs-fc2-workspace") || doc;
    if (!root?.querySelectorAll) return "";
    for (const node of root.querySelectorAll('.translated-title:not(.is-error):not([aria-busy="true"])')) {
        if (node.classList?.contains?.("is-error") || node.getAttribute?.("aria-busy") === "true") continue;
        if (node.querySelector?.(".jhs-translation-error-message")) continue;
        const text = String(node.textContent ?? "").trim();
        if (isUsableTitleZh(text)) return text;
    }
    return "";
}

/** Resolve `${titlezh}` in three tiers: rendered DOM -> TranslationService cache -> timeout-guarded on-demand translate.
 * @param {{
 *   templates?: unknown,
 *   title?: unknown,
 *   carNum?: unknown,
 *   document?: Document | null,
 *   trigger?: Element | null,
 *   listItem?: Element | null,
 *   fc2Root?: Element | null,
 *   translation?: {peekCached?: Function, translate?: Function} | null,
 *   scope?: LifecycleScope | {disposed?: boolean, signal?: AbortSignal} | null,
 *   timeoutMs?: number,
 *   onError?: (error: unknown) => void,
 * }} [options]
 * @returns {Promise<{titleZh: string, usedTranslation: boolean}>}
 */
export async function resolveTitleZhThreeTier(options = {}) {
    const {
        templates,
        title,
        carNum = "",
        document: doc = null,
        trigger = null,
        listItem = null,
        fc2Root = null,
        translation = null,
        scope = null,
        timeoutMs = 5000,
        onError,
    } = options && typeof options === "object" ? options : {};

    if (!templateUses115Variable(templates, "titlezh")) return { titleZh: "", usedTranslation: false };
    const rawTitle = String(title ?? "").trim();
    if (!rawTitle) return { titleZh: "", usedTranslation: false };
    if (isAlreadyChineseTitle(rawTitle)) return { titleZh: rawTitle, usedTranslation: false };

    const pageTitleZh = readRenderedPageTitleZh({ document: doc, trigger, listItem, fc2Root });
    if (pageTitleZh) return { titleZh: pageTitleZh, usedTranslation: false };

    const cacheAlias = String(carNum ?? "").trim() || undefined;
    const peekCachedFn = translation?.peekCached;
    if (typeof peekCachedFn === "function" && !scope?.disposed && !scope?.signal?.aborted) {
        try {
            const cached = String(await peekCachedFn.call(translation, rawTitle, {
                sourceLanguage: "ja",
                targetLanguage: "zh-CN",
                cacheAlias,
                scope,
            }) ?? "").trim();
            if (cached && !scope?.disposed && !scope?.signal?.aborted) {
                return { titleZh: cached, usedTranslation: false };
            }
        } catch (error) {
            onError?.(error);
        }
    }

    const translateFn = translation?.translate;
    if (typeof translateFn === "function" && !scope?.disposed && !scope?.signal?.aborted) {
        const childScope = new LifecycleScope("115-titlezh");
        const onParentAbort = () => childScope.dispose();
        scope?.signal?.addEventListener?.("abort", onParentAbort, { once: true });
        /** @type {ReturnType<typeof setTimeout> | null} */
        let timerId = null;
        let raceSettled = false;
        try {
            const effectiveTimeout = Number.isFinite(Number(timeoutMs)) ? Math.max(0, Number(timeoutMs)) : 5000;
            const translatePromise = Promise.resolve().then(() => translateFn.call(translation, rawTitle, {
                sourceLanguage: "ja",
                targetLanguage: "zh-CN",
                cacheAlias,
                scope: childScope,
            })).catch((/** @type {unknown} */ error) => {
                if (!raceSettled) throw error;
                onError?.(error);
                return "";
            });
            const timeoutPromise = new Promise((_, reject) => {
                timerId = setTimeout(() => {
                    childScope.dispose();
                    reject(Object.assign(new Error("标题翻译超时"), { name: "TimeoutError", code: "TITLE_ZH_TIMEOUT" }));
                }, effectiveTimeout);
            });
            const translated = String(await Promise.race([translatePromise, timeoutPromise]) ?? "").trim();
            if (translated && !scope?.disposed && !scope?.signal?.aborted && !childScope.disposed) {
                return { titleZh: translated, usedTranslation: true };
            }
        } catch (error) {
            onError?.(error);
        } finally {
            raceSettled = true;
            if (timerId !== null) {
                clearTimeout(timerId);
                timerId = null;
            }
            scope?.signal?.removeEventListener?.("abort", onParentAbort);
            childScope.dispose();
        }
    }

    return { titleZh: "", usedTranslation: false };
}
