// @ts-check

import { parseBooleanSetting } from "../core/feature-helpers.js";
import { isPlainObject } from "../core/serialized-data.js";

export const ONE115_WEB_SETTINGS_KEY = "jhs_one115_web_settings_v1";
export const ONE115_SMART_ACTOR_PREFS_KEY = "jhs_one115_smart_actor_prefs_v1";
export const ONE115_WEB_SETTINGS_VERSION = 1;
const MAX_CAS_RETRIES = 3;

export const ONE115_WEB_WRITABLE_KEYS = Object.freeze([
    "oneOneFiveWebInfoMode",
    "oneOneFiveWebInfoTarget",
    "oneOneFiveWebCoverWidth",
    "oneOneFiveWebStillsWidth",
    "enable115WebActressAvatar",
    "enable115WebCoverHover",
    "enable115WebContextMenu",
    "enable115WebMenuMove",
    "enable115WebMenuOrganize",
    "enable115WebMenuSmartActor",
    "enable115WebMenuRename",
    "enable115WebMenuSubtitle",
    "enable115WebMenuCover",
    "enable115WebMenuJump",
    "enable115WebMenuActions",
    "enable115WebMoveTouchFolder",
    "oneOneFiveOrgTargetDir",
    "enable115OrgActorDetect",
    "enable115OrgKeepCode",
    "oneOneFiveOrgOrder",
]);

export const ONE115_WEB_READONLY_PROJECTION_KEYS = Object.freeze([
    "themeMode",
    "oneOneFiveRenameTemplate",
    "oneOneFiveOfflineMinSizeMb",
    "oneOneFiveSubtitleLangSuffix",
    "oneOneFivePlayerMode",
    "enable115ActorMergeFolder",
    "oneOneFiveActorFolderRoot",
    "oneOneFiveActorAliases",
    "enableSubtitle115Upload",
    "translateTitle",
    "enable115ActorFolderMatch",
    "oneOneFiveOfflineFolderId",
]);

const WRITABLE_KEY_SET = new Set(ONE115_WEB_WRITABLE_KEYS);
const PROJECTION_KEY_SET = new Set(ONE115_WEB_READONLY_PROJECTION_KEYS);

const DEFAULT_WRITABLE = Object.freeze({
    oneOneFiveWebInfoMode: "off",
    oneOneFiveWebInfoTarget: "all",
    oneOneFiveWebCoverWidth: 180,
    oneOneFiveWebStillsWidth: 160,
    enable115WebActressAvatar: false,
    enable115WebCoverHover: false,
    enable115WebContextMenu: false,
    enable115WebMenuMove: false,
    enable115WebMenuOrganize: false,
    enable115WebMenuSmartActor: false,
    enable115WebMenuRename: false,
    enable115WebMenuSubtitle: false,
    enable115WebMenuCover: false,
    enable115WebMenuJump: false,
    enable115WebMenuActions: false,
    enable115WebMoveTouchFolder: false,
    oneOneFiveOrgTargetDir: "",
    enable115OrgActorDetect: false,
    enable115OrgKeepCode: false,
    oneOneFiveOrgOrder: Object.freeze([]),
});

const DEFAULT_PROJECTION = Object.freeze({
    themeMode: "light",
    oneOneFiveRenameTemplate: "",
    oneOneFiveOfflineMinSizeMb: 150,
    oneOneFiveSubtitleLangSuffix: "",
    oneOneFivePlayerMode: "official",
    enable115ActorMergeFolder: false,
    oneOneFiveActorFolderRoot: "",
    oneOneFiveActorAliases: "",
    enableSubtitle115Upload: false,
    translateTitle: false,
    enable115ActorFolderMatch: false,
    oneOneFiveOfflineFolderId: "",
});

/** @typedef {Record<string, any>} SettingsMap */
/** @typedef {{ version: number, epoch: number, seq: number, writerId: string, updatedAt: number, writable: SettingsMap, projection: SettingsMap, readonlyLocked?: boolean }} One115WebSettingsSnapshot */
/** @typedef {{ cleared: boolean, readonlyLocked: boolean, remote: boolean, epoch: number, seq: number, epochIncreased: boolean, writable: SettingsMap, projection: SettingsMap, changedNames: string[] }} One115WebSettingsChangeEvent */
/** @typedef {{ getValue: (key: string, fallback?: unknown) => unknown, setValue: (key: string, value: unknown) => void, removeValue?: (key: string) => void, listenValue?: (key: string, cb: (name: string, oldVal: unknown, newVal: unknown, remote: boolean) => void) => any, unlistenValue?: (handle: any) => void }} SettingsBridgeStoragePort */

/** @param {unknown} value @returns {any} */
function cloneValue(value) {
    if (value === null || typeof value !== "object") return value;
    try {
        return structuredClone(value);
    } catch {
        return Array.isArray(value) ? value.map(cloneValue) : { ...value };
    }
}

/** @param {unknown} left @param {unknown} right @returns {boolean} */
function sameValue(left, right) {
    if (Object.is(left, right)) return true;
    if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    if (Array.isArray(left)) {
        const rightArr = /** @type {unknown[]} */ (right);
        return left.length === rightArr.length && left.every((item, idx) => sameValue(item, rightArr[idx]));
    }
    const leftObj = /** @type {SettingsMap} */ (left);
    const rightObj = /** @type {SettingsMap} */ (right);
    const keys = Object.keys(leftObj);
    return keys.length === Object.keys(rightObj).length && keys.every((key) => Object.hasOwn(rightObj, key) && sameValue(leftObj[key], rightObj[key]));
}

/** @param {SettingsMap} source @param {readonly string[]} allowlist @returns {SettingsMap} */
function pickAllowed(source, allowlist) {
    /** @type {SettingsMap} */
    const out = {};
    for (const key of allowlist) {
        if (Object.hasOwn(source, key)) out[key] = cloneValue(source[key]);
    }
    return out;
}

/** @param {SettingsMap} defaults @param {SettingsMap} source @param {readonly string[]} allowlist @returns {SettingsMap} */
function fillDefaults(defaults, source, allowlist) {
    /** @type {SettingsMap} */
    const out = {};
    for (const key of allowlist) {
        out[key] = cloneValue(Object.hasOwn(source, key) ? source[key] : defaults[key]);
    }
    return out;
}

/** @param {SettingsMap} defaults @param {SettingsMap} projection @returns {SettingsMap} */
function fillProjectionDefaults(defaults, projection) {
    const out = fillDefaults(defaults, projection, ONE115_WEB_READONLY_PROJECTION_KEYS);
    const fallback = parseBooleanSetting(defaults.translateTitle, false);
    out.translateTitle = parseBooleanSetting(
        Object.hasOwn(projection, "translateTitle") ? projection.translateTitle : undefined,
        fallback,
    );
    return out;
}

/** @param {SettingsMap} before @param {SettingsMap} after @param {readonly string[]} allowlist @returns {string[]} */
function diffAllowedKeys(before, after, allowlist) {
    return allowlist.filter((key) => !sameValue(before[key], after[key]));
}

/** @returns {string} */
function createWriterId() {
    if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
    return `writer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * @param {number} currentEpoch
 * @param {number} expectedEpoch
 * @param {number} currentSeq
 * @returns {Error}
 */
function createStaleEpochError(currentEpoch, expectedEpoch, currentSeq) {
    return Object.assign(new Error("设置世代已更新，请丢弃未提交草稿"), {
        code: "STALE_EPOCH",
        currentEpoch,
        expectedEpoch,
        currentSeq,
    });
}

/** @typedef {{ rawType: string, isNull: boolean, isArray: boolean, protoKind: "null" | "object" | "cross-realm-object" | "other", hasVersion: boolean, versionType: string }} SettingsPayloadShape */
/** @typedef {"suppressed" | "noop" | "readonly-locked" | "conflict" | "stale-epoch" | "exception" | "written"} ProjectDiagnosticReason */
/** @typedef {{
 *   reason: ProjectDiagnosticReason,
 *   epoch: number,
 *   seq: number,
 *   attempts: number,
 *   changedWritableCount: number,
 *   changedProjectionCount: number,
 *   remoteApplyDepth: number,
 *   setValueCalled: boolean,
 *   postWriteStatus: "empty" | "ok" | "invalid" | "unsupported" | null,
 *   payloadShape: Readonly<SettingsPayloadShape> | null,
 *   errorName: string | null,
 *   errorCode: string | null,
 *   updatedAt: number,
 * }} ProjectDiagnostic */

export const FALLBACK_PAYLOAD_SHAPE = Object.freeze({
    rawType: "unknown",
    isNull: false,
    isArray: false,
    protoKind: /** @type {"other"} */ ("other"),
    hasVersion: false,
    versionType: "unknown",
});

/**
 * Inspect raw GM settings payload metadata without reading values or triggering getters.
 * Returns `FALLBACK_PAYLOAD_SHAPE` when probing itself throws (e.g. revoked or trapping Proxy).
 * @param {unknown} raw
 * @returns {Readonly<SettingsPayloadShape>}
 */
export function describePayloadShape(raw) {
    try {
        if (raw === null) {
            return Object.freeze({
                rawType: "object",
                isNull: true,
                isArray: false,
                protoKind: "other",
                hasVersion: false,
                versionType: "undefined",
            });
        }
        const rawType = typeof raw;
        if (rawType !== "object") {
            return Object.freeze({
                rawType,
                isNull: false,
                isArray: false,
                protoKind: "other",
                hasVersion: false,
                versionType: "undefined",
            });
        }
        const obj = /** @type {object} */ (raw);
        const isArray = Array.isArray(obj);
        const proto = Object.getPrototypeOf(obj);
        /** @type {SettingsPayloadShape["protoKind"]} */
        const protoKind = proto === null
            ? "null"
            : proto === Object.prototype
                ? "object"
                : isPlainObject(obj)
                    ? "cross-realm-object"
                    : "other";
        const versionDesc = Object.getOwnPropertyDescriptor(obj, "version");
        const hasVersion = versionDesc !== undefined;
        const versionType = !versionDesc
            ? "undefined"
            : (Object.hasOwn(versionDesc, "get") || Object.hasOwn(versionDesc, "set"))
                ? "accessor"
                : typeof versionDesc.value;
        return Object.freeze({
            rawType,
            isNull: false,
            isArray,
            protoKind,
            hasVersion,
            versionType,
        });
    } catch {
        return FALLBACK_PAYLOAD_SHAPE;
    }
}

/** @param {unknown} error */
function safeErrorMeta(error) {
    if (!error || (typeof error !== "object" && typeof error !== "function")) {
        return { errorName: null, errorCode: null };
    }
    const err = /** @type {Record<string, unknown>} */ (error);
    /** @type {string | null} */
    let errorName = null;
    /** @type {string | null} */
    let errorCode = null;
    try { if (typeof err.name === "string" && err.name) errorName = err.name; } catch { /* Ignore throwing error metadata. */ }
    try { if (typeof err.code === "string" && err.code) errorCode = err.code; } catch { /* Ignore throwing error metadata. */ }
    return { errorName, errorCode };
}

/**
 * Extract only whitelisted writable keys from a remote GM record or partial patch.
 * Always discards all projection fields.
 * @param {unknown} record
 * @returns {SettingsMap}
 */
export function extractRemoteWritablePatch(record) {
    if (!isPlainObject(record)) return {};
    if (Object.hasOwn(record, "version") && (!Number.isInteger(record.version) || record.version !== ONE115_WEB_SETTINGS_VERSION)) {
        return {};
    }
    if (Object.hasOwn(record, "writable")) {
        if (!isPlainObject(record.writable)) return {};
        return pickAllowed(record.writable, ONE115_WEB_WRITABLE_KEYS);
    }
    return pickAllowed(record, ONE115_WEB_WRITABLE_KEYS);
}

/**
 * Compute the minimal writable diff between current main settings and a remote writable map.
 * Missing keys in `currentSnapshot` fall back to `getDefaultValue(key)`.
 * @param {unknown} currentSnapshot
 * @param {unknown} remoteWritable
 * @param {(key: string) => unknown} [getDefaultValue]
 * @returns {SettingsMap}
 */
export function diffWritablePatch(currentSnapshot, remoteWritable, getDefaultValue) {
    if (!isPlainObject(remoteWritable)) return {};
    const current = isPlainObject(currentSnapshot) ? currentSnapshot : {};
    /** @type {SettingsMap} */
    const diff = {};
    for (const key of ONE115_WEB_WRITABLE_KEYS) {
        if (!Object.hasOwn(remoteWritable, key)) continue;
        const currentValue = Object.hasOwn(current, key) && current[key] !== undefined
            ? current[key]
            : getDefaultValue?.(key);
        const nextValue = remoteWritable[key];
        if (sameValue(currentValue, nextValue)) continue;
        diff[key] = cloneValue(nextValue);
    }
    return diff;
}

/**
 * Parse raw GM settings payload with strict fail-closed validation.
 * @param {unknown} raw
 * @param {{ writable: SettingsMap, projection: SettingsMap }} defaults
 */
function parseSettingsRecord(raw, defaults) {
    if (raw === undefined || raw === null) {
        return { status: /** @type {const} */ ("empty"), readonlyLocked: false, record: null };
    }
    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { status: /** @type {const} */ ("invalid"), readonlyLocked: true, record: null };
        }
    }
    if (!isPlainObject(parsed)) {
        return { status: /** @type {const} */ ("invalid"), readonlyLocked: true, record: null };
    }
    if (!Object.hasOwn(parsed, "version") || !Number.isInteger(parsed.version) || parsed.version !== ONE115_WEB_SETTINGS_VERSION) {
        return { status: /** @type {const} */ ("unsupported"), readonlyLocked: true, record: null };
    }
    const epoch = Number.isSafeInteger(parsed.epoch) && parsed.epoch >= 0 ? parsed.epoch : 0;
    const seq = Number.isSafeInteger(parsed.seq) && parsed.seq >= 0 ? parsed.seq : 0;
    const writerId = typeof parsed.writerId === "string" ? parsed.writerId : "";
    const updatedAt = Number.isFinite(parsed.updatedAt) && parsed.updatedAt >= 0 ? parsed.updatedAt : 0;
    const writable = fillDefaults(defaults.writable, isPlainObject(parsed.writable) ? parsed.writable : {}, ONE115_WEB_WRITABLE_KEYS);
    const projection = fillProjectionDefaults(defaults.projection, isPlainObject(parsed.projection) ? parsed.projection : {});
    return {
        status: /** @type {const} */ ("ok"),
        readonlyLocked: false,
        record: {
            version: ONE115_WEB_SETTINGS_VERSION,
            epoch,
            seq,
            writerId,
            updatedAt,
            writable,
            projection,
        },
    };
}

/**
 * Bidirectional cross-origin GM settings bridge with physically separated
 * `writable` (20 keys) and `projection` (12 keys), fail-closed version checks,
 * and `(epoch, seq)` CAS field-level merge retries.
 */
export class One115WebSettingsBridge {
    /**
     * @param {{
     *   storage: SettingsBridgeStoragePort,
     *   writerId?: string,
     *   now?: () => number,
     *   defaults?: { writable?: SettingsMap, projection?: SettingsMap },
     *   logger?: Pick<Console, "warn">,
     * }} deps
     */
    constructor({ storage, writerId = createWriterId(), now = () => Date.now(), defaults = {}, logger }) {
        this.storage = storage;
        this.writerId = writerId;
        this.now = now;
        this.logger = logger;
        this.defaults = {
            writable: fillDefaults(DEFAULT_WRITABLE, defaults.writable ?? {}, ONE115_WEB_WRITABLE_KEYS),
            projection: fillProjectionDefaults(DEFAULT_PROJECTION, defaults.projection ?? {}),
        };
        this.readonlyLocked = false;
        /** @type {{ epoch: number, seq: number, writable: SettingsMap, projection: SettingsMap } | null} */
        this.#cached = null;
        this.#remoteApplyDepth = 0;
        /** @type {Set<(event: One115WebSettingsChangeEvent) => void>} */
        this.#subscribers = new Set();
        /** @type {any} */
        this.#listenerHandle = null;
        /** @type {Readonly<ProjectDiagnostic> | null} */
        this.#lastProjectDiagnostic = null;
    }

    /** @type {{ epoch: number, seq: number, writable: SettingsMap, projection: SettingsMap } | null} */
    #cached;
    /** @type {number} */
    #remoteApplyDepth;
    /** @type {Set<(event: One115WebSettingsChangeEvent) => void>} */
    #subscribers;
    /** @type {any} */
    #listenerHandle;
    /** @type {Readonly<ProjectDiagnostic> | null} */
    #lastProjectDiagnostic;

    /** @returns {Readonly<ProjectDiagnostic> | null} */
    get lastProjectDiagnostic() {
        return this.#lastProjectDiagnostic;
    }

    /** @param {Omit<ProjectDiagnostic, "updatedAt">} entry */
    #recordProjectDiagnostic(entry) {
        this.#lastProjectDiagnostic = Object.freeze({
            ...entry,
            updatedAt: this.now(),
        });
    }

    /**
     * @param {{ updateCache?: boolean }} [options]
     * @returns {{ readonlyLocked: boolean, status: "empty" | "ok" | "invalid" | "unsupported", payloadShape?: Readonly<SettingsPayloadShape>, epoch: number, seq: number, writerId: string, updatedAt: number, writable: SettingsMap, projection: SettingsMap }}
     */
    #loadState(options = {}) {
        const updateCache = options.updateCache !== false;
        const raw = this.storage.getValue(ONE115_WEB_SETTINGS_KEY, null);
        const parsed = parseSettingsRecord(raw, this.defaults);
        this.readonlyLocked = parsed.readonlyLocked;
        if (parsed.readonlyLocked) {
            this.#cached = null;
            const payloadShape = describePayloadShape(raw);
            this.logger?.warn?.(`[One115WebSettingsBridge] unsupported or corrupt payload (${parsed.status}); locking read-only`, payloadShape);
            return {
                readonlyLocked: true,
                status: parsed.status,
                payloadShape,
                epoch: 0,
                seq: 0,
                writerId: "",
                updatedAt: 0,
                writable: cloneValue(this.defaults.writable),
                projection: cloneValue(this.defaults.projection),
            };
        }
        if (parsed.status === "empty" || !parsed.record) {
            return {
                readonlyLocked: false,
                status: "empty",
                epoch: 0,
                seq: 0,
                writerId: "",
                updatedAt: 0,
                writable: cloneValue(this.defaults.writable),
                projection: cloneValue(this.defaults.projection),
            };
        }
        if (updateCache) {
            this.#cached = {
                epoch: parsed.record.epoch,
                seq: parsed.record.seq,
                writable: cloneValue(parsed.record.writable),
                projection: cloneValue(parsed.record.projection),
            };
        }
        return {
            readonlyLocked: false,
            status: "ok",
            ...parsed.record,
        };
    }

    /** @returns {One115WebSettingsSnapshot & { status: "empty" | "ok" | "invalid" | "unsupported" }} */
    readWithStatus() {
        const state = this.#loadState();
        if (state.readonlyLocked) {
            return {
                version: ONE115_WEB_SETTINGS_VERSION,
                epoch: 0,
                seq: 0,
                writerId: "",
                updatedAt: 0,
                writable: cloneValue(this.defaults.writable),
                projection: cloneValue(this.defaults.projection),
                readonlyLocked: true,
                status: state.status,
            };
        }
        return {
            version: ONE115_WEB_SETTINGS_VERSION,
            epoch: state.epoch,
            seq: state.seq,
            writerId: state.writerId,
            updatedAt: state.updatedAt,
            writable: cloneValue(state.writable),
            projection: cloneValue(state.projection),
            status: state.status,
        };
    }

    /** @returns {One115WebSettingsSnapshot} */
    read() {
        const { status: _status, ...snapshot } = this.readWithStatus();
        return snapshot;
    }

    /** @returns {SettingsMap} */
    getMergedSnapshot() {
        const state = this.read();
        return {
            ...state.writable,
            ...state.projection,
        };
    }

    isApplyingRemote() {
        return this.#remoteApplyDepth > 0;
    }

    /**
     * Suppresses forward `projectFromMain` writes while applying remote writable patches.
     * @template T
     * @param {() => T} fn
     * @returns {T}
     */
    withRemoteApplySuppressed(fn) {
        this.#remoteApplyDepth += 1;
        let asyncHandled = false;
        try {
            const result = fn();
            if (result && typeof (/** @type {any} */ (result).finally) === "function") {
                asyncHandled = true;
                return /** @type {T} */ (/** @type {any} */ (result).finally(() => {
                    this.#remoteApplyDepth = Math.max(0, this.#remoteApplyDepth - 1);
                }));
            }
            return result;
        } finally {
            if (!asyncHandled) this.#remoteApplyDepth = Math.max(0, this.#remoteApplyDepth - 1);
        }
    }

    /**
     * Patch whitelisted writable keys using `(epoch, seq)` CAS and field-level merge retries (max 3).
     * @param {unknown} partial
     * @param {{ expectedEpoch?: number, expectedSeq?: number }} [options]
     */
    patchWritable(partial, options = {}) {
        const patch = isPlainObject(partial) ? pickAllowed(partial, ONE115_WEB_WRITABLE_KEYS) : {};
        const patchKeys = Object.keys(patch);
        const notifiedBaseline = this.#cached;
        const initial = this.#loadState({ updateCache: false });
        if (initial.readonlyLocked) return { ok: false, reason: /** @type {const} */ ("readonly-locked") };
        if (!patchKeys.length) {
            return {
                ok: true,
                noop: true,
                attempts: 0,
                merged: false,
                epoch: initial.epoch,
                seq: initial.seq,
                writable: cloneValue(initial.writable),
                projection: cloneValue(initial.projection),
            };
        }

        const baseEpoch = Number.isSafeInteger(options.expectedEpoch) && /** @type {number} */ (options.expectedEpoch) >= 0
            ? /** @type {number} */ (options.expectedEpoch)
            : initial.epoch;
        const baseSeq = Number.isSafeInteger(options.expectedSeq) && /** @type {number} */ (options.expectedSeq) >= 0
            ? /** @type {number} */ (options.expectedSeq)
            : initial.seq;

        let merged = false;
        for (let attempt = 1; attempt <= MAX_CAS_RETRIES; attempt += 1) {
            const current = this.#loadState({ updateCache: false });
            if (current.readonlyLocked) return { ok: false, reason: /** @type {const} */ ("readonly-locked") };
            if (current.epoch > baseEpoch) {
                throw createStaleEpochError(current.epoch, baseEpoch, current.seq);
            }
            if (current.epoch === baseEpoch && current.seq > baseSeq) {
                merged = true;
            }
            const nextWritable = fillDefaults(this.defaults.writable, { ...current.writable, ...patch }, ONE115_WEB_WRITABLE_KEYS);
            if (current.status === "ok" && diffAllowedKeys(current.writable, nextWritable, ONE115_WEB_WRITABLE_KEYS).length === 0) {
                return {
                    ok: true,
                    noop: true,
                    attempts: attempt - 1,
                    merged,
                    epoch: current.epoch,
                    seq: current.seq,
                    writable: cloneValue(current.writable),
                    projection: cloneValue(current.projection),
                };
            }

            const targetEpoch = current.epoch;
            const targetSeq = current.status === "empty" ? 0 : current.seq + 1;
            const nextRecord = {
                version: ONE115_WEB_SETTINGS_VERSION,
                epoch: targetEpoch,
                seq: targetSeq,
                writerId: this.writerId,
                updatedAt: this.now(),
                writable: nextWritable,
                projection: cloneValue(current.projection),
            };
            this.storage.setValue(ONE115_WEB_SETTINGS_KEY, nextRecord);

            const after = this.#loadState({ updateCache: false });
            if (after.readonlyLocked) return { ok: false, reason: /** @type {const} */ ("readonly-locked") };
            if (after.epoch > baseEpoch) {
                throw createStaleEpochError(after.epoch, baseEpoch, after.seq);
            }
            if (after.status === "ok" && after.epoch === targetEpoch && after.seq === targetSeq && after.writerId === this.writerId) {
                const baselineWritable = notifiedBaseline?.writable ?? initial.writable;
                const changedNames = diffAllowedKeys(baselineWritable, after.writable, ONE115_WEB_WRITABLE_KEYS);
                const epochIncreased = notifiedBaseline !== null
                    ? after.epoch > notifiedBaseline.epoch
                    : (initial.status === "ok" && after.epoch > initial.epoch);
                this.#cached = {
                    epoch: after.epoch,
                    seq: after.seq,
                    writable: cloneValue(after.writable),
                    projection: cloneValue(after.projection),
                };
                if (changedNames.length || epochIncreased) {
                    this.#notify({
                        cleared: false,
                        readonlyLocked: false,
                        remote: false,
                        epoch: after.epoch,
                        seq: after.seq,
                        epochIncreased,
                        writable: cloneValue(after.writable),
                        projection: cloneValue(after.projection),
                        changedNames,
                    });
                }
                return {
                    ok: true,
                    noop: false,
                    attempts: attempt,
                    merged,
                    epoch: after.epoch,
                    seq: after.seq,
                    writable: cloneValue(after.writable),
                    projection: cloneValue(after.projection),
                };
            }
            merged = true;
        }

        const latest = this.#loadState({ updateCache: false });
        return {
            ok: false,
            reason: /** @type {const} */ ("conflict"),
            attempts: MAX_CAS_RETRIES,
            epoch: latest.epoch,
            seq: latest.seq,
            writable: cloneValue(latest.writable),
            projection: cloneValue(latest.projection),
        };
    }

    /**
     * Project main-origin settings into GM bridge.
     * - `bumpEpoch: true` (import/restore): increments `epoch`, resets `seq = 0`, syncs all 20 writable + 12 projection keys.
     * - `bumpEpoch: false` (cold start / regular save): keeps `epoch`, updates projection keys, and merges only `changedNames` within writable keys.
     * @param {unknown} snapshot
     * @param {{ changedNames?: Iterable<string>, bumpEpoch?: boolean }} [options]
     */
    projectFromMain(snapshot, options = {}) {
        if (this.isApplyingRemote()) {
            this.#recordProjectDiagnostic({
                reason: "suppressed",
                epoch: this.#cached?.epoch ?? 0,
                seq: this.#cached?.seq ?? 0,
                attempts: 0,
                changedWritableCount: 0,
                changedProjectionCount: 0,
                remoteApplyDepth: this.#remoteApplyDepth,
                setValueCalled: false,
                postWriteStatus: null,
                payloadShape: null,
                errorName: null,
                errorCode: null,
            });
            return { ok: true, suppressed: true };
        }
        let attempts = 0;
        let lastEpoch = 0;
        let lastSeq = 0;
        let changedWritableCount = 0;
        let changedProjectionCount = 0;
        let setValueCalled = false;
        /** @type {"empty" | "ok" | "invalid" | "unsupported" | null} */
        let postWriteStatus = null;
        /** @type {Readonly<SettingsPayloadShape> | null} */
        let lastPayloadShape = null;

        try {
            const source = isPlainObject(snapshot) ? snapshot : {};
            const bumpEpoch = options.bumpEpoch === true;
            const changedSet = options.changedNames ? new Set(options.changedNames) : null;
            const nextProjection = fillProjectionDefaults(this.defaults.projection, source);

            for (let attempt = 1; attempt <= MAX_CAS_RETRIES; attempt += 1) {
                attempts = attempt;
                const current = this.#loadState();
                postWriteStatus = current.status;
                lastPayloadShape = current.payloadShape ?? null;
                lastEpoch = current.epoch;
                lastSeq = current.seq;
                if (current.readonlyLocked) {
                    this.#recordProjectDiagnostic({
                        reason: "readonly-locked",
                        epoch: lastEpoch,
                        seq: lastSeq,
                        attempts,
                        changedWritableCount,
                        changedProjectionCount,
                        remoteApplyDepth: this.#remoteApplyDepth,
                        setValueCalled,
                        postWriteStatus,
                        payloadShape: lastPayloadShape,
                        errorName: null,
                        errorCode: null,
                    });
                    return { ok: false, reason: /** @type {const} */ ("readonly-locked") };
                }

                const isFirstWrite = current.status === "empty";
                /** @type {SettingsMap} */
                let nextWritable;
                if (bumpEpoch || isFirstWrite) {
                    nextWritable = fillDefaults(this.defaults.writable, source, ONE115_WEB_WRITABLE_KEYS);
                } else {
                    nextWritable = cloneValue(current.writable);
                    if (changedSet) {
                        for (const name of changedSet) {
                            if (!WRITABLE_KEY_SET.has(name)) continue;
                            nextWritable[name] = cloneValue(Object.hasOwn(source, name) ? source[name] : this.defaults.writable[name]);
                        }
                    }
                }

                const changedWritable = diffAllowedKeys(current.writable, nextWritable, ONE115_WEB_WRITABLE_KEYS);
                const changedProjection = diffAllowedKeys(current.projection, nextProjection, ONE115_WEB_READONLY_PROJECTION_KEYS);
                changedWritableCount = changedWritable.length;
                changedProjectionCount = changedProjection.length;

                if (!bumpEpoch && !isFirstWrite && !changedWritableCount && !changedProjectionCount) {
                    this.#recordProjectDiagnostic({
                        reason: "noop",
                        epoch: current.epoch,
                        seq: current.seq,
                        attempts: attempt - 1,
                        changedWritableCount: 0,
                        changedProjectionCount: 0,
                        remoteApplyDepth: this.#remoteApplyDepth,
                        setValueCalled,
                        postWriteStatus,
                        payloadShape: null,
                        errorName: null,
                        errorCode: null,
                    });
                    return {
                        ok: true,
                        noop: true,
                        attempts: attempt - 1,
                        epoch: current.epoch,
                        seq: current.seq,
                        writable: cloneValue(current.writable),
                        projection: cloneValue(current.projection),
                    };
                }

                const targetEpoch = bumpEpoch ? (isFirstWrite ? 1 : current.epoch + 1) : (isFirstWrite ? 0 : current.epoch);
                const targetSeq = bumpEpoch || isFirstWrite ? 0 : current.seq + 1;
                const nextRecord = {
                    version: ONE115_WEB_SETTINGS_VERSION,
                    epoch: targetEpoch,
                    seq: targetSeq,
                    writerId: this.writerId,
                    updatedAt: this.now(),
                    writable: nextWritable,
                    projection: nextProjection,
                };
                setValueCalled = true;
                this.storage.setValue(ONE115_WEB_SETTINGS_KEY, nextRecord);

                const after = this.#loadState();
                postWriteStatus = after.status;
                lastPayloadShape = after.payloadShape ?? null;
                lastEpoch = after.epoch;
                lastSeq = after.seq;
                if (after.readonlyLocked) {
                    this.#recordProjectDiagnostic({
                        reason: "readonly-locked",
                        epoch: lastEpoch,
                        seq: lastSeq,
                        attempts,
                        changedWritableCount,
                        changedProjectionCount,
                        remoteApplyDepth: this.#remoteApplyDepth,
                        setValueCalled,
                        postWriteStatus,
                        payloadShape: lastPayloadShape,
                        errorName: null,
                        errorCode: null,
                    });
                    return { ok: false, reason: /** @type {const} */ ("readonly-locked") };
                }
                if (!bumpEpoch && after.epoch > targetEpoch) {
                    throw createStaleEpochError(after.epoch, targetEpoch, after.seq);
                }
                if (after.status === "ok" && after.epoch === targetEpoch && after.seq === targetSeq && after.writerId === this.writerId) {
                    this.#recordProjectDiagnostic({
                        reason: "written",
                        epoch: after.epoch,
                        seq: after.seq,
                        attempts,
                        changedWritableCount,
                        changedProjectionCount,
                        remoteApplyDepth: this.#remoteApplyDepth,
                        setValueCalled,
                        postWriteStatus,
                        payloadShape: null,
                        errorName: null,
                        errorCode: null,
                    });
                    return {
                        ok: true,
                        noop: false,
                        attempts: attempt,
                        epoch: after.epoch,
                        seq: after.seq,
                        writable: cloneValue(after.writable),
                        projection: cloneValue(after.projection),
                    };
                }
            }

            const latest = this.#loadState();
            postWriteStatus = latest.status;
            lastPayloadShape = latest.payloadShape ?? null;
            lastEpoch = latest.epoch;
            lastSeq = latest.seq;
            this.#recordProjectDiagnostic({
                reason: "conflict",
                epoch: latest.epoch,
                seq: latest.seq,
                attempts: MAX_CAS_RETRIES,
                changedWritableCount,
                changedProjectionCount,
                remoteApplyDepth: this.#remoteApplyDepth,
                setValueCalled,
                postWriteStatus,
                payloadShape: lastPayloadShape,
                errorName: null,
                errorCode: null,
            });
            return {
                ok: false,
                reason: /** @type {const} */ ("conflict"),
                attempts: MAX_CAS_RETRIES,
                epoch: latest.epoch,
                seq: latest.seq,
                writable: cloneValue(latest.writable),
                projection: cloneValue(latest.projection),
            };
        } catch (error) {
            const { errorName, errorCode } = safeErrorMeta(error);
            this.#recordProjectDiagnostic({
                reason: errorCode === "STALE_EPOCH" ? "stale-epoch" : "exception",
                epoch: lastEpoch,
                seq: lastSeq,
                attempts,
                changedWritableCount,
                changedProjectionCount,
                remoteApplyDepth: this.#remoteApplyDepth,
                setValueCalled,
                postWriteStatus,
                payloadShape: lastPayloadShape,
                errorName,
                errorCode,
            });
            throw error;
        }
    }

    /**
     * Subscribe to external GM changes with self-echo filtering, value diffing, and deletion reset.
     * @param {(event: One115WebSettingsChangeEvent) => void} handler
     * @param {{ addCleanup?: (cleanup: () => void) => void } | null} [scope]
     * @returns {() => void}
     */
    subscribe(handler, scope = null) {
        if (typeof handler !== "function") throw new TypeError("subscribe handler must be a function");
        this.#ensureStorageListener();
        this.#subscribers.add(handler);
        let active = true;
        const unsubscribe = () => {
            if (!active) return;
            active = false;
            this.#subscribers.delete(handler);
            if (this.#subscribers.size === 0) this.#detachStorageListener();
        };
        if (scope && typeof scope.addCleanup === "function") {
            scope.addCleanup(unsubscribe);
        }
        return unsubscribe;
    }

    #ensureStorageListener() {
        if (this.#listenerHandle !== null || typeof this.storage?.listenValue !== "function") return;
        const handle = this.storage.listenValue(
            ONE115_WEB_SETTINGS_KEY,
            (name, _oldVal, newVal, remote) => this.#handleStorageEvent(name, newVal, Boolean(remote)),
        );
        this.#listenerHandle = handle === undefined ? true : handle;
    }

    #detachStorageListener() {
        if (this.#listenerHandle === null) return;
        const handle = this.#listenerHandle;
        this.#listenerHandle = null;
        if (handle !== true && typeof this.storage?.unlistenValue === "function") {
            this.storage.unlistenValue(handle);
        }
    }

    /** @param {string} name @param {unknown} newVal @param {boolean} remote */
    #handleStorageEvent(name, newVal, remote) {
        if (name !== ONE115_WEB_SETTINGS_KEY) return;
        const prev = this.#cached;
        if (newVal == null) {
            this.#cached = null;
            this.readonlyLocked = false;
            const prevWritable = prev?.writable ?? this.defaults.writable;
            const prevProjection = prev?.projection ?? this.defaults.projection;
            const changedNames = [
                ...diffAllowedKeys(prevWritable, this.defaults.writable, ONE115_WEB_WRITABLE_KEYS),
                ...diffAllowedKeys(prevProjection, this.defaults.projection, ONE115_WEB_READONLY_PROJECTION_KEYS),
            ];
            this.#notify({
                cleared: true,
                readonlyLocked: false,
                remote,
                epoch: 0,
                seq: 0,
                epochIncreased: false,
                writable: cloneValue(this.defaults.writable),
                projection: cloneValue(this.defaults.projection),
                changedNames,
            });
            return;
        }

        const parsed = parseSettingsRecord(newVal, this.defaults);
        if (parsed.readonlyLocked) {
            const wasLocked = this.readonlyLocked;
            this.readonlyLocked = true;
            this.#cached = null;
            if (!wasLocked) {
                const prevWritable = prev?.writable ?? this.defaults.writable;
                const prevProjection = prev?.projection ?? this.defaults.projection;
                this.#notify({
                    cleared: false,
                    readonlyLocked: true,
                    remote,
                    epoch: 0,
                    seq: 0,
                    epochIncreased: false,
                    writable: cloneValue(this.defaults.writable),
                    projection: cloneValue(this.defaults.projection),
                    changedNames: [
                        ...diffAllowedKeys(prevWritable, this.defaults.writable, ONE115_WEB_WRITABLE_KEYS),
                        ...diffAllowedKeys(prevProjection, this.defaults.projection, ONE115_WEB_READONLY_PROJECTION_KEYS),
                    ],
                });
            }
            return;
        }
        if (parsed.status !== "ok" || !parsed.record) return;
        if (parsed.record.writerId && parsed.record.writerId === this.writerId) return;
        if (prev && (parsed.record.epoch < prev.epoch || (parsed.record.epoch === prev.epoch && parsed.record.seq < prev.seq))) {
            return;
        }

        this.readonlyLocked = false;
        const prevWritable = prev?.writable ?? this.defaults.writable;
        const prevProjection = prev?.projection ?? this.defaults.projection;
        const changedNames = [
            ...diffAllowedKeys(prevWritable, parsed.record.writable, ONE115_WEB_WRITABLE_KEYS),
            ...diffAllowedKeys(prevProjection, parsed.record.projection, ONE115_WEB_READONLY_PROJECTION_KEYS),
        ];
        const epochIncreased = prev !== null && parsed.record.epoch > prev.epoch;
        this.#cached = {
            epoch: parsed.record.epoch,
            seq: parsed.record.seq,
            writable: cloneValue(parsed.record.writable),
            projection: cloneValue(parsed.record.projection),
        };
        if (!changedNames.length && !epochIncreased) return;
        this.#notify({
            cleared: false,
            readonlyLocked: false,
            remote,
            epoch: parsed.record.epoch,
            seq: parsed.record.seq,
            epochIncreased,
            writable: cloneValue(parsed.record.writable),
            projection: cloneValue(parsed.record.projection),
            changedNames,
        });
    }

    /** @param {One115WebSettingsChangeEvent} event */
    #notify(event) {
        for (const handler of [...this.#subscribers]) {
            handler(event);
        }
    }
}

/**
 * Create a lightweight read-only EventTarget proxy compatible with `subtitle-upload-controller`
 * and `LifecycleScope.listen` without touching origin-isolated IndexedDB.
 * @param {One115WebSettingsBridge} bridge
 */
export function createReadonlySettingsProxy(bridge) {
    const target = new EventTarget();
    const unsubscribe = bridge.subscribe((event) => {
        if (!event.changedNames.length && !event.cleared && !event.readonlyLocked) return;
        target.dispatchEvent(new CustomEvent("settings.changed", {
            detail: Object.freeze({
                names: Object.freeze([...event.changedNames]),
                cleared: event.cleared,
                readonlyLocked: event.readonlyLocked,
                epoch: event.epoch,
                seq: event.seq,
            }),
        }));
    });
    return {
        snapshot: () => bridge.getMergedSnapshot(),
        /** @param {string} type @param {EventListenerOrEventListenerObject} listener @param {AddEventListenerOptions | boolean} [options] */
        addEventListener: (type, listener, options) => target.addEventListener(type, listener, options),
        /** @param {string} type @param {EventListenerOrEventListenerObject} listener @param {EventListenerOptions | boolean} [options] */
        removeEventListener: (type, listener, options) => target.removeEventListener(type, listener, options),
        dispose: unsubscribe,
    };
}

export { PROJECTION_KEY_SET as ONE115_WEB_PROJECTION_KEY_SET, WRITABLE_KEY_SET as ONE115_WEB_WRITABLE_KEY_SET };
