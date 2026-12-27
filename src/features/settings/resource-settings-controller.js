// @ts-check

import { PRODUCT_NAMES } from "../../core/product-names.js";
import { escapeHtml } from "../../core/constants.js";
import { JhsSelect } from "../../core/ui-primitives.js";
import { BUILT_IN_EXTERNAL_MAGNET_SOURCES, BUILT_IN_NATIVE_MAGNET_SOURCES, buildCustomMagnetSource, normalizeCloudSetting, validateRule } from "../../services/resource-settings-service.js";
import { BUILT_IN_SCREENSHOT_SOURCES } from "../../services/screenshot-sources.js";
import { open115FolderPicker } from "../../ui/detail/one115-folder-picker.js";
import { ensureOne15ActorSubdialogRegistered } from "../../ui/settings/one115-actor-subdialog.js";
import { ensureOne15OrganizeSubdialogRegistered } from "../../ui/settings/one115-organize-subdialog.js";
import { ensureOne15ScrapeSubdialogRegistered } from "../../ui/settings/one115-scrape-subdialog.js";
import { ensureOne15WebSubdialogRegistered } from "../../ui/settings/one115-web-subdialog.js";
import { createOne115SubdialogEntriesHost, ensureOne115SubdialogStyles, getRegisteredOne15SubdialogEntries, openOne115Subdialog } from "../../ui/settings/one115-subdialogs.js";
import { bindSettingRows, enhanceSettingRows, renderSettingRow } from "../../ui/settings/setting-control-renderer.js";
import { acquireButtonBusy } from "../../core/button-busy.js";
import { JhsError, isAbortError } from "../../core/jhs-error.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";

/** @typedef {import("./settings-controller.js").SettingPlugin} SettingPlugin */
/** @typedef {import("./settings-controller.js").ResourceRecord} ResourceRecord */
/** @typedef {import("./settings-controller.js").JQueryEvent} JQueryEvent */
/** @typedef {import("./settings-controller.js").JQueryInputEvent} JQueryInputEvent */
/** @typedef {import("./settings-controller.js").JQueryHandle} JQueryHandle */

/** @param {SettingPlugin} owner */
export async function loadResourceSettings(owner, /** @type {any} */ layerRoot = null, generation = owner._settingsDialogGeneration) {
    const resources = owner.fullResources;
    const root = layerRoot ? owner.jquery(layerRoot) : owner.jquery(owner.document);
    const custom = resources.getMagnetSources(), tags = resources.getMagnetTagRules(), filters = resources.getMagnetFilterRules();
    const builtInOverrides = resources.getBuiltInSources(), screenshot = resources.getScreenshotSettings(), cloud = resources.getCloudSettings();
    if (layerRoot && (!root[0]?.isConnected || generation !== owner._settingsDialogGeneration)) return;
    const magnetService = owner.getRuntimeService?.("magnet");
    const builtInCatalog = typeof resources.getResolvedBuiltInSources === "function"
        ? resources.getResolvedBuiltInSources({ includeNative: true })
        : [...BUILT_IN_NATIVE_MAGNET_SOURCES, ...BUILT_IN_EXTERNAL_MAGNET_SOURCES].map((source) => ({
            ...source,
            ...(builtInOverrides.find((item) => item.id === source.id) || {}),
        }));
    const extraBuiltIn = (magnetService?.getBuiltInSources?.() || [])
        .filter((/** @type {ResourceRecord} */ source) => source?.id && !builtInCatalog.some((/** @type {ResourceRecord} */ item) => item.id === source.id))
        .map((/** @type {ResourceRecord} */ source) => ({ ...source, ...(builtInOverrides.find((item) => item.id === source.id) || {}) }));
    owner.resourceState = { custom, tags, filters, builtIn: [...builtInCatalog, ...extraBuiltIn], screenshot: { mode: String(screenshot.mode), providers: BUILT_IN_SCREENSHOT_SOURCES.map((source => { const merged = { ...source, ...(screenshot.providers.find((item => item.id === source.id)) || {}) }; return false === source.implemented ? { ...merged, enabled: false } : merged; })) } };
    owner.renderResourceSettings(root);
    owner.renderCloudSettings(root, cloud);
    root.find("#resource-sources-panel").off("change.jhsResource", 'input[name="screenshotMode"]').on("change.jhsResource", 'input[name="screenshotMode"]', ((/** @type {JQueryInputEvent} */ event) => {
        const previous = owner.resourceState.screenshot.mode;
        owner.resourceState.screenshot.mode = event.currentTarget.value;
        void resources.saveScreenshotMode(owner.resourceState.screenshot.mode).catch((error) => {
            owner.resourceState.screenshot.mode = previous;
            root.find(`input[name="screenshotMode"][value="${previous}"]`).prop("checked", true);
            owner.logger.error("截图模式保存失败", error), owner.notifications.error("截图模式保存失败，已恢复");
        });
    }));
    root.find("#add-custom-magnet-source").off("click.jhsResource").on("click.jhsResource", (() => owner.openSourceDialog(null, root)));
    root.find("#add-magnet-tag-rule").off("click.jhsResource").on("click.jhsResource", (() => owner.openRuleDialog("tag", null, root)));
    root.find("#add-magnet-filter-rule").off("click.jhsResource").on("click.jhsResource", (() => owner.openRuleDialog("filter", null, root)));
    root.find("#export-resource-config").off("click.jhsResource").on("click.jhsResource", (async () => {
        const text = JSON.stringify(resources.exportConfig(), null, 2);
        root.find("#advanced-resource-json").val(text).removeAttr("aria-invalid");
        root.data("jhsSettingsDraft")?.commitPending("#advanced-resource-json", text);
    }));
    root.find("#import-resource-config").off("click.jhsResource").on("click.jhsResource", async (/** @type {JQueryEvent} */ event) => {
        const release = acquireButtonBusy(event.currentTarget);
        if (!release) return;
        const field = root.find("#advanced-resource-json"), isCurrent = () => root[0]?.isConnected && generation === owner._settingsDialogGeneration;
        try {
            const submitted = String(field.val() || "");
            await resources.importConfig(submitted);
            if (!isCurrent()) return;
            field.removeAttr("aria-invalid");
            root.data("jhsSettingsDraft")?.commitPending("#advanced-resource-json", submitted);
            await owner.loadResourceSettings(root, generation);
            if (isCurrent()) owner.notifications.ok("资源配置已导入草稿，请在页底保存设置");
        } catch (error) {
            if (!isCurrent()) return;
            field.attr("aria-invalid", "true").trigger("focus");
            owner.logger.error("资源设置导入失败", error);
            owner.notifications.error(error instanceof TypeError || error instanceof JhsError ? error.message : "资源配置导入失败，请重试");
        } finally { release(); }
    });
    root.find("#car-number-import,#car-number-import-status").off("input.jhsResource change.jhsResource").on("input.jhsResource change.jhsResource", (() => {
        owner.pendingCarImport = null;
        owner._carImportRevision++;
        const result = root.find("#car-number-import-preview");
        if (!result.prop("hidden")) root.find("#car-number-import-help").text("内容已修改，请重新解析");
        result.empty().prop("hidden", true);
        root.find("#confirm-car-number-import").prop("disabled", true).text("导入记录");
    }));
    root.find("#check-one-one-five-login").off("click.jhsResource").on("click.jhsResource", (() => owner.checkOneOneFiveLogin(root, { auto: false, force: true })));
    if (root.data("jhsActiveSettingGroup") === "cloud-panel") syncOneOneFiveLoginState(owner, root, { autoProbe: true });
}

const ONE115_BADGE_STATES = Object.freeze({
    authenticated: { text: "已登录", modifier: "jhs-badge--success" },
    expired: { text: "登录已失效", modifier: "jhs-badge--danger" },
    unauthenticated: { text: "未登录", modifier: "jhs-badge--danger" },
    checking: { text: "检测中", modifier: "jhs-badge--accent" },
    error: { text: "检测失败", modifier: "jhs-badge--danger" },
    unknown: { text: "未知", modifier: "jhs-badge--neutral" },
});

/** @param {JQueryHandle} badge @param {keyof typeof ONE115_BADGE_STATES} state */
function applyOneOneFiveBadgeState(badge, state) {
    if (!badge?.length) return;
    const config = ONE115_BADGE_STATES[state] || ONE115_BADGE_STATES.unknown;
    badge.attr("class", `jhs-badge ${config.modifier}`).text(config.text);
}

/** Synchronize the 115 login state badge from in-memory service state and optionally start a single-flight probe.
 * @param {SettingPlugin} owner
 * @param {JQueryHandle} [root]
 * @param {{autoProbe?: boolean}} [options]
 */
export function syncOneOneFiveLoginState(owner, root = owner.jquery(owner.document), options = {}) {
    const targetRoot = root ? owner.jquery(root) : owner.jquery(owner.document);
    const badge = targetRoot.find("#one-one-five-state");
    if (!badge.length) return null;
    const known = owner.one115Match?.getKnownAuthState?.() ?? { status: "unknown", accountId: "" };
    const status = known?.status === "authenticated" || known?.status === "expired" ? known.status : "unknown";
    if (!owner._cloudLoginScope) applyOneOneFiveBadgeState(badge, status);
    if (options.autoProbe === true && status === "unknown" && !owner._cloudLoginScope) {
        void owner.checkOneOneFiveLogin(targetRoot, { auto: true, force: false });
    }
    return known;
}

const PICKER_AUTH_ERROR_CODES = new Set(["AUTH_REQUIRED", "LOGIN_REQUIRED", "TOKEN_EXPIRED", "TOKEN_MISSING"]);
const PICKER_CID_PATTERN = /^\d+$/;

/** @param {unknown} error */
function getPickerErrorCode(error) {
    return error && typeof error === "object" && "code" in error
        ? String(/** @type {Record<string, any>} */ (error).code || "")
        : "";
}

/** Resolve a live-verified 115 accountId for folder picking and pin isolation.
 * @param {SettingPlugin} owner
 * @param {any} offline
 * @param {LifecycleScope | undefined} scope
 * @returns {Promise<string>}
 */
async function resolvePickerAccountId(owner, offline, scope) {
    try {
        if (typeof owner.one115Match?.probeAccountStatus === "function") {
            const probed = await owner.one115Match.probeAccountStatus({ scope, force: true });
            const accountId = String(probed?.accountId || "").trim();
            if (!probed?.authenticated || !accountId) {
                throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录", { source: "settings" });
            }
            return accountId;
        }
        if (typeof offline.checkAccount === "function") {
            const checked = await offline.checkAccount("one115", { scope, force: true });
            const accountId = String(checked?.accountId || "").trim();
            if (!checked?.authenticated || !accountId) {
                throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录", { source: "settings" });
            }
            return accountId;
        }
        if (typeof offline.getAccountIdentity === "function") {
            const identity = await offline.getAccountIdentity("one115", { scope });
            const accountId = String(identity?.accountId || "").trim();
            if (!accountId) {
                throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录", { source: "settings" });
            }
            return accountId;
        }
    } catch (error) {
        if (isAbortError(error)) throw error;
        const code = getPickerErrorCode(error);
        if (code === "SUBMISSION_ACCOUNT_CHANGED") {
            throw Object.assign(new Error("115 账号已切换，请重新检测登录后再试"), { code: "SUBMISSION_ACCOUNT_CHANGED", source: "settings", cause: error });
        }
        if (PICKER_AUTH_ERROR_CODES.has(code)) {
            throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录", { source: "settings", cause: error });
        }
        throw error;
    }
    throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录", { source: "settings" });
}

/** Read-only path lookup for initial picker folder (never creates folders, falls back to root "0").
 * @param {any} offline
 * @param {string} currentPath
 * @param {string} accountId
 * @param {LifecycleScope | undefined} scope
 * @returns {Promise<string>}
 */
async function resolvePickerInitialCid(offline, currentPath, accountId, scope) {
    const trimmed = typeof currentPath === "string" ? currentPath.trim() : "";
    if (!trimmed || trimmed === "/" || typeof offline.ensureFolderPath !== "function") return "0";
    try {
        const resolved = await offline.ensureFolderPath("one115", trimmed, { create: false, expectedAccountId: accountId, scope });
        const folderId = resolved?.folderId == null ? "" : String(resolved.folderId).trim();
        return resolved?.exists === true && PICKER_CID_PATTERN.test(folderId) ? folderId : "0";
    } catch (error) {
        if (isAbortError(error)) throw error;
        const code = getPickerErrorCode(error);
        if (code === "SUBMISSION_ACCOUNT_CHANGED" || PICKER_AUTH_ERROR_CODES.has(code)) throw error;
        return "0";
    }
}

/** Open the shared 115 folder picker for actor subdialog path inputs.
 * @param {SettingPlugin} owner
 * @param {Document} doc
 * @param {{ field: "oneOneFiveActorFolderRoot" | "oneOneFiveActorCustomDir", currentPath: string, trigger: HTMLButtonElement }} context
 */
async function openActorFolderPicker(owner, doc, { field, currentPath, trigger }) {
    const offline = owner.getRuntimeService?.("offline");
    const dialog = owner.getRuntimeService?.("dialog");
    const activeScope = owner._settingsDialog?.scope || undefined;
    if (!offline || typeof offline.listDirectory !== "function") {
        throw new JhsError("UNSUPPORTED", "115 服务暂不可用，请稍后重试", { source: "settings" });
    }
    if (!dialog || typeof dialog.open !== "function" || typeof dialog.close !== "function") {
        throw new JhsError("UNSUPPORTED", "目录选择器暂不可用", { source: "settings" });
    }
    let accountId;
    let initialCid;
    try {
        accountId = await resolvePickerAccountId(owner, offline, activeScope);
        if (activeScope?.disposed || !trigger?.isConnected) return null;
        initialCid = await resolvePickerInitialCid(offline, currentPath, accountId, activeScope);
        if (activeScope?.disposed || !trigger?.isConnected) return null;
    } catch (error) {
        if (isAbortError(error) || activeScope?.disposed) return null;
        throw error;
    }
    return open115FolderPicker({
        document: doc,
        dialog,
        ui: owner.utils,
        jquery: owner.jquery,
        offline,
        folderPins: owner.folderPins ?? owner.getRuntimeService?.("folderPins") ?? null,
        accountId,
        title: field === "oneOneFiveActorCustomDir" ? "选择自定义目录" : "选择演员目录根路径",
        initialCid,
        allowPin: true,
        scope: activeScope,
        trigger,
    });
}

/** Render cloud controls from the canonical settings catalog and bind them to SettingsService. */
    /** @param {JQueryHandle} root @param {Record<string, any>} cloud
 * @param {SettingPlugin} owner
 */
export function renderCloudSettings(owner, root, cloud) {
    const host = root.find("#cloud-settings-catalog");
    if (!host.length) return;
    const doc = root[0]?.ownerDocument || owner.document;
    ensureOne15OrganizeSubdialogRegistered();
    ensureOne15ScrapeSubdialogRegistered();
    ensureOne15ActorSubdialogRegistered({
        pickFolder: (context) => openActorFolderPicker(owner, doc, context),
    });
    ensureOne15WebSubdialogRegistered();
    ensureOne115SubdialogStyles(doc, owner._settingsDialog?.scope);
    const registry = owner.getRuntimeService("settingsRegistry"), settings = owner.fullSettings;
    const descriptors = registry.list({ surfaces: [ "full" ] }).filter((/** @type {any} */ descriptor) => descriptor.section === "cloud");
    if (owner._cloudSettingBinding && host.find("[data-jhs-setting]").length) {
        owner._cloudSettingBinding.sync(settings.snapshot());
        root.data("jhsCloudValidationSync")?.();
        root.data("jhsOne115SubdialogRefresh")?.(settings.snapshot());
        syncOneOneFiveLoginState(owner, root, { autoProbe: false });
        return;
    }
    host.empty();
    const groups = new Map();
    for (const [key,title] of [["general","通用设置"],["123","123 云盘"],["115","115"]]) {
        const group = owner.jquery('<section class="jhs-setting-section jhs-cloud-section"></section>').attr("data-jhs-cloud-group", key);
        group.append(owner.jquery('<header class="jhs-setting-section__header"></header>').append(owner.jquery("<h4></h4>").text(title)));
        if (key === "115") group.append(owner.jquery('<div class="jhs-toolbar"></div>').append(owner.jquery("<span></span>").text("登录状态：").append(owner.jquery('<span id="one-one-five-state" class="jhs-badge jhs-badge--neutral" role="status"></span>')), '<button type="button" id="check-one-one-five-login" class="jhs-btn jhs-btn--secondary">检测登录</button>'));
        host.append(group); groups.set(key,group);
    }
    const one115Grid = owner.jquery('<div class="jhs-cloud-115-grid"></div>');
    groups.get("115").append(one115Grid);
    /** @type {Array<() => void>} */
    const validators = [];
    const valueFor = (/** @type {string} */ key) => key === "offlineProviderMode" ? cloud.providerMode : key === "oneOneFiveConcurrency" ? cloud.concurrency : key === "oneOneFiveCacheMinutes" ? cloud.cacheMinutes : cloud[key];
    descriptors.forEach((/** @type {any} */ descriptor) => {
        const rendered = renderSettingRow(descriptor, { jquery: owner.jquery, deferred: true, value: valueFor(descriptor.key) });
        rendered.root.attr("id", descriptor.key);
        if (descriptor.key === "oneOneFiveOfflineFolderId") rendered.root.attr({ inputmode: "numeric", pattern: "[0-9]*" });
        if (descriptor.key === "oneOneFiveRenameTemplate") rendered.row.addClass("jhs-cloud-115-row--wide");
        if (["oneOneFiveOfflineFolderId", "oneOneFiveSubtitleDefaultDir"].includes(descriptor.key)) {
            const input = /** @type {HTMLInputElement | undefined} */ (rendered.root[0]);
            if (input) {
                const errorId = `jhs-cloud-error-${descriptor.key}`;
                const existingDescribedBy = input.getAttribute("aria-describedby") || "";
                input.setAttribute("aria-describedby", existingDescribedBy ? `${existingDescribedBy} ${errorId}` : errorId);
                const errorNode = doc.createElement("p");
                errorNode.id = errorId;
                errorNode.className = "jhs-cloud-field-error";
                errorNode.setAttribute("role", "alert");
                errorNode.hidden = true;
                rendered.row.append(errorNode);
                const validateField = () => {
                    try {
                        normalizeCloudSetting(descriptor.key, input.value);
                        input.setCustomValidity("");
                        input.removeAttribute("aria-invalid");
                        errorNode.textContent = "";
                        errorNode.hidden = true;
                    } catch (error) {
                        const message = error instanceof Error ? error.message : "设置格式无效";
                        input.setCustomValidity(message);
                        input.setAttribute("aria-invalid", "true");
                        errorNode.textContent = message;
                        errorNode.hidden = false;
                    }
                };
                rendered.root.on("input.jhsCloudValidate change.jhsCloudValidate", validateField);
                validateField();
                validators.push(validateField);
            }
        }
        const target = descriptor.key === "offlineProviderMode" ? groups.get("general") : descriptor.key === "enable123Offline" ? groups.get("123") : one115Grid;
        target.append(rendered.row);
    });
    root.data("jhsCloudValidationSync", () => validators.forEach(fn => fn()));
    const subdialogEntries = root.data("jhsOne115SubdialogEntries") || getRegisteredOne15SubdialogEntries();
    const subdialogHost = createOne115SubdialogEntriesHost({
        document: doc,
        entries: subdialogEntries,
        getSnapshot: () => settings.snapshot(),
        scope: owner._settingsDialog?.scope || null,
        onOpenEntry: (entry, trigger) => {
            const opener = root.data("jhsOne115SubdialogOpener");
            if (typeof opener === "function") return opener(entry, trigger);
            return openOne115Subdialog({
                document: doc,
                dialog: owner.getRuntimeService("dialog"),
                ui: owner.utils,
                jquery: owner.jquery,
                parentScope: owner._settingsDialog?.scope || null,
                session: settings,
                title: entry.dialogTitle || entry.title,
                trigger,
                keys: entry.keys,
                renderBody: entry.renderBody,
                validate: entry.validate,
                onApplied: () => {
                    root.data("jhsSettingsDraft")?.refresh();
                    owner._cloudSettingBinding?.sync(settings.snapshot());
                    root.data("jhsCloudValidationSync")?.();
                    subdialogHost.sync(settings.snapshot());
                },
            });
        },
    });
    root.data("jhsOne115SubdialogRefresh", subdialogHost.sync);
    groups.get("115").append(subdialogHost.root);
    owner._cloudSettingBinding = bindSettingRows(host, descriptors, { settings, onWriteError: () => owner.notifications.error("设置保存失败，已恢复原设置") });
    host.find("#check-one-one-five-login").on("click.jhsResource", () => owner.checkOneOneFiveLogin(root, { auto: false, force: true }));
    syncOneOneFiveLoginState(owner, root, { autoProbe: false });
}

/** @type {Map<string, ResourceRecord>} */
const BUILT_IN_SOURCE_DEFAULTS = new Map(
    [...BUILT_IN_NATIVE_MAGNET_SOURCES, ...BUILT_IN_EXTERNAL_MAGNET_SOURCES].map((source) => [source.id, /** @type {ResourceRecord} */ (source)])
);

/** @param {ResourceRecord} source */
function resolveSourceDomain(source) {
    if (source.domain) return String(source.domain);
    const rawUrl = source.baseUrl || source.searchUrlTemplate;
    if (rawUrl) {
        try { return new URL(rawUrl).hostname; }
        catch { return "未配置域名"; }
    }
    return "未配置域名";
}

/** @param {ResourceRecord} source @param {boolean} custom @param {"magnet" | "screenshot"} kind */
function formatSourceMeta(source, custom, kind) {
    const defaultType = "magnet" === kind ? "磁力来源" : "截图来源";
    const defaults = !custom && "magnet" === kind ? BUILT_IN_SOURCE_DEFAULTS.get(source.id) : null;
    const isSlow = Boolean(source.slow ?? defaults?.slow);
    const parts = [source.type || defaultType, resolveSourceDomain(source)];
    if (custom) parts.push(`优先级 ${source.priority}`);
    else if ("magnet" === kind && isSlow) parts.push("多步抓取较慢");
    return parts.join(" · ");
}

/** Mount built-in external magnet mirror baseUrl editor and reset controls.
 * @param {{ owner: SettingPlugin, node: JQueryHandle, metaNode: JQueryHandle, source: ResourceRecord, resources: any, root: JQueryHandle, renderGeneration: number }} params
 */
function mountBuiltInMirrorControls({ owner, node, metaNode, source, resources, root, renderGeneration }) {
    const safeId = String(source.id || "source").replace(/[^a-zA-Z0-9_-]/g, "_");
    const inputId = `jhs-source-baseurl-${safeId}`;
    const errorId = `jhs-source-baseurl-error-${safeId}`;
    const defaults = BUILT_IN_SOURCE_DEFAULTS.get(source.id);
    const defaultBaseUrl = String(source.defaultBaseUrl || defaults?.defaultBaseUrl || defaults?.baseUrl || "");
    const initialBaseUrl = String(source.baseUrl || defaultBaseUrl);

    const mirrorRow = owner.jquery('<div class="jhs-setting-row jhs-setting-row--stacked jhs-source-mirror-row"></div>');
    const label = owner.jquery('<label class="jhs-setting-row__label"></label>').attr("for", inputId).text("镜像域名");
    const control = owner.jquery('<div class="jhs-setting-row__control"></div>');
    const baseUrlInput = owner.jquery('<input type="url" class="jhs-field jhs-source-baseurl">')
        .attr({ id: inputId, placeholder: defaultBaseUrl || "https://example.com", "aria-describedby": errorId })
        .val(initialBaseUrl);
    const saveBtn = owner.jquery('<button type="button" class="jhs-btn jhs-btn--secondary jhs-btn--sm jhs-source-baseurl-save">保存镜像</button>');
    const resetBtn = owner.jquery('<button type="button" class="jhs-btn jhs-btn--ghost jhs-btn--sm jhs-source-baseurl-reset">恢复默认</button>');
    const errorNode = owner.jquery('<p class="jhs-field-error jhs-source-baseurl-error" role="alert" hidden></p>').attr("id", errorId);

    control.append(baseUrlInput, saveBtn, resetBtn);
    mirrorRow.append(label, control, errorNode);
    node.append(mirrorRow);

    let mirrorBusy = false;
    const isActive = () => Boolean(node[0]?.isConnected && renderGeneration === owner._sourceRenderGeneration);
    const setBusy = (/** @type {boolean} */ busy) => {
        mirrorBusy = busy;
        saveBtn.prop("disabled", busy);
        resetBtn.prop("disabled", busy);
    };
    const showError = (/** @type {string} */ message) => {
        baseUrlInput.attr("aria-invalid", "true");
        errorNode.text(message).prop("hidden", false);
    };
    const clearError = () => {
        baseUrlInput.removeAttr("aria-invalid");
        errorNode.text("").prop("hidden", true);
    };
    const applyMirrorResult = (/** @type {any} */ updatedList, /** @type {string} */ fallbackUrl) => {
        const updated = Array.isArray(updatedList) ? updatedList.find((item) => item.id === source.id) : null;
        const nextBaseUrl = String(updated?.baseUrl || fallbackUrl || "");
        let nextDomain = String(updated?.domain || "");
        if (!nextDomain && nextBaseUrl) {
            try { nextDomain = new URL(nextBaseUrl).hostname; }
            catch { nextDomain = ""; }
        }
        source.baseUrl = nextBaseUrl;
        if (nextDomain) source.domain = nextDomain;
        baseUrlInput.val(nextBaseUrl);
        clearError();
        metaNode.text(formatSourceMeta(source, false, "magnet"));
        root.data("jhsSettingsDraft")?.refresh?.();
    };

    const persistBaseUrl = async (/** @type {unknown} */ rawValue) => {
        if (mirrorBusy || typeof resources?.saveBuiltInSourceBaseUrl !== "function") return;
        const raw = String(rawValue ?? "").trim();
        if (raw === String(source.baseUrl || "") && errorNode.prop("hidden")) return;
        setBusy(true);
        try {
            const updatedList = await resources.saveBuiltInSourceBaseUrl(source.id, raw);
            if (!isActive()) return;
            applyMirrorResult(updatedList, defaultBaseUrl);
        } catch (error) {
            if (!isActive()) return;
            const message = error instanceof Error && error.message ? error.message : "镜像域名无效，请使用公网 HTTPS 地址";
            showError(message);
            owner.logger?.warn?.("保存内置源镜像地址失败", error);
            owner.notifications?.error?.(message);
        } finally {
            if (isActive()) setBusy(false);
        }
    };

    const resetBaseUrl = async () => {
        if (mirrorBusy || typeof resources?.resetBuiltInSourceBaseUrl !== "function") return;
        setBusy(true);
        try {
            const updatedList = await resources.resetBuiltInSourceBaseUrl(source.id);
            if (!isActive()) return;
            applyMirrorResult(updatedList, defaultBaseUrl);
        } catch (error) {
            if (!isActive()) return;
            const message = error instanceof Error && error.message ? error.message : "恢复默认镜像失败";
            showError(message);
            owner.logger?.warn?.("恢复内置源默认镜像失败", error);
            owner.notifications?.error?.(message);
        } finally {
            if (isActive()) setBusy(false);
        }
    };

    baseUrlInput.on("input", () => {
        if (!errorNode.prop("hidden")) clearError();
    });
    baseUrlInput.on("keydown", (/** @type {JQueryEvent} */ event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            void persistBaseUrl(baseUrlInput.val());
        }
    });
    baseUrlInput.on("change", () => { void persistBaseUrl(baseUrlInput.val()); });
    saveBtn.on("click", () => { void persistBaseUrl(baseUrlInput.val()); });
    resetBtn.on("click", () => { void resetBaseUrl(); });
}

/** @param {SettingPlugin} owner */
export function renderResourceSettings(owner, root = owner.jquery(owner.document)) {
    if (!root[0]?.isConnected || root.data("jhsSettingsGeneration") != null && root.data("jhsSettingsGeneration") !== owner._settingsDialogGeneration) return;
    const resources = owner.fullResources;
    owner.cancelResourceTests();
    const renderGeneration = ++owner._sourceRenderGeneration;
    const card = (/** @type {ResourceRecord} */ source, /** @type {boolean} */ custom, /** @type {"magnet" | "screenshot"} */ kind) => {
        const node = owner.jquery('<article class="jhs-card jhs-resource-card"></article>');
        if (source.id) node.attr("data-source-id", String(source.id));
        const defaults = !custom && "magnet" === kind ? BUILT_IN_SOURCE_DEFAULTS.get(source.id) : null;
        const defaultEnabled = defaults ? defaults.enabled !== false : source.enabled !== false;
        const isSlow = !custom && "magnet" === kind && Boolean(source.slow ?? defaults?.slow);
        const titleBox = owner.jquery("<div></div>").append(owner.jquery("<strong></strong>").text(source.name));
        if (source.experimental) titleBox.append('<span class="jhs-badge">实验性</span>');
        if (!custom && "magnet" === kind) {
            titleBox.append(owner.jquery('<span class="jhs-badge jhs-badge--neutral"></span>').text(defaultEnabled ? "默认开启" : "默认关闭"));
            if (isSlow) titleBox.append('<span class="jhs-badge jhs-badge--watch">慢源</span>');
        }
        const metaNode = owner.jquery('<small class="jhs-source-meta"></small>').text(formatSourceMeta(source, custom, kind));
        titleBox.append(metaNode);
        node.append(owner.jquery('<div class="jhs-setting-row jhs-setting-row--action"></div>').append(titleBox, owner.jquery('<input type="checkbox" class="jhs-switch jhs-source-toggle" role="switch">').prop("checked", source.enabled)));
        const actions = owner.jquery('<div class="jhs-toolbar"></div>');
        if (source.implemented !== false && source.testMode !== "host-page" && Boolean(source.testUrl || source.baseUrl || source.searchUrlTemplate)) {
            actions.append('<button type="button" class="jhs-btn jhs-btn--secondary jhs-source-test">测试</button>');
        }
        if (custom) actions.append('<button type="button" class="jhs-btn jhs-btn--secondary jhs-source-edit">编辑</button><button type="button" class="jhs-btn jhs-btn--danger-soft jhs-source-delete">删除</button>');
        if (!custom && source.implemented !== false) {
            const priority = owner.jquery('<input type="number" class="jhs-field jhs-source-priority" min="1" step="1">')
                .val(source.priority).attr("aria-label", "优先级 " + source.name);
            actions.prepend(owner.jquery('<label class="jhs-source-priority-label"></label>').text("优先级").append(priority));
            priority.on("change", async () => {
                const value = Number(priority.val());
                if (!Number.isSafeInteger(value) || value < 1) { priority.val(source.priority); return; }
                try {
                    await resources.updateArray(kind === "screenshot" ? "screenshotProviders" : "magnetBuiltInSources", (list) => {
                        const found = list.find(item => item.id === source.id);
                        if (found) found.priority = value;
                        else list.push({ id: source.id, priority: value });
                        return list;
                    });
                    source.priority = value;
                } catch (error) {
                    priority.val(source.priority);
                    owner.logger.error("保存来源优先级失败", error);
                    owner.notifications.error("优先级保存失败");
                }
            });
        }
        const row = node.children(".jhs-setting-row"), toggle = row.children("input").attr("aria-label", `启用 ${source.name}`);
        actions.prepend(toggle).addClass("jhs-setting-row__control"); row.append(actions);
        node.on("change", ".jhs-source-toggle", async (/** @type {JQueryInputEvent} */ event) => {
            const previous = !event.currentTarget.checked;
            source.enabled = event.currentTarget.checked;
            try {
                if ("screenshot" === kind) {
                    await resources.updateArray("screenshotProviders", (list) => {
                        const found = list.find((item => item.id === source.id));
                        if (found) found.enabled = source.enabled;
                        else list.push({ id: source.id, enabled: source.enabled });
                        return list;
                    });
                } else if (custom) {
                    await resources.updateArray("customMagnetSources", (list) => {
                        const found = list.find((item => item.id === source.id));
                        if (found) found.enabled = source.enabled;
                        return list;
                    });
                } else {
                    await resources.updateArray("magnetBuiltInSources", (list) => {
                        const found = list.find((item => item.id === source.id));
                        if (found) found.enabled = source.enabled;
                        else list.push({ id: source.id, enabled: source.enabled });
                        return list;
                    });
                }
            } catch (error) {
                source.enabled = previous;
                owner.jquery(event.currentTarget).prop("checked", previous);
                owner.logger.error("来源设置保存失败", error), owner.notifications.error("来源设置保存失败，已恢复");
            }
        });
        node.on("click", ".jhs-source-test", (/** @type {JQueryEvent} */ event) => {
            const draftBaseUrl = !custom && "magnet" === kind ? String(node.find(".jhs-source-baseurl").val() || "").trim() : "";
            const testConfig = draftBaseUrl ? { ...source, baseUrl: draftBaseUrl } : source;
            const url = source.testMode === "host-page" ? null : source.testUrl || testConfig.baseUrl || source.searchUrlTemplate?.replace("{keyword}", "test");
            void owner.testSource(event.currentTarget, url, { custom, kind, source: testConfig, renderGeneration, ...(draftBaseUrl ? { baseUrl: draftBaseUrl } : {}) });
        });
        if (!custom && "magnet" === kind && source.testMode !== "host-page") {
            mountBuiltInMirrorControls({ owner, node, metaNode, source, resources, root, renderGeneration });
        }
        custom && node.on("click", ".jhs-source-edit", (() => owner.openSourceDialog(source, root))).on("click", ".jhs-source-delete", ((/** @type {JQueryEvent} */ event) => owner.utils.q(event, `删除来源“${escapeHtml(source.name)}”？`, (async () => {
            try {
                await resources.updateArray("customMagnetSources", (list) => list.filter((item => item.id !== source.id)));
                const custom = resources.getMagnetSources();
                if (root && (!owner.jquery(root)[0]?.isConnected || resources !== owner.fullResources)) return;
                owner.resourceState.custom = custom;
                owner.renderResourceSettings(root);
            } catch (error) { owner.logger?.error?.("资源设置操作失败", error), owner.notifications.error(error instanceof TypeError || error instanceof JhsError ? error.message : "资源设置保存失败，请重试"); }
        }), null, { confirmText: "删除", cancelText: "取消", tone: "danger" })));
        return node;
    };
    root.find("#builtin-magnet-source-list").empty().append(owner.resourceState.builtIn.map((source => card(source, false, "magnet"))));
    root.find("#custom-magnet-source-list").empty().append(owner.resourceState.custom.length ? owner.resourceState.custom.map((source => card(source, true, "magnet"))) : '<p class="jhs-setting-help">暂无自定义来源</p>');
    root.find("#screenshot-source-list").empty().append(owner.resourceState.screenshot.providers.map((source => card(source, false, "screenshot"))));
    owner.resourceState.screenshot.providers.forEach(((source, index) => {
        if (false === source.implemented) root.find("#screenshot-source-list .jhs-resource-card").eq(index).find(".jhs-source-toggle").prop("disabled", true).end().find("strong").after('<span class="jhs-badge">未实现</span>').end().find(".jhs-source-test").remove();
    }));
    root.find(`input[name="screenshotMode"][value="${owner.resourceState.screenshot.mode}"]`).prop("checked", true);
    owner.renderRules("tag", root);
    owner.renderRules("filter", root);
}

/** @param {SettingPlugin} owner */
export function renderRules(owner, /** @type {"tag" | "filter"} */ kind, root = owner.jquery(owner.document)) {
    const resources = owner.fullResources;
    const list = "tag" === kind ? owner.resourceState.tags : owner.resourceState.filters, host = root.find("#magnet-" + kind + "-rule-list").empty();
    if (!list.length) host.append('<p class="jhs-setting-help">暂无规则</p>');
    list.forEach((rule => {
        const node = owner.jquery('<article class="jhs-card jhs-record-card"></article>').append(owner.jquery("<strong></strong>").text(rule.name), owner.jquery("<p></p>").text(`${"regex" === rule.type ? "正则" : "包含"}：${rule.pattern}${"tag" === kind ? ` · 权重 ${Number(rule.weight) >= 0 ? "+" : ""}${rule.weight || 0}` : ` · ${"hide" === rule.action ? "隐藏" : `降权 ${rule.penalty || -20}`}`}`), '<div class="jhs-toolbar"><button type="button" class="jhs-btn jhs-btn--secondary jhs-rule-edit">编辑</button><button type="button" class="jhs-btn jhs-btn--danger-soft jhs-rule-delete">删除</button></div>');
        node.on("click", ".jhs-rule-edit", (() => owner.openRuleDialog(kind, rule, root))).on("click", ".jhs-rule-delete", ((/** @type {JQueryEvent} */ event) => owner.utils.q(event, `删除规则“${escapeHtml(rule.name)}”？`, (async () => {
            try {
                await resources.updateArray("tag" === kind ? "magnetTagRules" : "magnetFilterRules", (list) => list.filter((item => item.id !== rule.id)));
                const rules = await resources.getArray("tag" === kind ? "magnetTagRules" : "magnetFilterRules");
                if (root && (!owner.jquery(root)[0]?.isConnected || resources !== owner.fullResources)) return;
                owner.resourceState["tag" === kind ? "tags" : "filters"] = rules;
                owner.renderRules(kind, root);
            } catch (error) { owner.logger?.error?.("资源设置操作失败", error), owner.notifications.error(error instanceof TypeError || error instanceof JhsError ? error.message : "资源设置保存失败，请重试"); }
        }), null, { confirmText: "删除", cancelText: "取消", tone: "danger" })));
        host.append(node);
    }));
}

/** @param {SettingPlugin} owner */
export function openSourceDialog(owner, /** @type {ResourceRecord | null} */ existing = null, /** @type {any} */ root = null) {
    const resources = owner.fullResources;
    const dialog = owner.getRuntimeService("dialog"), fields = ["rowSelector","titleSelector","magnetSelector","sizeSelector","dateSelector","seedersSelector","leechersSelector","resultsPath","titlePath","magnetPath","hashPath","sizePath","datePath","seedersPath"];
    const fieldLabels = { rowSelector: "结果行选择器", titleSelector: "标题选择器", magnetSelector: "磁力选择器", sizeSelector: "大小选择器", dateSelector: "日期选择器", seedersSelector: "做种数选择器", leechersSelector: "下载数选择器", resultsPath: "结果列表路径", titlePath: "标题字段路径", magnetPath: "磁力字段路径", hashPath: "哈希字段路径", sizePath: "大小字段路径", datePath: "日期字段路径", seedersPath: "做种数字段路径" };
    const content = owner.jquery(`<div class="jhs-setting-section jhs-resource-form jhs-scrollbar"><label>名称<input name="name" class="jhs-field"></label><label>开启<input name="enabled" type="checkbox" class="jhs-switch" role="switch"></label><label>优先级<input name="priority" type="number" class="jhs-field" min="1"></label><label>搜索地址模板<input name="searchUrlTemplate" class="jhs-field"></label><label>原网页地址模板<input name="targetUrlTemplate" class="jhs-field"></label><label>解析类型<select name="parserType" class="jhs-select-source"><option value="magnet-links">自动寻找磁力链接</option><option value="torrent-table">表格或列表页面</option><option value="json">${PRODUCT_NAMES.json} 接口</option></select></label><div class="jhs-parser-fields"></div></div>`);
    const renderFields = () => {
        const type = content.find('[name="parserType"]').val(), names = "torrent-table" === type ? fields.slice(0, 7) : "json" === type ? fields.slice(7) : [];
        content.find(".jhs-parser-fields").html(names.map((name => `<label>${fieldLabels[/** @type {keyof typeof fieldLabels} */ (name)]}<input name="${name}" class="jhs-field"></label>`)).join(""));
        names.forEach((name => content.find(`[name="${name}"]`).val(existing?.[name] || "")));
        enhanceSettingRows(content[0]);
        JhsSelect.enhance(content);
    };
    Object.entries(existing || { enabled: true, priority: 100, parserType: "magnet-links" }).forEach(([key, value]) => {
        const input = content.find(`[name="${key}"]`);
        "checkbox" === input.attr("type") ? input.prop("checked", value) : input.val(value);
    });
    content.on("change", '[name="parserType"]', renderFields), renderFields(), content.appendTo("body").hide();
    let saving = false;
    /** @type {(() => void) | undefined} */ let releaseOwner;
    const editorId = dialog.open({ type: 1, title: existing ? "编辑自定义磁力源" : "添加自定义磁力源", content, skin: "jhs-confirm-actions", ui: { size: "md", body: "scroll", canShadeClose: () => !saving }, btn: ["取消", "保存"], success: () => content.show(), end: () => { releaseOwner?.(); content.remove(); }, btn2: async (/** @type {number} */ index) => {
        if (saving || root && !owner.jquery(root)[0]?.isConnected) return;
        saving = true;
        try {
            const form = Object.fromEntries(Array.from(content.find("input,select"), element => [element.name, "checkbox" === element.type ? element.checked : element.value]));
            const source = buildCustomMagnetSource(form, existing);
            await resources.updateArray("customMagnetSources", (list) => {
                const target = existing ? list.findIndex((item => item.id === existing.id)) : -1;
                if (target >= 0) list.splice(target, 1, source);
                else list.push(source);
                return list;
            });
            const custom = resources.getMagnetSources();
                if (root && (!owner.jquery(root)[0]?.isConnected || resources !== owner.fullResources)) return;
                owner.resourceState.custom = custom;
            dialog.close(index), root && owner.renderResourceSettings(root);
        } catch (error) { owner.logger?.error?.("资源设置操作失败", error), owner.notifications.error(error instanceof TypeError || error instanceof JhsError ? error.message : "资源设置保存失败，请重试"); }
        finally { saving = false; }
    } });
    releaseOwner = owner._settingsDialog?.scope.addCleanup(() => dialog.close(editorId));
}

/** @param {SettingPlugin} owner */
export function openRuleDialog(owner, /** @type {"tag" | "filter"} */ kind, /** @type {ResourceRecord | null} */ existing = null, /** @type {any} */ root = null) {
    const resources = owner.fullResources;
    const dialog = owner.getRuntimeService("dialog"), isTag = "tag" === kind;
    const content = owner.jquery(`<div class="jhs-setting-section jhs-resource-form jhs-rule-form jhs-scrollbar"><label>名称<input name="name" class="jhs-field"></label>${isTag ? "" : '<label>匹配范围<select name="target" class="jhs-select-source"><option value="title">标题</option><option value="file">文件名</option></select></label>'}<label>匹配方式<select name="type" class="jhs-select-source"><option value="contains">包含</option><option value="regex">正则</option></select></label><label>匹配内容<input name="pattern" class="jhs-field"></label>${isTag ? '<label>权重<input name="weight" type="number" class="jhs-field"></label>' : '<label>动作<select name="action" class="jhs-select-source"><option value="hide">隐藏</option><option value="penalty">降权</option></select></label><label>降权分数<input name="penalty" type="number" class="jhs-field"></label>'}<label>开启<input name="enabled" type="checkbox" class="jhs-switch" role="switch"></label></div>`);
    Object.entries(existing || { enabled: true, type: "contains", weight: 0, action: "hide", penalty: -20 }).forEach(([key, value]) => {
        const input = content.find(`[name="${key}"]`);
        "checkbox" === input.attr("type") ? input.prop("checked", value) : input.val(value);
    });
    enhanceSettingRows(content[0]);
    if (!isTag) {
        const action = content.find('[name="action"]'), penalty = content.find('[name="penalty"]');
        const syncPenalty = () => {
            const visible = action.val() === "penalty";
            penalty.closest(".jhs-setting-row").prop("hidden", !visible);
            penalty.prop("disabled", !visible);
        };
        action.on("change.jhsRule", syncPenalty);
        syncPenalty();
    }
    JhsSelect.enhance(content);
    content.appendTo("body").hide();
    let saving = false;
    /** @type {(() => void) | undefined} */ let releaseOwner;
    const editorId = dialog.open({ type: 1, title: `${existing ? "编辑" : "新建"}${isTag ? "标签" : "过滤"}规则`, content, skin: "jhs-confirm-actions", ui: { size: "sm", body: "scroll", canShadeClose: () => !saving }, btn: ["取消", "保存"], success: () => content.show(), end: () => { releaseOwner?.(); content.remove(); }, btn2: async (/** @type {number} */ index) => {
        if (saving || root && !owner.jquery(root)[0]?.isConnected) return;
        saving = true;
        try {
            const rule = Object.fromEntries(Array.from(content.find("input,select"), element => [element.name, "checkbox" === element.type ? element.checked : element.value]));
            rule.id = existing?.id || `rule-${Date.now()}`;
            if (isTag) rule.weight = Number(rule.weight);
            else rule.penalty = Number(rule.penalty);
            validateRule(rule);
            await resources.updateArray(isTag ? "magnetTagRules" : "magnetFilterRules", (list) => {
                const target = existing ? list.findIndex((item => item.id === existing.id)) : -1;
                if (target >= 0) list.splice(target, 1, rule);
                else list.push(rule);
                return list;
            });
            const rules = await resources.getArray(isTag ? "magnetTagRules" : "magnetFilterRules");
            if (root && (!owner.jquery(root)[0]?.isConnected || resources !== owner.fullResources)) return;
            owner.resourceState[isTag ? "tags" : "filters"] = rules;
            dialog.close(index), root && owner.renderRules(kind, root);
        } catch (error) { owner.logger?.error?.("资源设置操作失败", error), owner.notifications.error(error instanceof TypeError || error instanceof JhsError ? error.message : "资源设置保存失败，请重试"); }
        finally { saving = false; }
    } });
    releaseOwner = owner._settingsDialog?.scope.addCleanup(() => dialog.close(editorId));
}

/** @param {SettingPlugin} owner @param {JQueryHandle} [root] @param {{auto?: boolean, force?: boolean}} [options] */
export async function checkOneOneFiveLogin(owner, root = owner.jquery(owner.document), options = {}) {
    const auto = options?.auto === true;
    const force = options?.force !== undefined ? Boolean(options.force) : !auto;
    const targetRoot = root ? owner.jquery(root) : owner.jquery(owner.document);
    const button = targetRoot.find("#check-one-one-five-login");
    if (!button.length || button.prop("disabled") || owner._cloudLoginScope) return null;
    const generation = owner._settingsDialogGeneration;
    const scope = new LifecycleScope(`settings-cloud-login-${generation}`);
    let releaseParent;
    let releaseDialog;
    let settled = false;
    owner._cloudLoginScope = scope;
    button.prop("disabled", true);
    const isCurrent = () => !scope.disposed && generation === owner._settingsDialogGeneration && !owner._settingsDialog?.scope?.disposed && Boolean(button[0]?.isConnected);
    const badge = targetRoot.find("#one-one-five-state");
    scope.addCleanup(() => {
        if (owner._cloudLoginScope === scope) owner._cloudLoginScope = null;
        const stillMounted = generation === owner._settingsDialogGeneration && !owner._settingsDialog?.scope?.disposed && Boolean(button[0]?.isConnected);
        if (stillMounted && !owner._cloudLoginScope) {
            button.prop("disabled", false);
            if (!settled) syncOneOneFiveLoginState(owner, targetRoot, { autoProbe: false });
        }
    });
    applyOneOneFiveBadgeState(badge, "checking");
    try {
        releaseDialog = owner._settingsDialog?.scope?.addCleanup?.(() => scope.dispose());
        const rawParentScope = owner.getRuntimeService?.("scope")?.();
        const parentScope = rawParentScope && typeof rawParentScope.then === "function" ? await rawParentScope : rawParentScope;
        if (!isCurrent()) return null;
        releaseParent = parentScope?.addCleanup?.(() => scope.dispose());
        let result;
        if (typeof owner.one115Match?.probeAccountStatus === "function") {
            result = await owner.one115Match.probeAccountStatus({ scope, force });
        } else {
            const offline = owner.getRuntimeService?.("offline");
            if (typeof offline?.checkAccount !== "function") {
                throw new JhsError("UNSUPPORTED", "115 登录检测不可用", { source: "settings" });
            }
            result = await offline.checkAccount("one115", { scope });
        }
        if (!isCurrent()) return null;
        const authenticated = Boolean(result?.authenticated);
        const accountId = String(result?.accountId || "");
        settled = true;
        applyOneOneFiveBadgeState(badge, authenticated ? "authenticated" : "unauthenticated");
        try {
            await owner.events?.emit?.("one115.auth.updated", { authenticated, accountId });
        } catch (error) {
            owner.logger?.warn?.("115 登录态同步事件派发失败", error);
        }
        return { authenticated, accountId };
    } catch (error) {
        if (!isCurrent() || isAbortError(error)) return null;
        settled = true;
        if (auto) {
            const known = owner.one115Match?.getKnownAuthState?.() ?? { status: "unknown" };
            applyOneOneFiveBadgeState(badge, known.status === "authenticated" || known.status === "expired" ? known.status : "unknown");
            return null;
        }
        applyOneOneFiveBadgeState(badge, "error");
        owner.notifications?.error?.("115 登录状态检测失败，请稍后重试");
        return null;
    } finally {
        scope.dispose();
        releaseDialog?.();
        releaseParent?.();
    }
}

/** @param {SettingPlugin} owner */
export function cancelResourceTests(owner) {
    for (const scope of owner._resourceTestScopes) scope.dispose();
    owner._resourceTestScopes.clear();
}

/** Redact credentials, query strings, and control characters from source probe errors. @param {unknown} raw */
function sanitizeSourceTestMessage(raw) {
    const text = String(raw ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
    if (!text) return "";
    const redacted = text.replace(/https?:\/\/[^\s]+/gi, (match) => {
        try { return new URL(match).origin; }
        catch { return "[URL]"; }
    });
    return redacted.length > 100 ? `${redacted.slice(0, 97)}...` : redacted;
}

/** @param {Record<string, any>} result */
function formatMagnetProbeFailure(result) {
    const code = String(result?.errorCode || "").trim();
    const message = sanitizeSourceTestMessage(result?.error);
    const durationMs = Math.max(0, Math.round(Number(result?.durationMs) || 0));
    const displayCode = code === "HTTP_429" ? "HTTP 429" : code;
    let reason = message || displayCode || "探测失败";
    if (displayCode && displayCode !== "ERROR" && !reason.toUpperCase().includes(displayCode.toUpperCase())) {
        reason = `${displayCode} · ${reason}`;
    }
    return `${reason} · ${durationMs}ms`;
}

/** @param {JQueryHandle} badge @param {Record<string, any>} result */
function applyMagnetProbeBadge(badge, result) {
    const durationMs = Math.max(0, Math.round(Number(result?.durationMs) || 0));
    const itemCount = Number(result?.itemCount) || 0;
    if (result?.ok && itemCount > 0) {
        const status = Number(result.status) || 200;
        badge.attr("class", "jhs-badge jhs-badge--success jhs-source-test-state")
            .attr("data-test-state", "ok")
            .text(`正常（HTTP ${status} · 解析 ${itemCount} 条 · ${durationMs}ms）`);
        if (result.warning) badge.attr("title", sanitizeSourceTestMessage(result.warning));
        else badge.removeAttr("title");
        return;
    }
    if (result?.ok) {
        const warningText = sanitizeSourceTestMessage(result.warning) || "HTTP 200 连通，但解析到 0 条";
        badge.attr("class", "jhs-badge jhs-badge--watch jhs-source-test-state")
            .attr("data-test-state", "warning")
            .removeAttr("title")
            .text(`${warningText} · ${durationMs}ms`);
        return;
    }
    badge.attr("class", "jhs-badge jhs-badge--danger jhs-source-test-state")
        .attr("data-test-state", "error")
        .removeAttr("title")
        .text(formatMagnetProbeFailure(result));
}

/** @param {SettingPlugin} owner */
export async function testSource(owner, /** @type {any} */ button, /** @type {string | null} */ url, /** @type {{source?: ResourceRecord, renderGeneration?: number, custom?: boolean, kind?: "magnet" | "screenshot", baseUrl?: string}} */ options = {}) {
    const source = options.source;
    const isMagnetTarget = options.kind === "magnet"
        || Boolean(options.custom)
        || Boolean(source?.searchUrlTemplate)
        || Boolean(source?.id && BUILT_IN_SOURCE_DEFAULTS.has(source.id));
    const magnetService = isMagnetTarget ? owner.getRuntimeService?.("magnet") : null;
    const useMagnetProbe = Boolean(isMagnetTarget && typeof magnetService?.testSource === "function");

    if (source?.testMode === "host-page" || (!url && !useMagnetProbe)) {
        return owner.notifications.info(source?.testMode === "host-page" ? "此来源使用当前页面" : "请设置来源检测地址");
    }
    const node = owner.jquery(button);
    if (!node.length || node.prop("disabled") || node.attr("aria-busy") === "true") return;

    const generation = owner._settingsDialogGeneration, renderGeneration = options.renderGeneration ?? owner._sourceRenderGeneration;
    const badge = node.siblings(".jhs-source-test-state").length
        ? node.siblings(".jhs-source-test-state")
        : owner.jquery('<span class="jhs-badge jhs-source-test-state" role="status"></span>').insertAfter(node);

    const scope = new LifecycleScope(`settings-source-test-${source?.id || "unknown"}`);
    owner._resourceTestScopes.add(scope);
    const isCurrent = () => Boolean(node[0]?.isConnected && generation === owner._settingsDialogGeneration && renderGeneration === owner._sourceRenderGeneration && !scope.disposed);

    node.prop("disabled", true).attr("aria-busy", "true").text("测试中…");
    badge.attr("class", "jhs-badge jhs-badge--neutral jhs-source-test-state").removeAttr("data-test-state").removeAttr("title").text("检测中…");

    /** @type {(() => void) | undefined} */
    let releaseParentScope;
    try {
        const rawParentScope = owner.getRuntimeService?.("scope")?.();
        const parentScope = rawParentScope && typeof rawParentScope.then === "function" ? await rawParentScope : rawParentScope;
        if (!isCurrent()) return;
        releaseParentScope = parentScope?.addCleanup?.(() => scope.dispose());
        if (!isCurrent()) return;

        if (useMagnetProbe) {
            const probeBaseUrl = !options.custom ? String(options.baseUrl || source?.baseUrl || "").trim() : "";
            const probeConfig = options.custom
                ? source
                : (source ? { ...source, ...(probeBaseUrl ? { baseUrl: probeBaseUrl } : {}) } : String(url || ""));
            const probeOptions = {
                scope,
                ...(!options.custom && probeBaseUrl ? { baseUrl: probeBaseUrl } : {}),
            };
            const result = await magnetService.testSource(probeConfig, probeOptions);
            if (!isCurrent()) return;
            applyMagnetProbeBadge(badge, result);
            return;
        }

        const parsed = new URL(String(url));
        const response = await owner.getRuntimeService("http").request({
            providerId: `settings-source-${source?.id || "unknown"}`, method: "GET", url: parsed.href, responseType: "text", cacheScope: "none",
            urlPolicy: options.custom ? { trustClass: "custom-public" } : { trustClass: "builtin-public", hosts: [source?.domain || parsed.hostname] },
        }, scope);
        if (!isCurrent()) return;
        const status = Number(response?.status) || 0, body = response?.data ?? response?.responseText ?? "";
        badge.text(status ? `HTTP ${status} · ${body ? "已响应（未验证解析）" : "空响应"}` : body ? "已响应（未验证解析）" : "空响应");
    } catch (error) {
        if (!isCurrent() || isAbortError(error)) return;
        if (useMagnetProbe) {
            const message = error instanceof Error ? error.message : String(error ?? "探测失败");
            applyMagnetProbeBadge(badge, {
                ok: false,
                durationMs: 0,
                errorCode: String(/** @type {{code?: string}} */ (error)?.code || ""),
                error: message,
            });
            return;
        }
        const status = Number(/** @type {{details?: {status?: number}}} */ (error)?.details?.status ?? /** @type {{status?: number}} */ (error)?.status) || 0;
        badge.text(status === 404 || /** @type {{code?: string}} */ (error)?.code === "NOT_FOUND" ? "404" : status === 429 || /** @type {{code?: string}} */ (error)?.code === "RATE_LIMITED" ? "限流" : [401, 403].includes(status) || /** @type {{code?: string}} */ (error)?.code === "AUTH_REQUIRED" ? "需要授权" : /** @type {{code?: string}} */ (error)?.code === "TIMEOUT" ? "超时" : "请求失败");
    } finally {
        const restoreButton = isCurrent();
        owner._resourceTestScopes.delete(scope);
        releaseParentScope?.();
        scope.dispose();
        if (restoreButton) node.prop("disabled", false).removeAttr("aria-busy").text("测试");
    }
}
