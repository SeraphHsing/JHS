// @ts-check

import { defineFeature } from "../../contracts/manifests.js";
import { PORT, SERVICE } from "../../contracts/tokens.js";
import { parseBooleanSetting } from "../../core/feature-helpers.js";
import { JhsError, isAbortError } from "../../core/jhs-error.js";
import { LifecycleScope } from "../../core/lifecycle-scope.js";
import {
    ONE115_ACTOR_MAX_RESULTS_DEFAULT,
    normalizeCloudSetting,
} from "../../services/resource-settings-service.js";
import { open115FolderPicker } from "../../ui/detail/one115-folder-picker.js";
import { open115ManualOfflineDialog } from "../../ui/detail/one115-manual-offline-dialog.js";

const AUTH_ERROR_CODES = new Set(["AUTH_REQUIRED", "LOGIN_REQUIRED", "TOKEN_EXPIRED", "TOKEN_MISSING"]);
const CID_PATTERN = /^\d+$/;

/** @param {unknown} error @returns {string} */
function readErrorCode(error) {
    return error && typeof error === "object" && "code" in error
        ? String(/** @type {Record<string, any>} */ (error).code || "")
        : "";
}

/** @param {any} offlineApi @param {LifecycleScope | undefined} scope @returns {Promise<string>} */
async function verifyLive115AccountId(offlineApi, scope) {
    try {
        if (typeof offlineApi?.checkAccount === "function") {
            const checked = await offlineApi.checkAccount("one115", { scope, force: true });
            const accountId = String(checked?.accountId || "").trim();
            if (!checked?.authenticated || !accountId) {
                throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录");
            }
            return accountId;
        }
        if (typeof offlineApi?.getAccountIdentity === "function") {
            const identity = await offlineApi.getAccountIdentity("one115", { scope });
            const accountId = String(identity?.accountId || "").trim();
            if (!accountId) {
                throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录");
            }
            return accountId;
        }
    } catch (error) {
        if (isAbortError(error)) throw error;
        const code = readErrorCode(error);
        if (code === "SUBMISSION_ACCOUNT_CHANGED") {
            throw Object.assign(new Error("115 账号已切换，请重新检测登录后再试"), {
                code: "SUBMISSION_ACCOUNT_CHANGED",
                cause: error,
            });
        }
        if (AUTH_ERROR_CODES.has(code)) {
            throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录", { cause: error });
        }
        throw error;
    }
    throw new JhsError("AUTH_REQUIRED", "请先登录 115 账号后再选择目录");
}

/** @param {any} movieContext @returns {string[]} */
function extractMovieContextActors(movieContext) {
    if (!movieContext || typeof movieContext !== "object") return [];
    const raw = movieContext.actors ?? movieContext.actress ?? movieContext.names;
    if (Array.isArray(raw)) {
        return raw
            .map((item) => (typeof item === "string" ? item : item?.name))
            .map((item) => String(item ?? "").trim())
            .filter(Boolean);
    }
    if (typeof raw === "string") {
        return raw.split(/[,、;/|]+/).map((item) => item.trim()).filter(Boolean);
    }
    return [];
}

/** @param {any} settingsSnapshot @param {string} key @param {unknown} fallback */
function readSafeCloudSetting(settingsSnapshot, key, fallback) {
    try {
        return normalizeCloudSetting(key, settingsSnapshot?.[key] ?? fallback);
    } catch {
        return fallback;
    }
}

/** @param {any} matched @returns {string} */
function formatActorMatchNotice(matched) {
    /** @type {string[]} */
    const parts = [];
    if (matched?.status === "root-invalid") {
        parts.push("演员根目录位于默认下载目录或其子目录，已拒绝匹配；请前往主站「设置 → 云盘 → 演员文件夹匹配」修改根路径，或在弹窗中手动选择目录");
    } else if (matched?.pathUnverified === true) {
        parts.push("演员目录路径或祖先关系未能核验，已阻止未核验候选自动命中；请人工核对、重试或手动选择目标目录");
    }
    const rawTotal = matched?.filteredOut?.total;
    if (typeof rawTotal === "number" && Number.isInteger(rawTotal) && rawTotal > 0) {
        parts.push(`已自动拦截 ${rawTotal} 条指向自身、子孙、作品目录、默认下载目录或未核验的候选`);
    }
    return parts.join("；");
}

export default defineFeature({
    id: "one115-manual-offline",
    kind: "feature",
    disableable: true,
    sites: ["javdb", "javbus"],
    routes: ["list", "detail", "owned-detail"],
    startup: "on-command",
    requires: [PORT.style, SERVICE.dialog, SERVICE.domUi, SERVICE.notifications, SERVICE.settings, SERVICE.offline],
    contributes: [],
    providesCommands: ["offline.manual115"],
    activate: async (/** @type {any} */ deps, /** @type {any} */ runtime) => {
        return {
            commands: {
                "offline.manual115": async (/** @type {any} */ input = {}) => {
                    const settingsService = deps[SERVICE.settings];
                    const snapshot = settingsService?.snapshot?.() ?? {};
                    if (!parseBooleanSetting(snapshot.enable115Offline, false)) {
                        deps[SERVICE.notifications]?.info?.("请先在云盘设置中开启 115 离线功能");
                        return null;
                    }

                    const offlineService = deps[SERVICE.offline] ?? {};
                    const offlineApi = offlineService.api ?? offlineService;
                    const folderPins = offlineService.folderPins ?? null;
                    const actorFolders = offlineService.actorFolders ?? null;
                    const movieContext = input?.movieContext ?? null;
                    const initialText = typeof input?.initialText === "string" ? input.initialText : "";
                    const trigger = input?.trigger ?? null;
                    const parentScope = input?.scope ?? runtime.scope;

                    /** @type {{ folderId: string, name: string, path: string } | null} */
                    let actorRecommendation = null;
                    const contextActors = extractMovieContextActors(movieContext);
                    if (
                        contextActors.length > 0
                        && parseBooleanSetting(snapshot.enable115ActorFolderMatch, false)
                        && typeof actorFolders?.matchActors === "function"
                    ) {
                        try {
                            const matched = await actorFolders.matchActors(contextActors, {
                                rootPath: /** @type {string} */ (readSafeCloudSetting(snapshot, "oneOneFiveActorFolderRoot", "")),
                                aliasesText: /** @type {string} */ (readSafeCloudSetting(snapshot, "oneOneFiveActorAliases", "")),
                                maxResults: /** @type {number} */ (readSafeCloudSetting(snapshot, "oneOneFiveActorMaxResults", ONE115_ACTOR_MAX_RESULTS_DEFAULT)),
                                parseDetailText: parseBooleanSetting(snapshot.enable115ActorParseInfo, true),
                                useWikiAliases: true,
                                scope: parentScope,
                            });
                            const matchNotice = formatActorMatchNotice(matched);
                            if (matchNotice) {
                                deps[SERVICE.notifications]?.info?.(matchNotice);
                            }
                            const first = matched?.status === "matched" ? matched.candidates?.[0] : null;
                            if (first?.folderId) {
                                actorRecommendation = {
                                    folderId: String(first.folderId),
                                    name: String(first.name || first.folderId),
                                    path: String(first.path || `/${first.name || first.folderId}`),
                                };
                            }
                        } catch (error) {
                            runtime.diagnostics?.recordError?.({
                                source: "one115-manual-offline",
                                featureId: "one115-manual-offline",
                                message: error instanceof Error ? error.message : String(error),
                            });
                        }
                    }

                    const pickFolder = async (/** @type {{ initialCid: string, title: string, scope: LifecycleScope, trigger: HTMLButtonElement }} */ pickerCtx) => {
                        const accountId = await verifyLive115AccountId(offlineApi, pickerCtx.scope);
                        const initialCid = CID_PATTERN.test(String(pickerCtx.initialCid || "").trim())
                            ? String(pickerCtx.initialCid).trim()
                            : "0";
                        return open115FolderPicker({
                            document,
                            dialog: deps[SERVICE.dialog],
                            ui: deps[SERVICE.domUi],
                            styles: deps[PORT.style],
                            jquery: deps[SERVICE.domUi]?.jquery,
                            offline: offlineApi,
                            folderPins,
                            accountId,
                            title: pickerCtx.title || "选择 115 目标目录",
                            initialCid,
                            allowPin: true,
                            scope: pickerCtx.scope,
                            trigger: pickerCtx.trigger,
                        });
                    };

                    const readClipboard = async () => {
                        const clipboard = globalThis.navigator?.clipboard;
                        if (typeof clipboard?.readText !== "function") {
                            throw new Error("当前环境不支持读取剪贴板");
                        }
                        return clipboard.readText();
                    };

                    const submitItem = async (
                        /** @type {import("../../core/one-one-five-manual-offline.js").ManualOfflineBatchItem} */ item,
                        /** @type {{ target: { folderId: string, name: string, path: string } | null, codeOverride: string, allowMissingCode: true, index: number, total: number, scope: LifecycleScope }} */ submitCtx,
                    ) => {
                        const offlineController = runtime.getCapability?.("external-bridge.offline");
                        if (!offlineController || typeof offlineController.submitResource !== "function") {
                            return { ok: false, status: "failed", code: "SERVICE_DISABLED", message: "115 离线控制器未就绪" };
                        }
                        const effectiveCode = String(submitCtx.codeOverride || item.extractedCode || movieContext?.carNum || "").trim();
                        const resourceContext = {
                            ...(movieContext && typeof movieContext === "object" ? movieContext : {}),
                            carNum: effectiveCode,
                        };
                        const outcome = await offlineController.submitResource(
                            { currentTarget: trigger },
                            item.resource,
                            null,
                            resourceContext,
                            null,
                            {
                                preferredProviderId: "115",
                                allowMissingCode: true,
                                bypassActorMatch: true,
                                returnResult: true,
                                ...(submitCtx.target?.folderId ? { actorFolderId: submitCtx.target.folderId } : {}),
                                ...(submitCtx.target?.path ? { actorFolderPath: submitCtx.target.path } : {}),
                            },
                        );
                        if (outcome && typeof outcome === "object") return outcome;
                        return { ok: false, status: "failed", code: "SUBMIT_FAILED", message: "离线提交失败，请检查授权后重试" };
                    };

                    return open115ManualOfflineDialog({
                        document,
                        dialog: deps[SERVICE.dialog],
                        ui: deps[SERVICE.domUi],
                        styles: deps[PORT.style],
                        jquery: deps[SERVICE.domUi]?.jquery,
                        initialText,
                        actorRecommendation,
                        movieContext,
                        pickFolder,
                        readClipboard,
                        submitItem,
                        scope: parentScope,
                        trigger,
                    });
                },
            },
        };
    },
});
