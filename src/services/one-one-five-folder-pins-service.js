// @ts-check

export const ONE115_FOLDER_PINS_STORAGE_KEY = "jhs_one115_folder_pins_v1";
export const ONE115_FOLDER_PINS_VERSION = 1;
export const MAX_ONE115_FOLDER_PINS = 10;

const POSITIVE_CID_PATTERN = /^[1-9]\d*$/;

/** @typedef {{ cid: string, name: string }} OneOneFiveFolderPinTrailItem */
/** @typedef {{ cid: string, name: string, path: string, trail: OneOneFiveFolderPinTrailItem[] }} OneOneFiveFolderPin */
/** @typedef {{ version: number, accounts: Record<string, OneOneFiveFolderPin[]> }} OneOneFiveFolderPinsStore */
/** @typedef {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => any }} FolderPinsStoragePort */
/** @typedef {{ warn?: (...args: any[]) => void }} FolderPinsLoggerPort */
/** @typedef {{ ok: true, items: OneOneFiveFolderPin[] } | { ok: false, reason: "invalid-account" | "invalid-entry" | "unsupported-version" | "limit-reached", max?: number, items?: OneOneFiveFolderPin[] }} FolderPinMutationResult */
/** @typedef {{ ok: true, removed: boolean, items: OneOneFiveFolderPin[] } | { ok: false, reason: "invalid-account" | "invalid-cid" | "unsupported-version" }} FolderUnpinMutationResult */

/** @param {unknown} value @returns {string} */
function normalizeAccountId(value) {
    return typeof value === "string" ? value.trim() : "";
}

/** @param {unknown} value @returns {string} */
function normalizePinCid(value) {
    const raw = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
    return POSITIVE_CID_PATTERN.test(raw) ? raw : "";
}

/** @param {unknown} value @returns {string} */
function normalizeTrailCid(value) {
    const raw = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
    return raw === "0" || POSITIVE_CID_PATTERN.test(raw) ? raw : "";
}

/** @param {unknown} rawTrail @param {string} cid @param {string} name @returns {OneOneFiveFolderPinTrailItem[]} */
function normalizeTrail(rawTrail, cid, name) {
    /** @type {OneOneFiveFolderPinTrailItem[]} */
    const trail = [];
    if (Array.isArray(rawTrail)) {
        for (const item of rawTrail) {
            if (!item || typeof item !== "object") continue;
            const nodeCid = normalizeTrailCid(/** @type {Record<string, any>} */ (item).cid);
            const nodeName = String(/** @type {Record<string, any>} */ (item).name ?? "").trim();
            if (!nodeCid || !nodeName) continue;
            trail.push({ cid: nodeCid, name: nodeName });
        }
    }
    return trail.length ? trail : [{ cid, name }];
}

/** @param {unknown} rawPath @param {OneOneFiveFolderPinTrailItem[]} trail @param {string} name @returns {string} */
function normalizePinPath(rawPath, trail, name) {
    const source = typeof rawPath === "string" && rawPath.trim()
        ? rawPath.trim()
        : trail.filter((item) => item.cid !== "0").map((item) => item.name).join("/") || name;
    const segments = source.split(/[\\/]+/).map((segment) => segment.trim()).filter(Boolean);
    return segments.length ? `/${segments.join("/")}` : `/${name}`;
}

/** @param {unknown} entry @returns {OneOneFiveFolderPin | null} */
function normalizePinEntry(entry) {
    if (!entry || typeof entry !== "object") return null;
    const record = /** @type {Record<string, any>} */ (entry);
    const cid = normalizePinCid(record.cid);
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!cid || !name) return null;
    const trail = normalizeTrail(record.trail, cid, name);
    const path = normalizePinPath(record.path, trail, name);
    return { cid, name, path, trail };
}

/** @param {OneOneFiveFolderPin} entry @returns {OneOneFiveFolderPin} */
function clonePinEntry(entry) {
    return {
        cid: entry.cid,
        name: entry.name,
        path: entry.path,
        trail: entry.trail.map((item) => ({ cid: item.cid, name: item.name })),
    };
}

/** @param {readonly OneOneFiveFolderPin[]} list @returns {OneOneFiveFolderPin[]} */
function clonePinList(list) {
    return list.map(clonePinEntry);
}

/**
 * Parse raw storage payload into a normalized state without throwing.
 * Marks `unsupportedVersion: true` when `version` is greater than `ONE115_FOLDER_PINS_VERSION`
 * or a non-empty unknown non-numeric string so writes fail closed.
 * @param {unknown} raw
 * @returns {{ unsupportedVersion: boolean, version: number | string, accounts: Record<string, OneOneFiveFolderPin[]> }}
 */
function parsePinsStore(raw) {
    if (raw === undefined || raw === null || raw === "") {
        return { unsupportedVersion: false, version: ONE115_FOLDER_PINS_VERSION, accounts: {} };
    }
    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { unsupportedVersion: false, version: ONE115_FOLDER_PINS_VERSION, accounts: {} };
        }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { unsupportedVersion: false, version: ONE115_FOLDER_PINS_VERSION, accounts: {} };
    }
    const record = /** @type {Record<string, any>} */ (parsed);
    if (Object.hasOwn(record, "version")) {
        const rawVersion = record.version;
        const trimmedVersion = typeof rawVersion === "string" ? rawVersion.trim() : "";
        const parsedVersion = typeof rawVersion === "string" && trimmedVersion === "" ? NaN : Number(rawVersion);
        const isHigherNumeric = Number.isFinite(parsedVersion) && parsedVersion > ONE115_FOLDER_PINS_VERSION;
        const isUnknownNonNumericString = typeof rawVersion === "string" && trimmedVersion !== "" && !Number.isFinite(parsedVersion);
        if (isHigherNumeric || isUnknownNonNumericString) {
            return { unsupportedVersion: true, version: isHigherNumeric ? parsedVersion : trimmedVersion, accounts: {} };
        }
        if (parsedVersion !== ONE115_FOLDER_PINS_VERSION) {
            return { unsupportedVersion: false, version: ONE115_FOLDER_PINS_VERSION, accounts: {} };
        }
    }

    /** @type {Record<string, OneOneFiveFolderPin[]>} */
    const accounts = {};
    const rawAccounts = record.accounts;
    if (rawAccounts && typeof rawAccounts === "object" && !Array.isArray(rawAccounts)) {
        for (const [accountKey, entries] of Object.entries(rawAccounts)) {
            const accountId = normalizeAccountId(accountKey);
            if (!accountId || !Array.isArray(entries)) continue;
            /** @type {OneOneFiveFolderPin[]} */
            const normalized = [];
            const seen = new Set();
            for (const entry of entries) {
                const pin = normalizePinEntry(entry);
                if (!pin || seen.has(pin.cid)) continue;
                seen.add(pin.cid);
                normalized.push(pin);
            }
            if (normalized.length) accounts[accountId] = normalized;
        }
    }
    return { unsupportedVersion: false, version: ONE115_FOLDER_PINS_VERSION, accounts };
}

/**
 * Manages device-local pinned 115 folders isolated by account ID.
 * Fails closed on unsupported higher schema versions to prevent downgrade data loss.
 */
export class OneOneFiveFolderPinsService {
    /** @param {{ storage: FolderPinsStoragePort, logger?: FolderPinsLoggerPort }} deps */
    constructor({ storage, logger }) {
        this.storage = storage;
        this.logger = logger;
    }

    /** @returns {Promise<{ unsupportedVersion: boolean, version: number | string, accounts: Record<string, OneOneFiveFolderPin[]> }>} */
    async #readStore() {
        const raw = await this.storage.get(ONE115_FOLDER_PINS_STORAGE_KEY, null);
        const state = parsePinsStore(raw);
        if (state.unsupportedVersion) {
            this.logger?.warn?.(
                `[OneOneFiveFolderPinsService] unsupported schema version ${state.version} (expected ${ONE115_FOLDER_PINS_VERSION}); refusing writes`,
            );
        }
        return state;
    }

    /** @param {Record<string, OneOneFiveFolderPin[]>} accounts */
    async #writeStore(accounts) {
        /** @type {OneOneFiveFolderPinsStore} */
        const payload = {
            version: ONE115_FOLDER_PINS_VERSION,
            accounts,
        };
        await this.storage.set(ONE115_FOLDER_PINS_STORAGE_KEY, payload);
    }

    /**
     * List pinned folders for a specific 115 account (deep-copied).
     * @param {unknown} accountId
     * @returns {Promise<OneOneFiveFolderPin[]>}
     */
    async list(accountId) {
        const key = normalizeAccountId(accountId);
        if (!key) return [];
        const state = await this.#readStore();
        if (state.unsupportedVersion) return [];
        const items = state.accounts[key] ?? [];
        return clonePinList(items.slice(0, MAX_ONE115_FOLDER_PINS));
    }

    /**
     * Pin a folder for an account, moving duplicates to the front and rejecting new entries past the 10-item cap.
     * @param {unknown} accountId
     * @param {unknown} entry
     * @returns {Promise<FolderPinMutationResult>}
     */
    async pin(accountId, entry) {
        const key = normalizeAccountId(accountId);
        if (!key) return { ok: false, reason: "invalid-account" };
        const pin = normalizePinEntry(entry);
        if (!pin) return { ok: false, reason: "invalid-entry" };

        const state = await this.#readStore();
        if (state.unsupportedVersion) {
            return { ok: false, reason: "unsupported-version" };
        }

        const current = state.accounts[key] ?? [];
        const existingIndex = current.findIndex((item) => item.cid === pin.cid);
        if (existingIndex < 0 && current.length >= MAX_ONE115_FOLDER_PINS) {
            return {
                ok: false,
                reason: "limit-reached",
                max: MAX_ONE115_FOLDER_PINS,
                items: clonePinList(current.slice(0, MAX_ONE115_FOLDER_PINS)),
            };
        }

        const nextList = [pin, ...current.filter((item) => item.cid !== pin.cid)].slice(0, MAX_ONE115_FOLDER_PINS);
        state.accounts[key] = nextList;
        await this.#writeStore(state.accounts);
        return { ok: true, items: clonePinList(nextList) };
    }

    /**
     * Unpin a folder cid for a specific account without overwriting higher schema versions.
     * @param {unknown} accountId
     * @param {unknown} cid
     * @returns {Promise<FolderUnpinMutationResult>}
     */
    async unpin(accountId, cid) {
        const key = normalizeAccountId(accountId);
        if (!key) return { ok: false, reason: "invalid-account" };
        const normalizedCid = normalizePinCid(cid);
        if (!normalizedCid) return { ok: false, reason: "invalid-cid" };

        const state = await this.#readStore();
        if (state.unsupportedVersion) {
            return { ok: false, reason: "unsupported-version" };
        }

        const current = state.accounts[key] ?? [];
        const nextList = current.filter((item) => item.cid !== normalizedCid);
        if (nextList.length === current.length) {
            return { ok: true, removed: false, items: clonePinList(current.slice(0, MAX_ONE115_FOLDER_PINS)) };
        }

        if (nextList.length) state.accounts[key] = nextList;
        else delete state.accounts[key];
        await this.#writeStore(state.accounts);
        return { ok: true, removed: true, items: clonePinList(nextList.slice(0, MAX_ONE115_FOLDER_PINS)) };
    }

    /**
     * Check whether a folder cid is pinned for the given account.
     * @param {unknown} accountId
     * @param {unknown} cid
     * @returns {Promise<boolean>}
     */
    async isPinned(accountId, cid) {
        const normalizedCid = normalizePinCid(cid);
        if (!normalizedCid) return false;
        const items = await this.list(accountId);
        return items.some((item) => item.cid === normalizedCid);
    }
}
