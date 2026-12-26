// @ts-check
import { normalizeCarNum } from "../../core/constants.js";
import { normalizeMagnetKey } from "../../core/magnet-model.js";
import { JAVDB_WORK_KEY } from "../../core/movie-identity.js";
import { offlineErrorLabel } from "../../core/offline-error-label.js";
import { OFFLINE_PROVIDER_INTEGRATIONS } from "../../core/offline-submission-state.js";
import { templateUses115Variable } from "../../core/one-one-five-file-identity.js";
import {
    build115TemplateFields,
    extractLocal115Code,
    is115Fc2Code,
    render115DirPath,
} from "../../core/one-one-five-organize-rules.js";
import { readOriginalCardTitle, readRenderedPageTitleZh, resolveTitleZhThreeTier } from "./one-one-five-title-zh.js";

import { PRODUCT_NAMES } from "../../core/product-names.js";
import { JhsError } from "../../core/jhs-error.js";

import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { readCardNames, readListItem } from "../../core/list-item-reader.js";
import { resolveMovieContext } from "../../core/movie-context.js";
import { extractInfoHash } from "../../services/magnet-source-registry.js";
import {
    ONE115_ACTOR_MAX_RESULTS_DEFAULT,
    ONE115_ACTOR_ORDER_DEFAULT,
    ONE115_OFFLINE_DIR_TEMPLATE_DEFAULT,
    ONE115_OFFLINE_FOLDER_TEMPLATE_DEFAULT,
    ONE115_OFFLINE_MIN_SIZE_DEFAULT,
    normalizeCloudSetting,
} from "../../services/resource-settings-service.js";
import { normalizeManualOfflineLine } from "../../core/one-one-five-manual-offline.js";
import {
    ONE115_ACTOR_ROUTE_DIALOG_STYLES,
    ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID,
    open115ActorRouteDialog,
} from "../../ui/detail/one115-actor-route-dialog.js";
import {
    ONE115_FOLDER_PICKER_STYLES,
    ONE115_FOLDER_PICKER_STYLE_ID,
    open115FolderPicker,
} from "../../ui/detail/one115-folder-picker.js";
import { getDetailResourceAdapter } from "../../ui/detail/detail-resource-adapter.js";
import { cleanWorkspaceMetadataTitle as cleanMetadataTitle } from "../../ui/detail/fc2-detail-workspace.js";
import { OfflineProviderRegistry } from "./offline-provider-registry.js";

/** @typedef {any} JQueryHandle */
/** @typedef {{provider: any, availability: any}} OfflineCandidate */
/** @typedef {{binding:string, accountId?:string, token?:string}} SubmissionAccount */
/** @typedef {{isActive?:()=>boolean, onMutationDispatch?:()=>void, onResolved?:(id:string)=>Promise<void>, account?:SubmissionAccount|null, folderId?:string, expectedAccountId?:string}} ProviderSubmitOptions */
/** @typedef {{carNum:string, meta:Record<string, any>, accountId:string, route:string, site:string}} ActorFolderRouteContext */
/** @typedef {(context: ActorFolderRouteContext) => Promise<string|{folderId?:string, id?:string, folderPath?:string, path?:string}|null>|string|{folderId?:string, id?:string, folderPath?:string, path?:string}|null} ActorFolderRouteResolver */

const ORGANIZE_BUTTON_HINT = "左键推送并整理 / 右键直接推送";
const DEFAULT_META_ENRICH_TIMEOUT_MS = 8000;
const MAX_BEFORE_DIR_PAGES = 2;
const MAX_BEFORE_SUBFOLDER_PAGES = 10;
const MAX_BEFORE_FOLDERS = 3;
const TRANSIENT_BEFORE_READ_ERROR_CODES = new Set(["RATE_LIMITED", "TIMEOUT", "NETWORK_ERROR"]);
const BEFORE_READ_MAX_RETRIES = 1;
const BEFORE_READ_RETRY_DELAY_MS = 250;
const TEMPLATE_META_FIELDS = new Set(["title", "actor", "actors", "maker", "series", "date", "year"]);
const FATAL_OFFLINE_ROUTING_CODES = new Set([
    "PAN115_ACCOUNT_MISMATCH",
    "SUBMISSION_ACCOUNT_CHANGED",
    "SUBMISSION_ACCOUNT_UNVERIFIED",
    "PAN115_AUTH_REQUIRED",
    "AUTH_REQUIRED",
    "LOGIN_REQUIRED",
    "TOKEN_EXPIRED",
    "TOKEN_MISSING",
    "RATE_LIMITED",
    "ABORTED",
    "SUBMIT_CANCELLED",
    "SERVICE_DISABLED",
]);
const UNVERIFIED_CODE_PLACEHOLDERS = /^(?:N\/?A|NONE|UNKNOWN|UNDEFINED|NULL|未知|暂无|无|[-?]+)$/i;

/** @param {unknown} error @returns {boolean} */
function isTransientBeforeReadError(error) {
    if (!error || typeof error !== "object") return false;
    const record = /** @type {{code?: unknown, name?: unknown}} */ (error);
    if (record.name === "AbortError") return false;
    const code = String(record.code ?? "").trim().toUpperCase();
    return TRANSIENT_BEFORE_READ_ERROR_CODES.has(code);
}

/** @param {unknown} error @returns {boolean} */
function isFatalOfflineRoutingError(error) {
    if (error === "TOKEN_EXPIRED") return true;
    if (!error || typeof error !== "object") return false;
    const record = /** @type {{code?: unknown, name?: unknown}} */ (error);
    const code = String(record.code ?? "").trim();
    return FATAL_OFFLINE_ROUTING_CODES.has(code) || record.name === "AbortError";
}

/** @param {string} resource */
function canonicalSubmissionResource(resource) {
    const value = resource.trim(), hash = /^magnet:/i.test(value) ? extractInfoHash(value) : null;
    return hash ? `magnet:?xt=urn:btih:${hash.toLowerCase()}` : value;
}

/** @param {string} resource */
function ed2kHash(resource) {
    return resource.match(/^ed2k:\/\/\|file\|[^|]+\|\d+\|([a-f\d]{32})\|/i)?.[1].toUpperCase() ?? null;
}

/** Extract a canonical 115-compatible code, excluding JavDB work keys and placeholder labels.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeOrganizeCode(value) {
    const raw = String(value ?? "").trim();
    if (!raw || UNVERIFIED_CODE_PLACEHOLDERS.test(raw)) return "";
    const normalizedCar = normalizeCarNum(raw) || raw.normalize("NFKC").toUpperCase();
    if (JAVDB_WORK_KEY.test(normalizedCar)) return "";
    const extracted = extractLocal115Code(raw);
    if (!extracted || JAVDB_WORK_KEY.test(extracted.toUpperCase())) return "";
    return extracted;
}

/** @param {unknown} value @returns {string} */
function normalizeMetaDate(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return "";
    const match = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
    return raw;
}

/** @param {unknown} source @returns {string[]} */
function extractActorNames(source) {
    if (!source) return [];
    /** @type {string[]} */
    const out = [];
    const pushToken = (/** @type {unknown} */ raw) => {
        const text = String(raw ?? "").trim();
        if (!text) return;
        for (const piece of text.split(/[,、;/|]+/)) {
            const trimmed = piece.trim();
            if (!trimmed) continue;
            // Host adapters join multiple CJK actress names with single spaces; keep ASCII multi-word names intact.
            if (/[^\x00-\x7f]\s+[^\x00-\x7f]/.test(trimmed)) {
                for (const sub of trimmed.split(/\s+/)) {
                    const clean = sub.trim();
                    if (clean && !out.includes(clean)) out.push(clean);
                }
            } else if (!out.includes(trimmed)) {
                out.push(trimmed);
            }
        }
    };
    if (Array.isArray(source)) {
        const hasGenderTagged = source.some((item) => item && typeof item === "object" && item.gender === 0);
        for (const item of source) {
            if (typeof item === "string") {
                pushToken(item);
                continue;
            }
            if (item && typeof item === "object") {
                const record = /** @type {Record<string, any>} */ (item);
                if (hasGenderTagged && record.gender !== 0) continue;
                if (!hasGenderTagged && record.gender === 1) continue;
                pushToken(record.name);
            }
        }
        return out;
    }
    if (typeof source === "string") pushToken(source);
    return out;
}

/** @param {unknown} source @returns {string[]} */
function normalizeMetaTags(source) {
    if (Array.isArray(source)) {
        return [...new Set(source.map((item) => String(item ?? "").trim()).filter(Boolean))];
    }
    if (typeof source === "string" && source.trim()) {
        return [...new Set(source.split(/[,、;/|]+/).map((item) => item.trim()).filter(Boolean))];
    }
    return [];
}

/** @param {unknown} value @returns {number | null} */
function normalizeMetaDuration(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
    if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
    if (typeof value === "string") {
        const matched = value.trim().match(/^(\d+)(?:\s*(?:分钟|分鐘|min(?:utes?)?))?$/iu);
        if (!matched) return null;
        const minutes = Number(matched[1]);
        return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
    }
    return null;
}

/** @param {unknown} value @returns {number | null} */
function normalizeMetaScore(value) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
    if (typeof value === "number") return Number.isFinite(value) && value > 0 && value <= 10 ? value : null;
    if (typeof value === "string") {
        const text = value.trim();
        if (!text || /^(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/.test(text)) return null;
        const matched = text.match(/^(\d+(?:\.\d+)?)\s*(?:分)?(?:\s*\/\s*\d+(?:\.\d+)?)?$/u);
        if (!matched) return null;
        const score = Number(matched[1]);
        return Number.isFinite(score) && score > 0 && score <= 10 ? score : null;
    }
    return null;
}

/** @param {unknown} source @param {string} [coverUrl] @returns {string[]} */
function normalizeMetaStills(source, coverUrl = "") {
    if (!Array.isArray(source)) return [];
    /** @type {string[]} */
    const out = [];
    const seen = new Set();
    for (const item of source) {
        const raw = typeof item === "string"
            ? item
            : (item && typeof item === "object"
                ? (/** @type {Record<string, unknown>} */ (item).url
                    ?? /** @type {Record<string, unknown>} */ (item).large_url
                    ?? /** @type {Record<string, unknown>} */ (item).src)
                : "");
        const url = String(raw ?? "").trim();
        if (!url || url === coverUrl || seen.has(url)) continue;
        seen.add(url);
        out.push(url);
    }
    return out;
}

/** @param {unknown[]} sources @param {string} [coverUrl] @returns {string[]} */
function firstNonEmptyStills(sources, coverUrl = "") {
    for (const source of sources) {
        const list = normalizeMetaStills(source, coverUrl);
        if (list.length) return list;
    }
    return [];
}

/** @param {string[]} templates @returns {Set<string>} */
function extractTemplateVariables(templates) {
    /** @type {Set<string>} */
    const vars = new Set();
    for (const template of templates) {
        if (!template) continue;
        for (const match of String(template).matchAll(/\$\{(\w+)\}/g)) {
            vars.add(match[1]);
        }
    }
    return vars;
}

/** @param {Record<string, any>} snapshot */
function hasAnyPageMetadata(snapshot) {
    return Boolean(
        snapshot.title
        || snapshot.originalTitle
        || snapshot.actor
        || snapshot.date
        || snapshot.maker
        || snapshot.series
        || snapshot.tags?.length
        || snapshot.coverUrl
        || snapshot.duration
        || snapshot.score
        || snapshot.stills?.length
    );
}

/** @param {Record<string, any>} snapshot @param {string} field */
function isTemplateFieldMissing(snapshot, field) {
    if (field === "actor" || field === "actors") return !snapshot.actor && (!Array.isArray(snapshot.actors) || snapshot.actors.length === 0);
    if (field === "year") return !snapshot.year && !String(snapshot.date || "").match(/\d{4}/);
    return !snapshot[field];
}

/** @param {unknown} item @returns {string} */
function readDirectoryEntryId(item) {
    if (!item || typeof item !== "object") return "";
    const record = /** @type {Record<string, unknown>} */ (item);
    if (record.isFolder) return String(record.folderId ?? record.id ?? record.cid ?? "").trim();
    return String(record.fileId ?? record.id ?? record.fid ?? "").trim();
}

/** Parse and validate a 115 folder path into clean segments without leading/trailing slashes.
 * @param {unknown} pathValue
 * @returns {string[]}
 */
function parseFolderPathSegments(pathValue) {
    const trimmed = String(pathValue ?? "").trim().replace(/^\/+|\/+$/g, "");
    if (!trimmed || /[\\:*?"<>|\x00-\x1f]/.test(trimmed)) {
        throw new JhsError("UNSUPPORTED", "115 目录路径无效", { source: "one115" });
    }
    const segments = trimmed.split("/").map((segment) => segment.trim());
    if (segments.some((segment) => !segment || segment === "." || segment === ".." || /[\\:*?"<>|\x00-\x1f]/.test(segment))) {
        throw new JhsError("UNSUPPORTED", "115 目录路径包含空段或非法段", { source: "one115" });
    }
    return segments;
}

/** Unwrap a DOM Element or jQuery handle, returning null for empty wrappers or non-element nodes.
 * @param {unknown} value
 * @returns {Element | null}
 */
function toElementNode(value) {
    const raw = /** @type {any} */ (value);
    const candidate = raw && typeof raw === "object" && "nodeType" in raw ? raw : raw?.[0];
    return candidate && candidate.nodeType === 1 ? /** @type {Element} */ (candidate) : null;
}

/** Normalize a valid folder path without throwing on invalid input (used on non-fatal routing fallback).
 * @param {unknown} pathValue
 * @returns {string}
 */
function tryNormalizeFolderPath(pathValue) {
    try {
        return parseFolderPathSegments(pathValue).join("/");
    } catch {
        // Invalid path cannot be deferred safely; drop pendingTargetDirPath on fallback.
        return "";
    }
}

/** @template T @param {Promise<T>} promise @param {number} timeoutMs @param {(fn: () => void, ms: number) => any} setTimeoutFn @param {(id: any) => void} clearTimeoutFn @returns {Promise<T>} */
function withTimeout(promise, timeoutMs, setTimeoutFn, clearTimeoutFn) {
    /** @type {any} */
    let timerId = null;
    return Promise.race([
        promise,
        new Promise((_resolve, reject) => {
            timerId = setTimeoutFn(() => reject(Object.assign(new Error("元数据补齐超时"), { code: "TIMEOUT" })), timeoutMs);
        }),
    ]).finally(() => {
        if (timerId !== null) clearTimeoutFn(timerId);
    });
}

/** Owns offline providers, detail controls, and submission state inside the External Bridge Feature. */
export class UnifiedOfflineController {
    /** @param {{document?:Document, window?:any, route?:string, site?:string, hostAdapter:any, offline:any, organize?:any, actorFolders?:any, folderPins?:any, movie?:any, translation?:any, resolveActorFolderRoute?:ActorFolderRouteResolver|null, submissionReceipts?:any, submissionSession?:()=>number|null, dialog:any, state:any, settings:any, styles:any, events:any, pan123Credential:any, ui:any, notifications:any, diagnostics:any, scope:any}} options */
    constructor(options) {
        this.document = options.document ?? globalThis.document;
        this.window = options.window ?? this.document?.defaultView ?? globalThis.window;
        this.route = options.route ?? "unknown";
        this.site = options.site ?? options.hostAdapter?.site ?? "unknown";
        this.hostAdapter = options.hostAdapter;
        this.offline = options.offline;
        this.organize = options.organize ?? null;
        this.actorFolders = options.actorFolders ?? null;
        this.folderPins = options.folderPins ?? null;
        this.movie = options.movie ?? null;
        this.translation = options.translation ?? null;
        this.resolveActorFolderRoute = typeof options.resolveActorFolderRoute === "function" ? options.resolveActorFolderRoute : null;
        this.submissionReceipts = options.submissionReceipts;
        this.submissionSession = options.submissionSession;
        this.dialog = options.dialog;
        this.state = options.state;
        this.settings = options.settings;
        this.styles = options.styles;
        this.events = options.events;
        this.pan123Credential = options.pan123Credential;
        this.ui = options.ui;
        this.notifications = options.notifications;
        this.diagnostics = options.diagnostics;
        this.scope = options.scope;
        this.registry = new OfflineProviderRegistry();
        this.BUTTON_COOLDOWN_MS = 1800;
        this.SUBMISSION_RECEIPT_MS = 24 * 60 * 60 * 1000;
        this.started = false;
        this.disposed = false;
        this.managedByFeature = true;
        this._legacyPluginsReady = false;
        this._ownedNativeButtons = new Set();
        this._pendingButtonTimers = new Set();
        this._cleanupReleases = new Set();
        this._inFlightResources = new Set();
        this._submittedResources = new Set();
        this._loginLinks = new Map();
        this._actorRouteStylesRegistered = false;
    }

    getName() { return "UnifiedOfflinePlugin"; }
    get lifecycleScope() { return this.scope; }
    set lifecycleScope(value) { this.scope = value; }

    /** Register a cleanup with the Feature scope and retain an early-dispose handle. */
    /** @param {() => void} cleanup */
    ownCleanup(cleanup) {
        const release = this.scope.addCleanup(() => {
            this._cleanupReleases.delete(release);
            cleanup();
        });
        this._cleanupReleases.add(release);
        return release;
    }

    /** Preserve the narrow service reads used by existing history UI and diagnostics. */
    /** @param {string} name */
    getRuntimeService(name) {
        const services = /** @type {Record<string, any>} */ ({ settings: this.settings, state: this.state, offline: this.offline, pan123Credential: this.pan123Credential, dialog: this.dialog, events: this.events, scope: () => this.scope });
        if (!Object.prototype.hasOwnProperty.call(services, name)) throw new Error(`UnifiedOfflinePlugin 未声明运行时依赖 ${name}`);
        return services[name];
    }

    getJQuery() { return this.ui?.jquery; }

    /** @param {string} source @param {unknown} error */
    recordError(source, error) {
        this.diagnostics?.recordError?.({ source, featureId: "external-bridge", message: error instanceof Error ? error.message : String(error) });
    }

    /** Start providers and listeners after the Feature scope has been created. */
    start() {
        this.scope.assertActive();
        if (this.started) return true;
        if (!["javdb", "javbus"].includes(this.site)) return false;
        this.started = true;
        this.disposed = false;
        this.scope.addCleanup(() => this.dispose());
        try {
            const removeStyle = this.styles?.register?.("jhs-external-bridge-offline-feature", this.initCss());
            if (typeof removeStyle === "function") this.ownCleanup(removeStyle);
            this.registerProviders();
            this.bindSubmit();
            this.syncOfflineButtonTitles();
            if (typeof this.settings?.addEventListener === "function") {
                this.ownCleanup(this.scope.listen(this.settings, "settings.changed", (/** @type {any} */ event) => {
                    const names = event.detail?.names;
                    if (names?.some((/** @type {string} */ name) => ["enable123Offline", "enable115Offline"].includes(name)) && this._legacyPluginsReady) this.injectNativeButtons();
                    if (names?.some((/** @type {string} */ name) => ["enable115OfflineOrganize", "enable123Offline", "enable115Offline"].includes(name))) this.syncOfflineButtonTitles();
                    if (names?.includes("enable115LoginRedirect") && !parseBooleanSetting(this.getSetting("enable115LoginRedirect", false), false)) this.clear115LoginLinks();
                }));
            }
            this.ownCleanup(() => this.getJQuery()?.(this.document).off("click.jhsUnifiedOffline contextmenu.jhsUnifiedOffline mouseenter.jhsUnifiedOffline focusin.jhsUnifiedOffline", ".jhs-offline-btn"));
            if (this.route === "detail") {
                this.ownCleanup(this.events?.on?.("magnet-items-updated", () => {
                    if (this._legacyPluginsReady) this.injectNativeButtons();
                }) ?? (() => {}));
                this.ownCleanup(this.events?.on?.("jhs-features-ready", () => {
                    this._legacyPluginsReady = true;
                    this.injectNativeButtons();
                }) ?? (() => {}));
            }
            return true;
        } catch (error) {
            this.dispose();
            throw error;
        }
    }

    initCss() { return ".jhs-offline-btn.loading{cursor:wait;opacity:.65}.jhs-offline-native{margin-left:6px;padding:3px 8px}"; }

    registerProviders() {
        const credential = this.pan123Credential;
        this.registry.register({
            id: "123", name: PRODUCT_NAMES.pan123, capabilities: ["magnet"], retryPolicy: { automaticAttempts: 0 },
            isEnabled: () => parseBooleanSetting(this.getSetting("enable123Offline", true), false),
            getAvailability: async () => await credential.getStoredToken()
                ? { available: true, authState: "ready", reason: "授权已同步" }
                : { available: false, authState: "token-missing", reason: "尚未同步 123 授权" },
            submit: async (/** @type {string} */ resource, /** @type {any} */ _info, /** @type {ProviderSubmitOptions} */ options = {}) => {
                const token = options.account?.token ?? await credential.getStoredToken();
                if (this.scope.disposed || options.isActive?.() === false) throw Object.assign(new Error("界面已关闭，未提交任务"), { code: "SUBMIT_CANCELLED" });
                if (!parseBooleanSetting(this.getSetting("enable123Offline", true), false)) throw Object.assign(new Error("123 离线服务已关闭，未提交任务"), { code: "SERVICE_DISABLED" });
                if (!token) throw Object.assign(new Error("尚未同步 123 授权"), { code: "TOKEN_MISSING" });
                return this.offline.submitWithIntegration("pan123", resource, { token, scope: this.scope, onResolved: options.onResolved, onMutationDispatch: () => {
                    if (!parseBooleanSetting(this.getSetting("enable123Offline", true), false)) throw new JhsError("ABORTED", "123 离线服务已关闭，未提交任务");
                    options.onMutationDispatch?.();
                } });
            },
            openUrl: () => this.offline.getIntegrationHomeUrl("pan123"),
        });
        this.registry.register({
            id: "115", name: PRODUCT_NAMES.one115, capabilities: ["magnet", "ed2k"], retryPolicy: { automaticAttempts: 0 },
            isEnabled: () => parseBooleanSetting(this.getSetting("enable115Offline", false), false),
            getAvailability: async () => ({ available: true, authState: "unknown", reason: "提交时确认登录状态" }),
            submit: (/** @type {string} */ resource, /** @type {any} */ _info, /** @type {ProviderSubmitOptions} */ options = {}) => {
                if (this.scope.disposed || options.isActive?.() === false) throw Object.assign(new Error("界面已关闭，未提交任务"), { code: "SUBMIT_CANCELLED" });
                if (!parseBooleanSetting(this.getSetting("enable115Offline", false), false)) throw Object.assign(new Error("115 离线服务已关闭，未提交任务"), { code: "SERVICE_DISABLED" });
                const resolvedFolderId = options.folderId !== undefined
                    ? String(options.folderId || "").trim()
                    : normalizeCloudSetting("oneOneFiveOfflineFolderId", this.getSetting("oneOneFiveOfflineFolderId", ""));
                const effectiveFolderId = resolvedFolderId && resolvedFolderId !== "0" ? resolvedFolderId : "";
                const expectedAccountId = options.account?.accountId || options.expectedAccountId || undefined;
                return this.offline.submitWithIntegration("one115", resource, { scope: this.scope, expectedAccountId, ...(effectiveFolderId && { folderId: effectiveFolderId }), onMutationDispatch: () => {
                    if (!parseBooleanSetting(this.getSetting("enable115Offline", false), false)) throw new JhsError("ABORTED", "115 离线服务已关闭，未提交任务");
                    options.onMutationDispatch?.();
                } });
            },
            openUrl: () => this.offline.getIntegrationHomeUrl("one115"),
        });
        this.window.offlineProviderRegistry = this.registry;
    }

    /** @param {string} key @param {unknown} fallback */
    getSetting(key, fallback) {
        const value = this.settings?.snapshot?.()[key];
        return value === undefined ? fallback : value;
    }

    /** Resolve only the built-in 115 login origin. */
    get115LoginUrl() {
        try {
            const url = new URL(this.offline.getIntegrationHomeUrl("one115"));
            return url.protocol === "https:" && !url.username && !url.password ? url.origin : null;
        } catch { return null; }
    }

    /** Remove login guidance owned by this feature. */
    clear115LoginLinks() {
        for (const link of this._loginLinks.values()) link.remove();
        this._loginLinks.clear();
    }

    /** Show a safe login link beside the failed submission control. @param {Element | null | undefined} button @param {string} url @param {string} [name] */
    show115LoginLink(button, url, name = /** @type {string} */ (PRODUCT_NAMES.one115)) {
        if (!button?.isConnected || this.scope.disposed) return;
        const link = this.document.createElement("a");
        link.className = "jhs-btn jhs-btn--ghost jhs-115-login-link";
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = `登录 ${name}`;
        link.title = url;
        button.insertAdjacentElement("afterend", link);
        this._loginLinks.set(button, link);
    }

    /** Check whether both 115 offline and 115 organize are enabled for title hint display. */
    shouldShowOrganizeButtonHint() {
        return parseBooleanSetting(this.getSetting("enable115Offline", false), false)
            && parseBooleanSetting(this.getSetting("enable115OfflineOrganize", false), false);
    }

    /** Sync accessibility title hint on .jhs-offline-btn elements across all entry surfaces. @param {Element|Document} [root] */
    syncOfflineButtonTitles(root = this.document) {
        const $ = this.getJQuery();
        if (!$ || !root) return;
        const organizeEnabled = this.shouldShowOrganizeButtonHint();
        const buttons = $(root).find(".jhs-offline-btn");
        if (organizeEnabled) {
            buttons.attr("title", ORGANIZE_BUTTON_HINT);
        } else {
            buttons.each((/** @type {number} */ _idx, /** @type {Element} */ element) => {
                const btn = $(element);
                if (btn.attr("title") === ORGANIZE_BUTTON_HINT) btn.removeAttr("title");
            });
        }
    }

    /** @param {any} event @param {boolean} bypassOrganize */
    async handleOfflineButtonAction(event, bypassOrganize) {
        const $ = this.getJQuery();
        if (!$) return;
        const button = $(event.currentTarget);
        const resource = button.attr("data-resource") || button.attr("data-magnet") || button.closest(".magnet-result,.item,td").find('a[href^="magnet:"],a[href^="ed2k:"]').first().attr("href");
        if (!resource) {
            this.notifications.error("未找到可提交资源");
            return;
        }
        await this.submitResource(event, resource, button, null, null, { bypassOrganize });
    }

    bindSubmit() {
        const $ = this.getJQuery();
        if (!$) return;
        $(this.document)
            .off("click.jhsUnifiedOffline contextmenu.jhsUnifiedOffline mouseenter.jhsUnifiedOffline focusin.jhsUnifiedOffline", ".jhs-offline-btn")
            .on("click.jhsUnifiedOffline", ".jhs-offline-btn", async (/** @type {any} */ event) => {
                event.preventDefault();
                event.stopPropagation();
                await this.handleOfflineButtonAction(event, false);
            })
            .on("contextmenu.jhsUnifiedOffline", ".jhs-offline-btn", async (/** @type {any} */ event) => {
                event.preventDefault();
                event.stopPropagation();
                await this.handleOfflineButtonAction(event, true);
            })
            .on("mouseenter.jhsUnifiedOffline focusin.jhsUnifiedOffline", ".jhs-offline-btn", (/** @type {any} */ event) => {
                const target = $(event.currentTarget);
                if (this.shouldShowOrganizeButtonHint()) target.attr("title", ORGANIZE_BUTTON_HINT);
                else if (target.attr("title") === ORGANIZE_BUTTON_HINT) target.removeAttr("title");
            });
    }

    injectNativeButtons() {
        const $ = this.getJQuery(), adapter = getDetailResourceAdapter(this.hostAdapter, { jquery: $, isDetailPage: this.route === "detail" });
        if (!$ || !adapter || this.scope.disposed) return;
        if (!parseBooleanSetting(this.getSetting("enable123Offline", true), true) && !parseBooleanSetting(this.getSetting("enable115Offline", false), false)) {
            for (const button of this._ownedNativeButtons) button.remove();
            this._ownedNativeButtons.clear();
            return;
        }
        const organizeEnabled = this.shouldShowOrganizeButtonHint();
        adapter.rows().forEach((/** @type {Element} */ row) => {
            const resource = adapter.getResource(row), target = adapter.getActionTarget(row);
            if (!resource || !target?.length || $(row).closest(".magnet-container,.jhs-review-panel,.movie-detail-container").length) return;
            const owner = `native-${adapter.site}`;
            let button = $(row).find(`.jhs-offline-btn[data-jhs-offline-owner="${owner}"]`).first();
            $(row).find(`.jhs-offline-btn[data-jhs-offline-owner="${owner}"]`).not(button).remove();
            if (!button.length) {
                button = $('<button type="button" class="jhs-btn jhs-btn--secondary jhs-offline-btn jhs-offline-native">离线</button>').attr("data-jhs-offline-owner", owner);
                this._ownedNativeButtons.add(button[0]);
            }
            button.attr("data-resource", resource);
            if (organizeEnabled) button.attr("title", ORGANIZE_BUTTON_HINT);
            else if (button.attr("title") === ORGANIZE_BUTTON_HINT) button.removeAttr("title");
            target.append(button);
        });
    }

    /** @param {unknown} event @param {any[]} candidates @returns {Promise<any|null>} */
    async chooseCandidate(event, candidates) {
        if (candidates.length === 1) return candidates[0];
        if (this.scope.disposed) return null;
        const mode = this.getSetting("offlineProviderMode", "ask"), preferred = candidates.find((candidate) => candidate.provider.id === mode);
        if (preferred) return preferred;
        const $ = this.getJQuery();
        return new Promise((resolve, reject) => {
            const content = $('<div class="jhs-form-dialog jhs-ui"><p>选择离线服务</p><div class="jhs-toolbar"></div></div>'), toolbar = content.find(".jhs-toolbar");
            let settled = false;
            let closed = false;
            /** @type {number|null} */ let index = null;
            let releaseScope = () => {};
            const close = () => { if (!closed && index != null) { closed = true; this.dialog.close(index); } };
            /** @param {any|null} value @param {boolean} [shouldClose] */
            const finish = (value, shouldClose = false) => {
                if (settled) return;
                settled = true;
                if (shouldClose) close();
                const release = releaseScope;
                releaseScope = () => {};
                release();
                resolve(value);
            };
            releaseScope = this.ownCleanup(() => { close(); finish(null); });
            candidates.forEach((candidate) => toolbar.append($('<button type="button" class="jhs-btn jhs-btn--secondary"></button>').text(`${candidate.provider.name} · ${candidate.availability.authState === "ready" ? "已就绪" : "状态未知"}`).on("click", () => finish(candidate, true))));
            content.hide().appendTo(this.document.body);
            try {
                index = this.dialog.open({ type: 1, title: "选择离线服务", content, ui: { size: "sm", body: "scroll" },
                    success: (/** @type {unknown} */ _root, /** @type {number} */ id) => this.ui.setupEscClose?.(id),
                    cancel: () => { closed = true; finish(null); },
                    end: () => { content.remove(); closed = true; finish(null); } });
            } catch (error) {
                content.remove();
                reject(error);
                finish(null);
            }
        });
    }

    /** @param {JQueryHandle} button @param {any} [explicitContext] */
    getVideoInfo(button, explicitContext = null) {
        const $ = this.getJQuery();
        const trigger = toElementNode(button);
        const item = this.hostAdapter?.locateListItems?.().find((/** @type {Element} */ card) => trigger && card.contains(trigger));
        const attrCarNum = trigger?.getAttribute?.("data-car-num")?.trim();
        const attrTitle = trigger?.getAttribute?.("data-title")?.trim();
        const result = resolveMovieContext({
            explicitContext, trigger,
            listResolver: () => item ? readListItem(item, $) : null,
            nativeResolver: () => this.route === "detail" ? this.hostAdapter?.readMovieInfo?.() ?? this.hostAdapter?.readMovieRef?.() : null,
            legacyResolver: () => this.hostAdapter?.readMovieInfo?.() ?? this.hostAdapter?.readMovieRef?.() ?? (attrCarNum ? { carNum: attrCarNum, ...(attrTitle && { title: attrTitle }) } : null),
            logger: (message, context) => this.diagnostics?.recordError?.({ source: "offline-movie-context", featureId: "external-bridge", message, context }),
        });
        return result.context;
    }

    /** Safely normalize all 115 offline organize settings from the active snapshot. */
    readOrganizeSettings() {
        const safeRead = (/** @type {string} */ key, /** @type {unknown} */ fallback) => {
            try {
                return normalizeCloudSetting(key, this.getSetting(key, fallback));
            } catch (error) {
                this.recordError("offline-organize-settings", error);
                return fallback;
            }
        };
        return {
            organizeEnabled: parseBooleanSetting(this.getSetting("enable115OfflineOrganize", false), false),
            autoOrganize: parseBooleanSetting(this.getSetting("enable115OfflineAutoOrganize", false), false),
            flatten: parseBooleanSetting(this.getSetting("enable115OfflineFlatten", false), false),
            minSizeMb: /** @type {number} */ (safeRead("oneOneFiveOfflineMinSizeMb", ONE115_OFFLINE_MIN_SIZE_DEFAULT)),
            dirTemplate: /** @type {string} */ (safeRead("oneOneFiveOfflineDirTemplate", ONE115_OFFLINE_DIR_TEMPLATE_DEFAULT)),
            folderTemplate: /** @type {string} */ (safeRead("oneOneFiveOfflineFolderTemplate", ONE115_OFFLINE_FOLDER_TEMPLATE_DEFAULT)),
            renameTemplate: /** @type {string} */ (safeRead("oneOneFiveRenameTemplate", "")),
        };
    }

    /** Safely normalize all 115 actor folder routing settings from the active snapshot. */
    readActorRouteSettings() {
        const safeRead = (/** @type {string} */ key, /** @type {unknown} */ fallback) => {
            try {
                return normalizeCloudSetting(key, this.getSetting(key, fallback));
            } catch (error) {
                this.recordError("offline-actor-settings", error);
                return fallback;
            }
        };
        return {
            enabled: parseBooleanSetting(this.getSetting("enable115ActorFolderMatch", false), false),
            rootPath: /** @type {string} */ (safeRead("oneOneFiveActorFolderRoot", "")),
            customDir: /** @type {string} */ (safeRead("oneOneFiveActorCustomDir", "")),
            autoSelect: parseBooleanSetting(this.getSetting("enable115ActorAutoSelect", false), false),
            mergeFolder: parseBooleanSetting(this.getSetting("enable115ActorMergeFolder", false), false),
            maxResults: /** @type {number} */ (safeRead("oneOneFiveActorMaxResults", ONE115_ACTOR_MAX_RESULTS_DEFAULT)),
            parseInfo: parseBooleanSetting(this.getSetting("enable115ActorParseInfo", true), true),
            aliasesText: /** @type {string} */ (safeRead("oneOneFiveActorAliases", "")),
            order: /** @type {string} */ (safeRead("oneOneFiveActorOrder", ONE115_ACTOR_ORDER_DEFAULT)),
        };
    }

    ensureActorRouteStyles() {
        if (this._actorRouteStylesRegistered || typeof this.styles?.register !== "function") return;
        this._actorRouteStylesRegistered = true;
        const removeRouteStyle = this.styles.register(ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID, ONE115_ACTOR_ROUTE_DIALOG_STYLES);
        const removePickerStyle = this.styles.register(ONE115_FOLDER_PICKER_STYLE_ID, ONE115_FOLDER_PICKER_STYLES);
        this.ownCleanup(() => {
            this._actorRouteStylesRegistered = false;
            removeRouteStyle?.();
            removePickerStyle?.();
        });
    }

    /** Resolve actor route using actorFolders service + optional autoSelect or UI-09 route dialog.
     * @param {{info: Record<string, any>, metaSnapshot: Record<string, any>, accountId: string, actorSettings: ReturnType<UnifiedOfflineController["readActorRouteSettings"]>, organizeEnabled: boolean, trigger: any, active: () => boolean}} params
     * @returns {Promise<{ cancelled: boolean, route: { folderId?: string, folderPath?: string } | null }>}
     */
    async resolveActorRouteSelection({ info, metaSnapshot, accountId, actorSettings, organizeEnabled, trigger, active }) {
        const actors = extractActorNames(metaSnapshot?.actors ?? metaSnapshot?.actor ?? info?.actors ?? info?.actress);
        const detailText = actorSettings.parseInfo
            ? [metaSnapshot?.title, metaSnapshot?.originalTitle, info?.title, trigger?.getAttribute?.("data-title")]
                .map((value) => String(value ?? "").trim())
                .filter(Boolean)
                .join("\n")
            : "";
        const orderParts = String(actorSettings.order || ONE115_ACTOR_ORDER_DEFAULT)
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean);
        let customDirExists = false;
        let customDirFolderId = "";
        const probeCustomDir = async () => {
            if (!actorSettings.customDir) return;
            try {
                const probed = await this.resolveExistingFolderPath(actorSettings.customDir, accountId, active);
                if (!active()) return;
                if (probed.exists) {
                    customDirExists = true;
                    customDirFolderId = probed.targetFolderId;
                }
            } catch (error) {
                if (!active()) return;
                if (isFatalOfflineRoutingError(error)) throw error;
                this.recordError("offline-actor-custom-probe", error);
            }
        };

        if (!actors.length && !detailText) {
            if (actorSettings.autoSelect && actorSettings.customDir && orderParts.includes("custom")) {
                await probeCustomDir();
                if (!active()) return { cancelled: true, route: null };
                if (customDirExists) {
                    return {
                        cancelled: false,
                        route: customDirFolderId
                            ? { folderId: customDirFolderId, folderPath: actorSettings.customDir }
                            : { folderPath: actorSettings.customDir },
                    };
                }
            }
            return { cancelled: false, route: null };
        }

        /** @type {any} */
        let matchResult = null;
        try {
            matchResult = await this.actorFolders.matchActors(actors, {
                rootPath: actorSettings.rootPath,
                aliasesText: actorSettings.aliasesText,
                maxResults: actorSettings.maxResults,
                parseDetailText: actorSettings.parseInfo,
                ...(detailText ? { detailText } : {}),
                useWikiAliases: true,
                ...(accountId ? { accountId } : {}),
                scope: this.scope,
            });
        } catch (error) {
            if (!active()) return { cancelled: true, route: null };
            if (isFatalOfflineRoutingError(error)) throw error;
            this.recordError("offline-actor-match", error);
            matchResult = {
                status: "error",
                candidates: [],
                matchedActor: "",
                strong: false,
                error,
            };
        }
        if (!active()) return { cancelled: true, route: null };

        await probeCustomDir();
        if (!active()) return { cancelled: true, route: null };

        if (actorSettings.autoSelect) {
            const strongCandidate = matchResult?.status === "matched" && matchResult.strong === true
                ? matchResult.candidates?.[0] ?? null
                : null;
            for (const key of orderParts) {
                if (key === "actor" && strongCandidate?.folderId) {
                    return {
                        cancelled: false,
                        route: {
                            folderId: String(strongCandidate.folderId),
                            folderPath: String(strongCandidate.path || ""),
                        },
                    };
                }
                if (key === "custom" && actorSettings.customDir && customDirExists) {
                    return {
                        cancelled: false,
                        route: customDirFolderId
                            ? { folderId: customDirFolderId, folderPath: actorSettings.customDir }
                            : { folderPath: actorSettings.customDir },
                    };
                }
            }
        }

        this.ensureActorRouteStyles();
        const choice = await open115ActorRouteDialog({
            document: this.document,
            dialog: this.dialog,
            ui: this.ui,
            jquery: this.getJQuery(),
            order: actorSettings.order,
            matchResult,
            customDir: actorSettings.customDir,
            customDirExists,
            organizeEnabled,
            initialCid: "0",
            pickFolder: async (pickerCtx) => {
                let liveAccountId = accountId;
                if (typeof this.offline?.checkAccount === "function") {
                    const checked = await this.offline.checkAccount("one115", { scope: pickerCtx.scope, force: true });
                    const verifiedId = String(checked?.accountId || "").trim();
                    if (!checked?.authenticated || !verifiedId) {
                        throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录");
                    }
                    liveAccountId = verifiedId;
                } else if (!liveAccountId && typeof this.offline?.getAccountIdentity === "function") {
                    const identity = await this.offline.getAccountIdentity("one115", { scope: pickerCtx.scope });
                    liveAccountId = String(identity?.accountId || "").trim();
                }
                return open115FolderPicker({
                    document: this.document,
                    dialog: this.dialog,
                    ui: this.ui,
                    jquery: this.getJQuery(),
                    offline: this.offline,
                    folderPins: this.folderPins,
                    accountId: liveAccountId,
                    title: pickerCtx.title || "选择 115 目标目录",
                    initialCid: pickerCtx.initialCid || "0",
                    allowPin: true,
                    scope: pickerCtx.scope,
                    trigger: pickerCtx.trigger,
                });
            },
            scope: this.scope,
            trigger,
        });
        if (!active() || !choice) return { cancelled: true, route: null };
        if (choice.action === "actor" || choice.action === "manual") {
            return { cancelled: false, route: { folderId: choice.folderId, folderPath: choice.path || "" } };
        }
        if (choice.action === "custom") {
            const folderPath = choice.path || actorSettings.customDir;
            const canReuseFolderId = Boolean(customDirFolderId && (!choice.path || choice.path === actorSettings.customDir));
            return {
                cancelled: false,
                route: canReuseFolderId
                    ? { folderId: customDirFolderId, folderPath }
                    : { folderPath },
            };
        }
        return { cancelled: false, route: null };
    }

    /** Collect normalized page/card/DOM metadata snapshot without triggering network requests.
     * @param {Record<string, any>} info @param {JQueryHandle} button
     */
    collectOrganizeMetadata(info, button) {
        const trigger = toElementNode(button);
        const carNum = String(info?.carNum ?? trigger?.getAttribute?.("data-car-num") ?? "").trim();
        const code = normalizeOrganizeCode(carNum);
        const isFc2 = is115Fc2Code(carNum);

        // Merge detail host metadata only when its carNum matches (prevents list cards stealing detail state).
        /** @type {Record<string, any> | null} */
        let hostDetail = null;
        if (
            info?.maker == null
            || info?.series == null
            || info?.tags == null
            || info?.coverUrl == null
            || info?.originalTitle == null
            || info?.duration == null
            || info?.score == null
            || info?.stills == null
        ) {
            const candidate = this.hostAdapter?.readMovieInfo?.();
            const targetIdentity = normalizeCarNum(carNum) || carNum.toUpperCase();
            const candidateIdentity = normalizeCarNum(candidate?.carNum) || String(candidate?.carNum ?? "").trim().toUpperCase();
            if (candidate && (!candidate.carNum || (code ? normalizeOrganizeCode(candidate.carNum) === code : Boolean(targetIdentity && candidateIdentity === targetIdentity)))) {
                hostDetail = candidate;
            }
        }
        const listItem = info?.listItem || this.hostAdapter?.locateListItems?.().find((/** @type {Element} */ card) => trigger && card.contains(trigger)) || null;
        const fc2Root = info?.fc2Root || trigger?.closest?.(".jhs-fc2-workspace, .jhs-fc2-detail, .jhs-fc2-dialog, [data-jhs-fc2-root]") || null;

        const rawTitle = cleanMetadataTitle(info?.title)
            || cleanMetadataTitle(info?.initialMovie?.title)
            || cleanMetadataTitle(trigger?.getAttribute?.("data-title"))
            || cleanMetadataTitle(fc2Root?.querySelector?.(".jhs-fc2-title .current-title, .jhs-fc2-title strong")?.textContent)
            || cleanMetadataTitle(hostDetail?.title);
        const title = listItem ? cleanMetadataTitle(readOriginalCardTitle(listItem, rawTitle)) : rawTitle;
        const originalTitle = cleanMetadataTitle(info?.originalTitle ?? info?.origin_title)
            || cleanMetadataTitle(info?.initialMovie?.originalTitle ?? info?.initialMovie?.origin_title)
            || cleanMetadataTitle(hostDetail?.originalTitle ?? hostDetail?.origin_title);
        const explicitTitleZh = cleanMetadataTitle(info?.titleZh ?? info?.titlezh);
        const titleZh = explicitTitleZh || readRenderedPageTitleZh({
            document: this.document,
            trigger,
            listItem,
            fc2Root,
        });

        const rawActorSource = typeof info?.actress === "string"
            ? (info.actress.trim() ? info.actress : (Array.isArray(info.actors) ? info.actors : ""))
            : (info?.actress ?? info?.actor ?? info?.names ?? info?.actors);
        let actors = extractActorNames(rawActorSource);
        if (!actors.length && info?.initialMovie) {
            const initialActorSource = typeof info.initialMovie.actress === "string"
                ? (info.initialMovie.actress.trim() ? info.initialMovie.actress : (Array.isArray(info.initialMovie.actors) ? info.initialMovie.actors : ""))
                : (info.initialMovie.actress ?? info.initialMovie.actor ?? info.initialMovie.names ?? info.initialMovie.actors);
            actors = extractActorNames(initialActorSource);
        }
        if (!actors.length && hostDetail) {
            const hostActorSource = typeof hostDetail.actress === "string"
                ? (hostDetail.actress.trim() ? hostDetail.actress : (Array.isArray(hostDetail.actors) ? hostDetail.actors : ""))
                : (hostDetail.actress ?? hostDetail.actor ?? hostDetail.names ?? hostDetail.actors);
            actors = extractActorNames(hostActorSource);
        }
        if (!actors.length && listItem) {
            actors = extractActorNames(readCardNames(listItem));
        }
        if (!actors.length && fc2Root) {
            actors = extractActorNames(fc2Root?.querySelector?.('[data-jhs-role="actress-data"]')?.textContent || "");
        }

        const rawDate = info?.publishTime || info?.releaseDate || info?.date
            || info?.initialMovie?.publishTime || info?.initialMovie?.releaseDate || info?.initialMovie?.date
            || hostDetail?.publishTime || hostDetail?.releaseDate || hostDetail?.date
            || fc2Root?.querySelector?.('[data-jhs-role="publish-time"]')?.textContent || "";
        const date = normalizeMetaDate(rawDate);
        const yearMatch = String(info?.year ?? info?.initialMovie?.year ?? hostDetail?.year ?? date).match(/\d{4}/);
        const year = yearMatch ? yearMatch[0] : "";
        const rawFc2Seller = String(fc2Root?.querySelector?.('[data-jhs-role="seller"]')?.textContent ?? "")
            .replace(/^\s*(?:卖家|賣家|片商)\s*[:：]\s*/u, "")
            .trim();
        const maker = String(info?.maker || "").trim()
            || String(info?.initialMovie?.maker || "").trim()
            || rawFc2Seller
            || String(hostDetail?.maker || "").trim();
        const series = String(info?.series || "").trim()
            || String(info?.initialMovie?.series || "").trim()
            || String(hostDetail?.series || "").trim();
        const tags = normalizeMetaTags(info?.tags ?? info?.initialMovie?.tags ?? hostDetail?.tags);
        const rawFc2Cover = String(
            fc2Root?.querySelector?.('[data-jhs-role="main-preview"] img')?.getAttribute?.("data-src")
            || fc2Root?.querySelector?.('[data-jhs-role="main-preview"] img')?.getAttribute?.("src")
            || "",
        ).trim();
        const coverUrl = String(info?.coverUrl || info?.cover || "").trim()
            || String(info?.initialMovie?.coverUrl || info?.initialMovie?.cover || "").trim()
            || rawFc2Cover
            || String(hostDetail?.coverUrl || hostDetail?.cover || "").trim();
        const duration = normalizeMetaDuration(info?.duration)
            ?? normalizeMetaDuration(info?.initialMovie?.duration)
            ?? normalizeMetaDuration(hostDetail?.duration);
        const score = normalizeMetaScore(info?.score)
            ?? normalizeMetaScore(info?.initialMovie?.score)
            ?? normalizeMetaScore(hostDetail?.score);
        const stills = firstNonEmptyStills([
            info?.stills ?? info?.imageUrls,
            info?.initialMovie?.stills ?? info?.initialMovie?.imageUrls,
            hostDetail?.stills ?? hostDetail?.imageUrls,
        ], coverUrl);

        /** @type {Record<string, any>} */
        const snapshot = {
            code,
            carNum,
            title,
            originalTitle,
            titleZh,
            actor: actors[0] || "",
            actors,
            date,
            year,
            maker,
            series,
            tags,
            coverUrl,
            duration,
            score,
            stills,
            metaSource: isFc2 ? "fc2" : "none",
        };
        if (!isFc2 && hasAnyPageMetadata(snapshot)) snapshot.metaSource = "page";
        return snapshot;
    }

    /** Enrich missing template metadata fields on demand via SERVICE.movie and resolve `${titlezh}` without blocking submission.
     * @param {Record<string, any>} snapshot
     * @param {Record<string, any>} info
     * @param {{dirTemplate:string, folderTemplate:string, renameTemplate:string}} organizeSettings
     * @param {() => boolean} active
     * @param {{trigger?: Element | null, listItem?: Element | null, fc2Root?: Element | null}} [triggerContext]
     */
    async enrichMetadataOnDemand(snapshot, info, organizeSettings, active, triggerContext = {}) {
        const carNum = snapshot.carNum;
        if (!carNum) return snapshot;

        const effectiveRenameTemplate = organizeSettings.renameTemplate || "${code}${suffix}";
        const templates = [
            organizeSettings.dirTemplate,
            organizeSettings.folderTemplate,
            effectiveRenameTemplate,
        ];
        const usesTitleZh = templateUses115Variable(templates, "titlezh");

        if (snapshot.code && this.movie && (typeof this.movie.resolve === "function" || typeof this.movie.detail === "function")) {
            const referencedVars = extractTemplateVariables(templates);
            const missingFields = [...referencedVars].filter((name) => TEMPLATE_META_FIELDS.has(name) && isTemplateFieldMissing(snapshot, name));
            if (usesTitleZh && !snapshot.titleZh && isTemplateFieldMissing(snapshot, "title") && !missingFields.includes("title")) {
                missingFields.push("title");
            }
            if (missingFields.length) {
                const pageHadMeta = hasAnyPageMetadata(snapshot);
                try {
                    const setTimeoutFn = this.window.setTimeout.bind(this.window);
                    const clearTimeoutFn = this.window.clearTimeout.bind(this.window);
                    /** @type {Record<string, any> | null} */
                    let resolvedRef = info?.movieId ? { carNum, movieId: info.movieId, providerId: info.providerId || "javdb" } : null;
                    /** @type {Record<string, any> | null} */
                    let detail = null;

                    const enrichTask = (async () => {
                        if (!resolvedRef && typeof this.movie.resolve === "function") {
                            resolvedRef = await this.movie.resolve({ carNum }, { scope: this.scope });
                        }
                        if (!active()) return;
                        if (typeof this.movie.detail === "function") {
                            if (resolvedRef?.movieId || resolvedRef?.providerId || typeof this.movie.resolve !== "function") {
                                detail = await this.movie.detail(resolvedRef || { carNum }, { scope: this.scope });
                            }
                        }
                    })();

                    await withTimeout(enrichTask, DEFAULT_META_ENRICH_TIMEOUT_MS, setTimeoutFn, clearTimeoutFn);
                    if (!active()) return snapshot;

                    const merged = detail || resolvedRef;
                    if (merged && typeof merged === "object") {
                        let enrichedAny = false;
                        const fillString = (/** @type {string} */ key, /** @type {unknown} */ candidate) => {
                            if (snapshot[key]) return;
                            const value = (key === "title" || key === "originalTitle") ? cleanMetadataTitle(candidate) : String(candidate ?? "").trim();
                            if (value) {
                                snapshot[key] = value;
                                enrichedAny = true;
                            }
                        };
                        fillString("title", merged.title);
                        fillString("originalTitle", merged.originalTitle ?? merged.origin_title);
                        if (!snapshot.actor && !snapshot.actors.length) {
                            const enrichedActors = extractActorNames(merged.actress ?? merged.actor ?? merged.actors);
                            if (enrichedActors.length) {
                                snapshot.actors = enrichedActors;
                                snapshot.actor = enrichedActors[0];
                                enrichedAny = true;
                            }
                        }
                        if (!snapshot.date) {
                            const enrichedDate = normalizeMetaDate(merged.releaseDate ?? merged.publishTime ?? merged.date);
                            if (enrichedDate) {
                                snapshot.date = enrichedDate;
                                enrichedAny = true;
                            }
                        }
                        if (!snapshot.year) {
                            const yearMatch = String(merged.year ?? snapshot.date).match(/\d{4}/);
                            if (yearMatch) {
                                snapshot.year = yearMatch[0];
                                enrichedAny = true;
                            }
                        }
                        fillString("maker", merged.maker);
                        fillString("series", merged.series);
                        if (!snapshot.tags.length) {
                            const enrichedTags = normalizeMetaTags(merged.tags);
                            if (enrichedTags.length) {
                                snapshot.tags = enrichedTags;
                                enrichedAny = true;
                            }
                        }
                        fillString("coverUrl", merged.coverUrl ?? merged.cover);
                        if (snapshot.duration == null) {
                            const enrichedDuration = normalizeMetaDuration(merged.duration);
                            if (enrichedDuration != null) {
                                snapshot.duration = enrichedDuration;
                                enrichedAny = true;
                            }
                        }
                        if (snapshot.score == null) {
                            const enrichedScore = normalizeMetaScore(merged.score);
                            if (enrichedScore != null) {
                                snapshot.score = enrichedScore;
                                enrichedAny = true;
                            }
                        }
                        if (!Array.isArray(snapshot.stills) || !snapshot.stills.length) {
                            const enrichedStills = normalizeMetaStills(merged.stills ?? merged.imageUrls, snapshot.coverUrl);
                            if (enrichedStills.length) {
                                snapshot.stills = enrichedStills;
                                enrichedAny = true;
                            }
                        }

                        if (enrichedAny) {
                            const providerName = String(merged.providerId || resolvedRef?.providerId || "javdb").trim().toLowerCase() || "javdb";
                            snapshot.metaSource = pageHadMeta ? `page+${providerName}` : providerName;
                        }
                    }
                } catch (error) {
                    this.recordError("offline-meta-enrich", error);
                }
            }
        }

        if (active() && usesTitleZh && !snapshot.titleZh && snapshot.title) {
            const { titleZh } = await resolveTitleZhThreeTier({
                templates,
                title: snapshot.title,
                carNum,
                document: this.document,
                trigger: triggerContext.trigger ?? null,
                listItem: triggerContext.listItem ?? null,
                fc2Root: triggerContext.fc2Root ?? null,
                translation: this.translation,
                scope: this.scope,
                timeoutMs: 5000,
                onError: (error) => this.recordError("offline-titlezh-enrich", error),
            });
            if (active() && titleZh && !snapshot.titleZh) {
                snapshot.titleZh = titleZh;
            }
        }
        return snapshot;
    }

    /** @param {SubmissionAccount | null} account @returns {Promise<string>} */
    async resolve115AccountId(account) {
        if (account?.accountId) return String(account.accountId).trim();
        if (typeof this.offline?.getAccountIdentity !== "function") return "";
        try {
            const identity = await this.offline.getAccountIdentity("one115", { scope: this.scope });
            return String(identity?.accountId ?? "").trim();
        } catch (error) {
            if (isFatalOfflineRoutingError(error)) throw error;
            this.recordError("offline-organize-account", error);
            return "";
        }
    }

    /** Strictly read-only deep-to-shallow probe of a 115 directory path without ever creating folders.
     * @param {string} dirPath
     * @param {string} accountId
     * @param {() => boolean} active
     * @returns {Promise<
     *   | { exists: true, targetFolderId: string, targetFolderPath: string, pendingTargetDirPath: "" }
     *   | { exists: false, ancestorFolderId: string, ancestorFolderPath: string, pendingTargetDirPath: string }
     * >}
     */
    async resolveExistingFolderPath(dirPath, accountId, active) {
        if (typeof this.offline?.ensureFolderPath !== "function") {
            throw new TypeError("115 服务不支持目录解析");
        }
        const segments = parseFolderPathSegments(dirPath);
        const normalizedPath = segments.join("/");
        for (let prefixIndex = segments.length - 1; prefixIndex >= 0; prefixIndex -= 1) {
            if (typeof active === "function" && !active()) {
                throw new JhsError("ABORTED", "界面已关闭，停止目录探路");
            }
            const prefixPath = segments.slice(0, prefixIndex + 1).join("/");
            const ensured = await this.offline.ensureFolderPath("one115", prefixPath, {
                create: false,
                ...(accountId && { expectedAccountId: accountId }),
                scope: this.scope,
            });
            const folderId = String(ensured?.folderId ?? "").trim();
            if (!ensured?.exists || !/^\d+$/.test(folderId) || folderId === "0") continue;
            const resolvedPath = String(ensured?.path ?? "").trim() || `/${prefixPath}`;
            if (prefixIndex === segments.length - 1) {
                return {
                    exists: true,
                    targetFolderId: folderId,
                    targetFolderPath: resolvedPath,
                    pendingTargetDirPath: "",
                };
            }
            return {
                exists: false,
                ancestorFolderId: folderId,
                ancestorFolderPath: resolvedPath,
                pendingTargetDirPath: normalizedPath,
            };
        }
        return {
            exists: false,
            ancestorFolderId: "",
            ancestorFolderPath: "",
            pendingTargetDirPath: normalizedPath,
        };
    }

    /** Probe a candidate 115 path read-only and defer missing segments via pendingTargetDirPath.
     * @param {string} dirPath
     * @param {"actor-folder" | "dir-template"} tier
     * @param {string} accountId
     * @param {boolean} organizeEnabled
     * @param {string} errorSource
     * @param {() => boolean} active
     * @returns {Promise<{aborted: boolean, resolved: {targetFolderId: string, targetFolderPath: string, submitFolderId: string, pendingTargetDirPath: string, tier: string} | null, pendingTargetDirPath: string, missingWithoutOrganize?: boolean}>}
     */
    async probe115TargetPath(dirPath, tier, accountId, organizeEnabled, errorSource, active) {
        try {
            const probed = await this.resolveExistingFolderPath(dirPath, accountId, active);
            if (!active()) return { aborted: true, resolved: null, pendingTargetDirPath: "" };
            if (probed.exists) {
                return {
                    aborted: false,
                    resolved: {
                        targetFolderId: probed.targetFolderId,
                        targetFolderPath: probed.targetFolderPath,
                        submitFolderId: probed.targetFolderId,
                        pendingTargetDirPath: "",
                        tier,
                    },
                    pendingTargetDirPath: "",
                };
            }
            if (!organizeEnabled && tier === "actor-folder") {
                return {
                    aborted: false,
                    resolved: null,
                    pendingTargetDirPath: "",
                    missingWithoutOrganize: true,
                };
            }
            const pendingTargetDirPath = organizeEnabled ? probed.pendingTargetDirPath : "";
            if (probed.ancestorFolderId) {
                return {
                    aborted: false,
                    resolved: {
                        targetFolderId: probed.ancestorFolderId,
                        targetFolderPath: probed.ancestorFolderPath,
                        submitFolderId: probed.ancestorFolderId,
                        pendingTargetDirPath,
                        tier,
                    },
                    pendingTargetDirPath,
                };
            }
            return { aborted: false, resolved: null, pendingTargetDirPath };
        } catch (error) {
            if (!active()) return { aborted: true, resolved: null, pendingTargetDirPath: "" };
            if (isFatalOfflineRoutingError(error)) throw error;
            this.recordError(errorSource, error);
            return {
                aborted: false,
                resolved: null,
                pendingTargetDirPath: organizeEnabled ? tryNormalizeFolderPath(dirPath) : "",
            };
        }
    }

    /** Resolve 115 target folder using the 4-tier priority:
     * 1. ActorFolders explicit seam (!bypassOrganize)
     * 2. Offline directory template (!bypassOrganize && enable115OfflineOrganize)
     * 3. Fixed oneOneFiveOfflineFolderId
     * 4. Default 115 root ("0")
     * @param {{info: Record<string, any>, metaSnapshot: Record<string, any>, accountId: string, organizeSettings: ReturnType<UnifiedOfflineController["readOrganizeSettings"]>, actorSettings?: ReturnType<UnifiedOfflineController["readActorRouteSettings"]>, bypassOrganize: boolean, skipTemplate?: boolean, skipActorHook?: boolean, trigger?: any, options: Record<string, any>, active: () => boolean}} params
     */
    async resolve115TargetFolder({ info, metaSnapshot, accountId, organizeSettings, actorSettings, bypassOrganize, skipTemplate = false, skipActorHook = false, trigger = null, options, active }) {
        let fallbackPendingTargetDirPath = "";

        let actorPathHandled = false;
        if (!bypassOrganize) {
            // Tier 1: ActorFolders explicit route seam or actorFolders service
            let actorRoute = null;
            if (options.actorFolderId || options.actorFolderPath) {
                actorRoute = { folderId: options.actorFolderId, folderPath: options.actorFolderPath };
            } else if (!skipActorHook) {
                const hook = typeof options.resolveActorFolderRoute === "function"
                    ? options.resolveActorFolderRoute
                    : this.resolveActorFolderRoute;
                if (typeof hook === "function") {
                    try {
                        actorRoute = await hook({
                            carNum: info.carNum,
                            meta: metaSnapshot,
                            accountId,
                            route: this.route,
                            site: this.site,
                        });
                    } catch (error) {
                        if (isFatalOfflineRoutingError(error)) throw error;
                        this.recordError("offline-actor-folder-route", error);
                    }
                } else if (
                    actorSettings?.enabled
                    && !options.bypassActorMatch
                    && typeof this.actorFolders?.matchActors === "function"
                ) {
                    const selected = await this.resolveActorRouteSelection({
                        info,
                        metaSnapshot,
                        accountId,
                        actorSettings,
                        organizeEnabled: organizeSettings.organizeEnabled,
                        trigger,
                        active,
                    });
                    if (selected.cancelled) return null;
                    actorRoute = selected.route;
                }
            }
            if (!active()) return null;

            if (actorRoute) {
                const rawStr = typeof actorRoute === "string" ? actorRoute.trim() : "";
                const explicitId = typeof actorRoute === "object"
                    ? String(actorRoute.folderId ?? actorRoute.id ?? "").trim()
                    : (/^\d+$/.test(rawStr) ? rawStr : "");
                const explicitPath = typeof actorRoute === "object"
                    ? String(actorRoute.folderPath ?? actorRoute.path ?? "").trim()
                    : (/^\d+$/.test(rawStr) ? "" : rawStr);

                if (/^\d+$/.test(explicitId) && explicitId !== "0") {
                    return {
                        targetFolderId: explicitId,
                        targetFolderPath: explicitPath,
                        submitFolderId: explicitId,
                        pendingTargetDirPath: "",
                        tier: "actor-folder",
                    };
                }
                if (explicitPath && explicitPath.replace(/^\/+|\/+$/g, "")) {
                    actorPathHandled = true;
                    const outcome = await this.probe115TargetPath(
                        explicitPath,
                        "actor-folder",
                        accountId,
                        organizeSettings.organizeEnabled,
                        "offline-actor-folder-ensure",
                        active,
                    );
                    if (outcome.aborted) return null;
                    if (outcome.resolved) return outcome.resolved;
                    if (outcome.missingWithoutOrganize) {
                        this.notifications.info?.("目标自定义目录尚未创建且未开启自动整理，已回退默认目录");
                    }
                    fallbackPendingTargetDirPath = outcome.pendingTargetDirPath;
                }
            }

            // Tier 2: Offline directory template (skipped when Tier 1 explicit path already took precedence or exempt)
            if (!skipTemplate && !actorPathHandled && organizeSettings.organizeEnabled && organizeSettings.dirTemplate) {
                const verified = Boolean(metaSnapshot?.code || normalizeOrganizeCode(info.carNum));
                const fields = build115TemplateFields("", metaSnapshot, { verified });
                const dirPath = render115DirPath(organizeSettings.dirTemplate, fields, { verified });
                if (dirPath) {
                    const outcome = await this.probe115TargetPath(
                        dirPath,
                        "dir-template",
                        accountId,
                        true,
                        "offline-ensure-folder",
                        active,
                    );
                    if (outcome.aborted) return null;
                    if (outcome.resolved) return outcome.resolved;
                    fallbackPendingTargetDirPath = outcome.pendingTargetDirPath;
                }
            }
        }

        // Tier 3: Fixed oneOneFiveOfflineFolderId (compatible with 5193736)
        const fixedFolderId = String(normalizeCloudSetting("oneOneFiveOfflineFolderId", this.getSetting("oneOneFiveOfflineFolderId", "")) ?? "").trim();
        if (fixedFolderId && fixedFolderId !== "0") {
            return {
                targetFolderId: fixedFolderId,
                targetFolderPath: "",
                submitFolderId: fixedFolderId,
                pendingTargetDirPath: fallbackPendingTargetDirPath,
                pendingDirFromTemplate: Boolean(fallbackPendingTargetDirPath && !actorPathHandled),
                tier: "fixed-folder",
            };
        }

        // Tier 4: Default 115 root
        return {
            targetFolderId: "0",
            targetFolderPath: "/",
            submitFolderId: "",
            pendingTargetDirPath: fallbackPendingTargetDirPath,
            pendingDirFromTemplate: Boolean(fallbackPendingTargetDirPath && !actorPathHandled),
            tier: "root",
        };
    }

    /** @param {string} folderId @param {number} maxPages @param {() => boolean} active */
    async listDirectoryPages(folderId, maxPages, active) {
        /** @type {any[]} */
        const items = [];
        const visited = new Set();
        const setTimeoutFn = this.window?.setTimeout ? this.window.setTimeout.bind(this.window) : globalThis.setTimeout;
        const clearTimeoutFn = this.window?.clearTimeout ? this.window.clearTimeout.bind(this.window) : globalThis.clearTimeout;
        let offset = 0;
        let path = "";
        let truncated = false;
        for (let page = 0; page < maxPages; page++) {
            /** @type {any} */
            let res;
            let attempt = 0;
            while (true) {
                if (!active()) throw new JhsError("ABORTED", "界面已关闭，停止目录快照");
                try {
                    res = await this.offline.listDirectory("one115", folderId, { offset, limit: 100, scope: this.scope });
                    break;
                } catch (error) {
                    if (!active()) throw new JhsError("ABORTED", "界面已关闭，停止目录快照");
                    if (!isTransientBeforeReadError(error) || attempt >= BEFORE_READ_MAX_RETRIES) {
                        throw error;
                    }
                    attempt += 1;
                    await new Promise((resolve, reject) => {
                        if (!active()) {
                            reject(new JhsError("ABORTED", "界面已关闭，停止目录快照"));
                            return;
                        }
                        let settled = false;
                        /** @type {any} */
                        let timerId = null;
                        /** @type {(() => void) | null} */
                        let release = null;
                        const finish = (/** @type {() => void} */ cb) => {
                            if (settled) return;
                            settled = true;
                            if (timerId !== null) {
                                clearTimeoutFn(timerId);
                                timerId = null;
                            }
                            const drop = release;
                            release = null;
                            drop?.();
                            cb();
                        };
                        timerId = setTimeoutFn(() => {
                            if (!active()) {
                                finish(() => reject(new JhsError("ABORTED", "界面已关闭，停止目录快照")));
                                return;
                            }
                            finish(() => resolve(undefined));
                        }, BEFORE_READ_RETRY_DELAY_MS);
                        if (this.scope?.addCleanup && !this.scope.disposed) {
                            release = this.ownCleanup(() => finish(() => reject(new JhsError("ABORTED", "界面已关闭，停止目录快照"))));
                        }
                    });
                }
            }
            if (!path && typeof res?.path === "string" && res.path) {
                path = res.path;
            } else if (!path && Array.isArray(res?.breadcrumbs) && res.breadcrumbs.length) {
                path = `/${res.breadcrumbs.map((/** @type {any} */ crumb) => String(crumb?.name ?? "").trim()).filter(Boolean).join("/")}`;
            }
            const pageItems = Array.isArray(res?.items) ? res.items : [];
            const fingerprint = JSON.stringify(
                pageItems.map((/** @type {any} */ item) => [String(item?.fileId ?? ""), String(item?.folderId ?? ""), String(item?.name ?? "")]),
            );
            if (fingerprint && visited.has(fingerprint)) {
                truncated = true;
                break;
            }
            if (fingerprint) visited.add(fingerprint);
            items.push(...pageItems);
            const nextOffset = typeof res?.nextOffset === "number" ? res.nextOffset : offset + pageItems.length;
            const hasMore = Boolean(res?.hasMore);
            if (!hasMore || !pageItems.length || nextOffset <= offset) {
                truncated = false;
                break;
            }
            truncated = hasMore;
            offset = nextOffset;
        }
        return { items, path, truncated };
    }

    /** Capture pre-submission top-level item IDs and up to 3 same-code folder snapshots.
     * Degrades cleanly to empty arrays on errors without blocking offline submission.
     * @param {string} targetFolderId @param {string} carNum @param {() => boolean} active
     */
    async captureBeforeOrganizeSnapshot(targetFolderId, carNum, active) {
        if (typeof this.offline?.listDirectory !== "function") {
            return { beforeIds: /** @type {string[]} */ ([]), beforeFolderIds: /** @type {any[]} */ ([]), folderPath: "", snapshotTruncated: false, snapshotFailed: false };
        }
        try {
            const rootDir = await this.listDirectoryPages(targetFolderId, MAX_BEFORE_DIR_PAGES, active);
            const beforeIds = [...new Set(rootDir.items.map(readDirectoryEntryId).filter(Boolean))];
            const expectedCode = normalizeOrganizeCode(carNum);
            const matchingFolders = expectedCode
                ? rootDir.items
                    .filter((item) => item?.isFolder && Boolean(readDirectoryEntryId(item)) && normalizeOrganizeCode(item.name) === expectedCode)
                    .slice(0, MAX_BEFORE_FOLDERS)
                : [];

            /** @type {Array<{folderId:string, name:string, code:string, childIds:string[]}>} */
            const beforeFolderIds = [];
            let subTruncated = false;
            for (const folder of matchingFolders) {
                if (!active()) break;
                const folderId = readDirectoryEntryId(folder);
                try {
                    const subDir = await this.listDirectoryPages(folderId, MAX_BEFORE_SUBFOLDER_PAGES, active);
                    if (subDir.truncated) subTruncated = true;
                    const childIds = [...new Set(subDir.items.map(readDirectoryEntryId).filter(Boolean))];
                    beforeFolderIds.push({
                        folderId,
                        name: String(folder.name ?? "").trim(),
                        code: expectedCode,
                        childIds,
                    });
                } catch (subError) {
                    if (!active()) break;
                    // Omit failed subfolder snapshot instead of passing empty childIds (prevents false merged detection).
                    this.recordError("offline-before-folder-snapshot", subError);
                }
            }
            return {
                beforeIds,
                beforeFolderIds,
                folderPath: rootDir.path,
                snapshotTruncated: Boolean(rootDir.truncated || subTruncated),
                snapshotFailed: false,
            };
        } catch (error) {
            this.recordError("offline-before-snapshot", error);
            return { beforeIds: [], beforeFolderIds: [], folderPath: "", snapshotTruncated: false, snapshotFailed: true };
        }
    }

    /** @param {Element|null} root */
    getOwningLayerIndex(root) {
        let node = root;
        while (node) {
            const match = /^layui-layer(\d+)$/.exec(node.id || "");
            if (match) return Number(match[1]);
            node = node.parentElement;
        }
        return null;
    }

    /** @param {string} subject */
    async getSubmissionDigest(subject) {
        const crypto = this.window.crypto;
        if (!crypto?.subtle || !this.window.TextEncoder) return null;
        const digest = await crypto.subtle.digest("SHA-256", new this.window.TextEncoder().encode(subject));
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    }

    /** @param {string} resource */
    async getSubmissionLockName(resource) {
        const canonical = canonicalSubmissionResource(resource);
        return `jhs_offline_submit_v1:${await this.getSubmissionDigest(canonical) ?? canonical}`;
    }

    /** Keep a cross-tab receipt outside the IndexedDB history write that may fail after cloud success. */
    /** @param {string} resource */
    async getSubmissionReceiptKey(resource) {
        const digest = this.submissionReceipts && await this.getSubmissionDigest(canonicalSubmissionResource(resource));
        return digest ? `jhs_offline_receipt_v1:${digest}` : null;
    }

    /** Read active receipts written by older installations using the original URL.
     * @param {string} key @param {string} resource */
    async readSubmissionReceipt(key, resource) {
        const receipts = this.submissionReceipts;
        const canonicalRaw = await receipts.getRaw(key);
        const receipt = await receipts.read(key, this.SUBMISSION_RECEIPT_MS);
        const original = resource.trim();
        if (!receipt && original !== canonicalSubmissionResource(original)) {
            const legacyKey = `jhs_offline_receipt_v1:${await this.getSubmissionDigest(original)}`;
            const raw = await receipts.getRaw(legacyKey);
            if (raw) {
                const legacy = await receipts.read(legacyKey, this.SUBMISSION_RECEIPT_MS);
                if (legacy) return { key: legacyKey, raw, canonicalRaw, receipt: legacy };
            }
        }
        return { key, raw: canonicalRaw, canonicalRaw, receipt };
    }

    /** @param {string} key @param {{key:string,raw:string|null}} previous */
    async retireLegacyReceipt(key, previous) {
        if (key !== previous.key && await this.submissionReceipts.getRaw(previous.key) === previous.raw) {
            await this.submissionReceipts.restore(previous.key, null);
        }
    }

    /** @param {string} providerId @param {import("../../core/lifecycle-scope.js").LifecycleScope} scope @returns {Promise<SubmissionAccount>} */
    async getSubmissionAccount(providerId, scope) {
        const accountId = providerId === "115" ? (await this.offline.getAccountIdentity("one115", { scope })).accountId : undefined;
        const token = providerId === "123" ? await this.pan123Credential.getStoredToken() : undefined;
        const identity = accountId || token;
        if (!identity) throw new JhsError("AUTH_REQUIRED", "请先登录所选云盘");
        const binding = await this.getSubmissionDigest(JSON.stringify(["offline-account-v1", providerId, identity]));
        if (!binding) throw new Error("无法保存云盘账号核对信息");
        return { binding, accountId, token };
    }

    /** @param {number|null|undefined} captured */
    isSubmissionSession(captured) {
        return captured !== null && this.submissionSession?.() === captured;
    }

    /** @param {string | undefined} recorded @param {string | undefined} current */
    assertSubmissionAccount(recorded, current) {
        if (!recorded) throw Object.assign(new Error("旧提交缺少原账号信息，请打开云盘核对"), { code: "SUBMISSION_ACCOUNT_UNVERIFIED" });
        if (recorded !== current) throw Object.assign(new Error("当前云盘授权与提交时不同，请用原账号核对"), { code: "SUBMISSION_ACCOUNT_CHANGED" });
    }

    /** @param {string} resource @param {import("../../core/lifecycle-scope.js").LifecycleScope} scope @param {string} [attemptId] @param {{providerId:string,resolutionId?:string}} [legacyAttempt] */
    async checkPendingSubmission(resource, scope, attemptId, legacyAttempt) {
        const session = this.submissionSession?.();
        const assertActive = () => {
            scope.assertActive();
            if (!this.isSubmissionSession(session)) throw new JhsError("ABORTED", "云盘登录已变化，请重新核对");
        };
        const key = await this.getSubmissionReceiptKey(resource);
        if (!key) return null;
        const previous = await this.readSubmissionReceipt(key, resource);
        const { raw, receipt } = previous;
        if (receipt && (receipt.state !== "pending" || (attemptId && receipt.attemptId !== attemptId))) return null;
        const pending = receipt ?? (legacyAttempt && attemptId ? { ...legacyAttempt, attemptId } : null);
        const integrationId = pending && OFFLINE_PROVIDER_INTEGRATIONS.get(pending.providerId);
        if (!integrationId) return null;
        assertActive();
        let token;
        if (this.submissionSession) {
            if (!pending.accountBinding) this.assertSubmissionAccount(pending.accountBinding, undefined);
            const account = await this.getSubmissionAccount(pending.providerId, scope);
            this.assertSubmissionAccount(pending.accountBinding, account.binding);
            token = account.token;
        } else if (integrationId === "pan123") token = await this.pan123Credential.getStoredToken();
        assertActive();
        const ed2k = integrationId === "one115" ? ed2kHash(resource.trim()) : null;
        const hash = integrationId === "one115" ? ed2k ?? extractInfoHash(resource) : null;
        const resolutionId = integrationId === "pan123" ? pending.resolutionId : null;
        let found = false;
        if (hash || resolutionId) {
            let seen = 0;
            for (let page = 1; page <= 10; page++) {
                const { items, total } = await this.offline.listTasks(integrationId, { token, page, scope, includeEvidence: Boolean(resolutionId || ed2k) });
                assertActive();
                seen += items.length;
                found = items.some((/** @type {{id:string,resourceId?:string,resourceUrl?:string}} */ task) => resolutionId
                    ? task.resourceId === resolutionId : task.id.toUpperCase() === hash || (ed2k && ed2kHash(task.resourceUrl ?? "") === ed2k));
                if (found || !items.length || seen >= total || !Number.isFinite(total)) break;
            }
        }
        if (!found) {
            return { raw, receipt, found: false };
        }
        const commit = async () => {
            assertActive();
            if (this._inFlightResources.has(canonicalSubmissionResource(resource)) || await this.submissionReceipts.getRaw(key) !== previous.canonicalRaw
                || (previous.key !== key && await this.submissionReceipts.getRaw(previous.key) !== raw)) return false;
            assertActive();
            const attempt = { attemptId: pending.attemptId, providerId: pending.providerId, accountBinding: pending.accountBinding };
            const updated = await this.state.confirmOfflineSubmission({ ...attempt, resource });
            if (!updated && !receipt) return false;
            await this.submissionReceipts.write(key, "submitted", attempt, previous.canonicalRaw);
            await this.retireLegacyReceipt(key, previous);
            return true;
        };
        const locks = this.window.navigator?.locks;
        const saved = locks?.request ? await locks.request(await this.getSubmissionLockName(resource), { ifAvailable: true },
            (/** @type {any} */ lock) => lock ? commit() : false) : await commit();
        if (!saved) throw new Error("提交状态已更新，请重新核对");
        return { raw, receipt, found: true };
    }

    /** @param {any} provider @returns {Promise<boolean>} */
    confirmRetry(provider) {
        if (this.scope.disposed) return Promise.resolve(false);
        return new Promise((resolve) => {
            const $ = this.getJQuery(), content = $('<div class="jhs-form-dialog jhs-ui"></div>')
                .append($("<p></p>").text(`请先在 ${provider.name} 核实任务。重新提交可能产生重复任务。`));
            if (provider.openUrl) content.append($('<a class="jhs-link" target="_blank" rel="noopener noreferrer">打开云盘核实</a>').attr("href", provider.openUrl()));
            let settled = false, release = () => {};
            /** @type {number|null} */ let index = null;
            /** @param {boolean} value */
            const finish = (value) => {
                if (settled) return;
                settled = true;
                if (index !== null) this.dialog.close(index);
                release();
                resolve(value);
            };
            release = this.ownCleanup(() => finish(false));
            index = this.dialog.open({
                type: 0, title: "确认重新提交", content: content[0].outerHTML, ui: { size: "sm", body: "scroll", initialFocus: ".layui-layer-btn0" },
                skin: "jhs-confirm-actions", scrollbar: false, shadeClose: false, anim: -1, area: [this.ui.getDialogArea?.("sm")?.[0] || "480px", ""],
                success: (/** @type {unknown} */ _root, /** @type {number} */ id) => this.ui.setupEscClose?.(id),
                btn: ["取消", "已核实，重新提交"],
                yes: () => finish(false), btn2: () => { finish(true); return false; },
                cancel: () => finish(false), end: () => finish(false),
            });
        });
    }

    /** @param {any} info @param {{root:any,layerIndex:number|null}} closeContext */
    async markDownloadedAndClose(info, closeContext) {
        if (!info?.carNum) return false;
        try {
            await this.state.patch(info.carNum, { downloaded: true }, { type: "offline-mark-downloaded", record: { ...info, names: info.actress || info.names || "" } });
            const verified = await this.state.getState?.(info.carNum);
            if (typeof this.state.getState === "function" && verified?.stateFlags?.downloaded !== true) throw new Error("状态回读未确认已下载");
        } catch (error) {
            this.recordError("offline-mark-downloaded", error);
            this.notifications.error("离线已提交，但标记已下载失败");
            return false;
        }
        try {
            const preference = this.settings.snapshot().needClosePage ?? "yes";
            if (preference !== "yes" && preference !== true) return true;
            const closed = await this.ui.closePage(closeContext);
            if (!closed) throw new Error("未找到可关闭的详情页");
            return true;
        } catch (error) {
            this.recordError("offline-close-page", error);
            this.notifications.error("已标记下载，但无法自动关闭");
            return false;
        }
    }

    /** @param {unknown} event @param {string} resource @param {JQueryHandle|null} [button] @param {any} [context] @param {string|null} [retryOf] @param {{forceAvailabilityRefresh?:boolean,preferredProviderId?:string,previousOutcome?:string,chooseProvider?:boolean,expectedReceipt?:string|null,bypassOrganize?:boolean,bypassActorMatch?:boolean,allowMissingCode?:boolean,returnResult?:boolean,actorFolderId?:string,actorFolderPath?:string,resolveActorFolderRoute?:ActorFolderRouteResolver}} [options] */
    async submitResource(event, resource, button = null, context = null, retryOf = null, options = {}) {
        const $ = this.getJQuery();
        button = button ?? $();
        const returnResult = options.returnResult === true;
        const finishReturn = (/** @type {any} */ outcome) => (returnResult ? outcome : undefined);
        const resourceKey = canonicalSubmissionResource(String(resource ?? ""));
        if (this.scope.disposed || button.hasClass("loading") || !resourceKey || this._inFlightResources.has(resourceKey) || (!this.submissionReceipts && this._submittedResources.has(resourceKey) && !retryOf)) {
            return returnResult ? { ok: false, status: "failed", code: "SUBMIT_BUSY", message: "任务正在提交或资源无效" } : undefined;
        }
        this._inFlightResources.add(resourceKey);
        const trigger = toElementNode(button) || toElementNode(/** @type {any} */ (event)?.currentTarget);
        this._loginLinks.get(trigger)?.remove();
        this._loginLinks.delete(trigger);
        const initiallyConnected = Boolean(trigger?.isConnected);
        const original = button.text();
        const session = this.submissionSession?.();
        const mounted = () => !this.scope.disposed && (!initiallyConnected || Boolean(trigger?.isConnected));
        const active = () => mounted() && this.isSubmissionSession(session);
        const restoreButton = () => button.removeClass("loading").removeAttr("aria-busy aria-disabled").text(original);
        let submitted = false;
        let submissionOutcome = "";
        let localHistoryFailed = false;
        /** @type {string|null} */ let receiptKey = null;
        /** @type {any|null} */ let selected = null;
        /** @type {any} */ let info = null;
        /** @type {string | undefined} */ let tokenUsed;
        try {
            button.addClass("loading").attr({ "aria-busy": "true", "aria-disabled": "true" }).text("提交中");
            let candidates = await this.registry.getCandidates(resource, { force: Boolean(options.forceAvailabilityRefresh) });
            if (!candidates.length && !options.forceAvailabilityRefresh && active()) candidates = await this.registry.getCandidates(resource, { force: true });
            if (!active()) return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
            if (!candidates.length) {
                const reason = this.registry.getUnavailableReason?.() || "离线不可用，请检查授权与设置";
                this.notifications.error(reason);
                return finishReturn({ ok: false, status: "failed", code: "UNAVAILABLE", message: reason });
            }
            selected = options.preferredProviderId && !options.chooseProvider
                ? candidates.find((candidate) => candidate.provider.id === options.preferredProviderId)
                : await this.chooseCandidate(event, candidates);
            if (options.preferredProviderId && !options.chooseProvider && !selected) {
                this.notifications.info("原服务不可用，请恢复后核实重试");
                return finishReturn({ ok: false, status: "failed", code: "UNAVAILABLE", message: "原服务不可用，请恢复后核实重试" });
            }
            if (!selected) return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
            const enabled = await selected.provider.isEnabled();
            if (!active()) return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
            if (!enabled) {
                this.notifications.error("所选离线服务已关闭，未提交任务");
                return finishReturn({ ok: false, status: "failed", code: "SERVICE_DISABLED", message: "所选离线服务已关闭，未提交任务" });
            }
            const allowMissingCode = options.allowMissingCode === true;
            const explicitMissingCode = allowMissingCode
                && Boolean(context && typeof context === "object" && !Array.isArray(context))
                && !String(context.carNum ?? "").trim();
            info = explicitMissingCode
                ? { ...context, carNum: "" }
                : this.getVideoInfo(button, context);
            if (!info && allowMissingCode) {
                info = { carNum: "" };
            }
            if (!info) {
                this.notifications.error("未识别影片，未提交离线任务");
                return finishReturn({ ok: false, status: "failed", code: "MISSING_MOVIE", message: "未识别影片，未提交离线任务" });
            }
            if (allowMissingCode && !normalizeOrganizeCode(info.carNum)) {
                const extractedFromResource = normalizeManualOfflineLine(resource).extractedCode;
                if (extractedFromResource) info = { ...info, carNum: extractedFromResource };
            }
            const detailRoot = trigger || null;
            const closeContext = { root: detailRoot, layerIndex: this.ui.getOwningLayerIndex?.({ root: detailRoot }) ?? this.getOwningLayerIndex(detailRoot) };
            /** @type {{raw:string|null, key:string|null, providerId:string}|null} */ let confirmed = null;
            const uncertainRetry = retryOf && options.previousOutcome !== "failed";
            const submitAndRecord = async () => {
                if (!active()) return false;
                if (!await selected.provider.isEnabled()) throw Object.assign(new Error("所选离线服务已关闭，未提交任务"), { code: "SERVICE_DISABLED" });
                if (!active()) return false;
                receiptKey = await this.getSubmissionReceiptKey(resourceKey);
                /** @type {{key: string, raw: string|null, canonicalRaw: string|null, receipt: any} | undefined} */
                let previous;
                if (this.submissionReceipts) {
                    try {
                        if (!receiptKey) throw new Error();
                        await this.submissionReceipts.prune(this.SUBMISSION_RECEIPT_MS);
                        previous = await this.readSubmissionReceipt(receiptKey, resource);
                        if (options.expectedReceipt !== undefined && previous.raw !== options.expectedReceipt) return "changed";
                        if (confirmed && (previous.raw !== confirmed.raw || previous.key !== confirmed.key || selected.provider.id !== confirmed.providerId)) return "changed";
                    } catch {
                        throw Object.assign(new Error("无法建立跨标签提交保护，未提交任务"), { code: "SUBMISSION_GUARD_UNAVAILABLE" });
                    }
                }
                const existingReceipt = previous?.receipt;
                if (!confirmed && (existingReceipt || uncertainRetry)) return { raw: previous?.raw ?? null, key: previous?.key ?? null, providerId: existingReceipt?.providerId || selected.provider.id };
                const account = this.submissionSession ? await this.getSubmissionAccount(selected.provider.id, this.scope) : null;
                if (selected.provider.id === "123") tokenUsed = (account?.token ?? await this.pan123Credential.getStoredToken()) || "";
                if (!active()) return false;
                if (account && existingReceipt?.state === "pending") this.assertSubmissionAccount(existingReceipt.accountBinding, account.binding);
                const attempt = { attemptId: this.window.crypto?.randomUUID?.() || String(Date.now()), providerId: selected.provider.id,
                    ...(account && { accountBinding: account.binding }) };
                if (receiptKey && previous) await this.submissionReceipts.write(receiptKey, "pending", attempt, previous.canonicalRaw);
                const pendingReceipt = receiptKey ? await this.submissionReceipts.getRaw(receiptKey) : null;
                let dispatched = false, failure;
                /** @type {string | undefined} */ let resolutionId;
                const onResolved = async (/** @type {string} */ value) => {
                    resolutionId = value;
                    if (receiptKey) await this.submissionReceipts.write(receiptKey, "pending", { ...attempt, resolutionId }, pendingReceipt);
                };

                const isOne115 = selected.provider.id === "115";
                const bypassOrganize = Boolean(options.bypassOrganize);
                const missingCodeExempt = allowMissingCode && !normalizeOrganizeCode(info.carNum);
                const organizeSettings = this.readOrganizeSettings();
                const actorSettings = this.readActorRouteSettings();
                const shouldRunOrganize = isOne115 && !bypassOrganize && !missingCodeExempt && organizeSettings.organizeEnabled;
                const hasExplicitActorRoute = Boolean(options.actorFolderId || options.actorFolderPath);
                const shouldUseActorService = isOne115
                    && !bypassOrganize
                    && !missingCodeExempt
                    && !hasExplicitActorRoute
                    && !options.bypassActorMatch
                    && !options.resolveActorFolderRoute
                    && !this.resolveActorFolderRoute
                    && actorSettings.enabled
                    && typeof this.actorFolders?.matchActors === "function";
                const hasActorRouteHook = Boolean(hasExplicitActorRoute || (!missingCodeExempt && (options.resolveActorFolderRoute || this.resolveActorFolderRoute || shouldUseActorService)));

                let organizeAccountId = "";
                /** @type {Record<string, any> | null} */
                let metaSnapshot = null;
                /** @type {{targetFolderId:string, targetFolderPath:string, submitFolderId:string, pendingTargetDirPath:string, pendingDirFromTemplate?:boolean, tier:string} | null} */
                let resolvedTarget = null;
                /** @type {{beforeIds:string[], beforeFolderIds:any[], folderPath:string, snapshotTruncated:boolean, snapshotFailed:boolean}} */
                let beforeSnapshot = { beforeIds: [], beforeFolderIds: [], folderPath: "", snapshotTruncated: false, snapshotFailed: false };

                if (isOne115) {
                    const restorePendingReceipt = async () => {
                        if (!receiptKey || !previous) return;
                        try {
                            await this.submissionReceipts.restore(receiptKey, previous.canonicalRaw);
                        } catch (restoreError) {
                            this.recordError("offline-submit-receipt", restoreError);
                        }
                    };
                    try {
                        if (shouldRunOrganize || (!bypassOrganize && hasActorRouteHook)) {
                            organizeAccountId = await this.resolve115AccountId(account);
                            if (!active()) {
                                await restorePendingReceipt();
                                return false;
                            }
                            metaSnapshot = this.collectOrganizeMetadata(info, button);
                            if (shouldRunOrganize) {
                                const listItem = info?.listItem || this.hostAdapter?.locateListItems?.().find((/** @type {Element} */ card) => trigger && card.contains(trigger)) || null;
                                const fc2Root = info?.fc2Root || trigger?.closest?.(".jhs-fc2-workspace, .jhs-fc2-detail, .jhs-fc2-dialog, [data-jhs-fc2-root]") || null;
                                await this.enrichMetadataOnDemand(metaSnapshot, info, organizeSettings, active, { trigger, listItem, fc2Root });
                                if (!active()) {
                                    await restorePendingReceipt();
                                    return false;
                                }
                            }
                        }
                        resolvedTarget = await this.resolve115TargetFolder({
                            info,
                            metaSnapshot: metaSnapshot ?? { code: normalizeOrganizeCode(info.carNum), carNum: info.carNum },
                            accountId: organizeAccountId,
                            organizeSettings,
                            actorSettings,
                            bypassOrganize,
                            skipTemplate: missingCodeExempt,
                            skipActorHook: missingCodeExempt,
                            trigger,
                            options,
                            active,
                        });
                        if (!resolvedTarget || !active()) {
                            await restorePendingReceipt();
                            return false;
                        }
                        if (shouldRunOrganize && this.organize) {
                            beforeSnapshot = await this.captureBeforeOrganizeSnapshot(resolvedTarget.targetFolderId, info.carNum, active);
                            if (!active()) {
                                await restorePendingReceipt();
                                return false;
                            }
                            if (!resolvedTarget.targetFolderPath && beforeSnapshot.folderPath) {
                                resolvedTarget.targetFolderPath = beforeSnapshot.folderPath;
                            }
                        }
                    } catch (preSubmitError) {
                        await restorePendingReceipt();
                        throw preSubmitError;
                    }
                }

                /** @type {any} */
                let submitResult;
                try {
                    const providerAccount = tokenUsed === undefined ? account : { ...account, token: tokenUsed };
                    const expectedAccountId = account?.accountId || organizeAccountId || undefined;
                    const providerSubmitOptions = /** @type {ProviderSubmitOptions} */ ({
                        isActive: active,
                        account: providerAccount,
                        ...(isOne115 && expectedAccountId ? { expectedAccountId } : {}),
                        ...(isOne115 && resolvedTarget ? { folderId: resolvedTarget.submitFolderId } : {}),
                        onResolved,
                        onMutationDispatch: () => {
                            if (!active()) throw new JhsError("ABORTED", "界面已关闭，未提交任务");
                            dispatched = true;
                        },
                    });
                    submitResult = await selected.provider.submit(resource, info, providerSubmitOptions);
                    submissionOutcome = "submitted";
                } catch (error) {
                    failure = error;
                    const record = /** @type {any} */ (error);
                    submissionOutcome = record?.code === "TASK_EXISTS" ? "exists"
                        : dispatched && record?.details?.submissionOutcome !== "rejected" && ![401, 403].includes(record?.details?.status) ? "unknown" : "failed";
                }
                submitted = ["submitted", "exists"].includes(submissionOutcome);
                if (submitted) this._submittedResources.add(resourceKey);
                if (receiptKey && previous) {
                    try {
                        if (submitted) await this.submissionReceipts.write(receiptKey, "submitted", attempt);
                        else if (submissionOutcome === "failed") await this.submissionReceipts.restore(receiptKey, previous.canonicalRaw);
                        if (submissionOutcome !== "failed") await this.retireLegacyReceipt(receiptKey, previous);
                    } catch (error) {
                        this.recordError("offline-submit-receipt", error);
                    }
                }
                if (submitted && active()) this.registry.updateAvailability(selected.provider.id, { available: true, authState: "ready", reason: "最近提交成功" });
                if (submitted) {
                    void this.events?.emit?.("offline-receipt-updated", {
                        resource: resourceKey,
                        rawResource: String(resource ?? "").trim(),
                        normalizedKey: normalizeMagnetKey(resource) || resourceKey,
                        providerId: selected.provider.id,
                    }, { broadcast: false });
                }
                const failureRecord = /** @type {any} */ (failure);
                if (["SUBMIT_CANCELLED", "SERVICE_DISABLED", "ABORTED"].includes(failureRecord?.code) && !dispatched) throw failure;
                try {
                    await this.state.appendOfflineHistory({ id: attempt.attemptId, providerId: selected.provider.id, providerName: selected.provider.name, resource, resourceType: /^ed2k:/i.test(resource) ? "ed2k" : "magnet", carNum: info.carNum || null, ...(resolutionId && { resourceId: resolutionId }), status: submitted ? "submitted" : submissionOutcome === "unknown" ? "pending" : "failed", submissionOutcome, errorCode: failureRecord?.code, errorMessage: submitted ? undefined : offlineErrorLabel(failureRecord?.code), retryOf });
                } catch (error) {
                    localHistoryFailed = true;
                    this.recordError(submissionOutcome === "failed" ? "offline-failure-history" : "offline-history-after-submit", error);
                    try {
                        if (active() && submitted) this.notifications.error("任务已创建，但本地记录保存失败，请勿重复提交");
                    } catch (notificationError) {
                        this.recordError("offline-history-notice", notificationError);
                    }
                }
                if (submissionOutcome === "failed") throw failure;
                if (submissionOutcome === "submitted" && shouldRunOrganize && this.organize && resolvedTarget) {
                    try {
                        const finalAccountId = organizeAccountId || await this.resolve115AccountId(account);
                        if (!finalAccountId) {
                            this.recordError("offline-organize-account-missing", new Error("缺少 115 账号 ID，已跳过离线整理入队"));
                        } else {
                            const submittedInfoHash = String(submitResult?.infoHash ?? "").trim();
                            await this.organize.enqueue({
                                accountId: finalAccountId,
                                carNum: info.carNum,
                                resourceUrl: resource,
                                taskId: String(submitResult?.taskId ?? "").trim(),
                                taskName: String(submitResult?.name ?? "").trim(),
                                ...(submittedInfoHash ? { infoHash: submittedInfoHash } : {}),
                                targetFolderId: resolvedTarget.targetFolderId,
                                targetFolderPath: resolvedTarget.targetFolderPath,
                                pendingTargetDirPath: resolvedTarget.pendingTargetDirPath || "",
                                dirTemplate: organizeSettings.dirTemplate,
                                pendingDirFromTemplate: Boolean(resolvedTarget.pendingTargetDirPath && resolvedTarget.tier !== "actor-folder" && resolvedTarget.pendingDirFromTemplate !== false),
                                beforeIds: beforeSnapshot.beforeIds,
                                beforeFolderIds: beforeSnapshot.beforeFolderIds,
                                beforeSnapshotTruncated: Boolean(beforeSnapshot.snapshotTruncated),
                                beforeSnapshotFailed: Boolean(beforeSnapshot.snapshotFailed),
                                meta: metaSnapshot ?? { metaSource: "none" },
                                verified: Boolean(metaSnapshot?.code || normalizeOrganizeCode(info.carNum)),
                                autoOrganize: organizeSettings.autoOrganize,
                                flatten: organizeSettings.flatten || (resolvedTarget.tier === "actor-folder" && actorSettings.mergeFolder),
                                minSizeMb: organizeSettings.minSizeMb,
                                renameTemplate: organizeSettings.renameTemplate,
                                folderTemplate: organizeSettings.folderTemplate,
                            });
                        }
                    } catch (enqueueError) {
                        this.recordError("offline-organize-enqueue", enqueueError);
                        try {
                            if (active()) this.notifications.error?.("离线任务已创建，但加入整理队列失败");
                        } catch (noticeError) {
                            this.recordError("offline-organize-enqueue-notice", noticeError);
                        }
                    }
                }
                return true;
            };
            const locks = this.window.navigator?.locks;
            // Acquire the resource lock before appendOfflineHistory takes the shared storage lock.
            const withLock = async () => locks?.request
                ? await locks.request(await this.getSubmissionLockName(resourceKey), { ifAvailable: true }, (/** @type {any} */ lock) => lock ? submitAndRecord() : "busy")
                : await submitAndRecord();
            let result = await withLock();
            if (result && typeof result === "object") {
                const candidate = candidates.find((item) => item.provider.id === result.providerId);
                if (!candidate) {
                    if (active()) {
                        this.notifications.info("原服务不可用，请恢复后核实重试");
                        return finishReturn({ ok: false, status: "failed", code: "UNAVAILABLE", message: "原服务不可用，请恢复后核实重试" });
                    }
                    return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
                }
                if (!active() || !await this.confirmRetry(candidate.provider) || !active()) {
                    return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
                }
                confirmed = result;
                const refreshed = await this.registry.getCandidates(resource, { force: true });
                selected = refreshed.find((item) => item.provider.id === candidate.provider.id);
                if (!active()) return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
                if (!selected) {
                    this.notifications.info("原服务不可用，请恢复后核实重试");
                    return finishReturn({ ok: false, status: "failed", code: "UNAVAILABLE", message: "原服务不可用，请恢复后核实重试" });
                }
                result = await withLock();
            }
            if (!active()) return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
            if (result === "busy") {
                this.notifications.info("该资源正在其他标签页提交，请勿重复操作");
                return finishReturn({ ok: false, status: "failed", code: "SUBMIT_BUSY", message: "该资源正在其他标签页提交，请勿重复操作" });
            }
            if (result === "changed") {
                this.notifications.info("其他操作已更新提交状态，请重新核实");
                return finishReturn({ ok: false, status: "failed", code: "SUBMIT_CHANGED", message: "其他操作已更新提交状态，请重新核实" });
            }
            if (submissionOutcome === "unknown") {
                this.notifications.info("提交结果待确认，请检查云盘；再次点击可核实重试");
                return finishReturn({ ok: false, status: "failed", code: "OUTCOME_UNKNOWN", message: "提交结果待确认，请检查云盘；再次点击可核实重试" });
            }
            if (!result) return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
            if (active()) {
                button.text("已提交");
                if (!localHistoryFailed) {
                    const message = submissionOutcome === "exists"
                        ? "云端任务已存在"
                        : options.bypassOrganize && selected.provider.id === "115"
                            ? "已右键直推 115（跳过整理）"
                            : `${selected.provider.name} 离线任务已创建`;
                    this.notifications.ok(message);
                }
                if (submissionOutcome === "exists") {
                    return finishReturn({ ok: false, skipped: true, status: "exists", code: "TASK_EXISTS" });
                }
                if (info.carNum) {
                    this.ui.confirm({ clientX: /** @type {any} */ (event)?.clientX ?? 0, clientY: /** @type {any} */ (event)?.clientY ?? 0 }, "将此影片标记为已下载？", () => { void this.markDownloadedAndClose(info, closeContext); }, { confirmText: "标记已下载" });
                }
                return finishReturn({ ok: true, status: "submitted", code: "" });
            }
        } catch (error) {
            if (submitted) {
                this.recordError("offline-after-submit", error);
                return finishReturn({ ok: true, status: "submitted", code: "" });
            }
            const errorRecord = /** @type {{code?:string,name?:string,message?:string}} */ (error);
            const code = errorRecord?.code || (error === "TOKEN_EXPIRED" ? "TOKEN_EXPIRED" : "SUBMIT_FAILED"), message = errorRecord?.message || String(error);
            const needsAuth = ["PAN115_AUTH_REQUIRED", "AUTH_REQUIRED", "LOGIN_REQUIRED", "TOKEN_EXPIRED", "TOKEN_MISSING"].includes(code);
            const normalizedResultCode = needsAuth && ["PAN115_AUTH_REQUIRED", "TOKEN_EXPIRED", "TOKEN_MISSING"].includes(code) ? "AUTH_REQUIRED" : code;
            if (code === "SUBMIT_CANCELLED" || errorRecord?.name === "AbortError" || (code === "ABORTED" && (!submissionOutcome || submissionOutcome === "failed"))) {
                return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
            }
            if (["PAN115_ACCOUNT_MISMATCH", "SUBMISSION_ACCOUNT_CHANGED", "SUBMISSION_ACCOUNT_UNVERIFIED"].includes(code)) {
                if (active()) this.notifications.info(message);
                return finishReturn({ ok: false, status: "failed", code: "AUTH_REQUIRED", message });
            }
            this.diagnostics?.recordError?.({ source: "offline-submit", featureId: "external-bridge", message, error });
            if (code === "SERVICE_DISABLED") {
                if (active()) this.notifications.error("离线服务已关闭");
                return finishReturn({ ok: false, status: "failed", code: "SERVICE_DISABLED", message: "离线服务已关闭" });
            }
            if (selected && needsAuth) this.registry.updateAvailability(selected.provider.id, { available: false, authState: selected.provider.id === "115" ? "login-required" : "token-missing", reason: "授权已失效，请重新登录" });
            if (selected?.provider.id === "123" && needsAuth) {
                try {
                    if (tokenUsed && await this.pan123Credential.getStoredToken() === tokenUsed) this.pan123Credential.clearStoredToken(code);
                } catch (error) { this.recordError("offline-auth-clear", error); }
                if (active()) {
                    this.show115LoginLink(trigger, "https://yun.123pan.com", PRODUCT_NAMES.pan123);
                    this.notifications.error("123 云盘授权已失效，请登录后重试");
                }
                return finishReturn({ ok: false, status: "failed", code: normalizedResultCode, message: "123 云盘授权已失效，请登录后重试" });
            }
            if (!active()) return finishReturn({ ok: false, status: "aborted", code: "ABORTED" });
            const loginUrl = selected?.provider.id === "115" && needsAuth
                && parseBooleanSetting(this.getSetting("enable115LoginRedirect", false), false) ? this.get115LoginUrl() : null;
            if (loginUrl) this.show115LoginLink(trigger, loginUrl);
            this.notifications.error(loginUrl ? "离线失败，请登录后重试" : "离线提交失败，请稍后重试");
            return finishReturn({ ok: false, status: "failed", code: normalizedResultCode, message: loginUrl ? "离线失败，请登录后重试" : offlineErrorLabel(normalizedResultCode) });
        } finally {
            this._inFlightResources.delete(resourceKey);
            if (submitted && active()) {
                button.text("已提交");
                let release = () => {};
                const timer = this.window.setTimeout(() => { release(); if (mounted()) restoreButton(); }, this.BUTTON_COOLDOWN_MS);
                this._pendingButtonTimers.add(timer);
                release = this.ownCleanup(() => { this.window.clearTimeout(timer); this._pendingButtonTimers.delete(timer); });
            } else if (mounted()) restoreButton();
        }
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        for (const release of [...this._cleanupReleases].reverse()) release();
        this._cleanupReleases.clear();
        for (const timer of this._pendingButtonTimers) this.window.clearTimeout(timer);
        this._pendingButtonTimers.clear();
        for (const button of this._ownedNativeButtons) button.remove?.();
        this._ownedNativeButtons.clear();
        this.clear115LoginLinks();
        if (this.window.offlineProviderRegistry === this.registry) delete this.window.offlineProviderRegistry;
        this.started = false;
    }
}
