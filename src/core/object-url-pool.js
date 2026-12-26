// @ts-check

/**
 * Create a reference-counted pool for Blob object URLs so shared consumers
 * (e.g. info cards and lightboxes) never revoke a URL still in use.
 * @param {{
 *   createObjectURL?: ((blob: Blob) => string) | null,
 *   revokeObjectURL?: ((url: string) => void) | null,
 *   onError?: ((error: unknown) => void) | null,
 * }} [options]
 */
export function createObjectUrlPool(options = {}) {
    const defaultUrlApi = typeof globalThis.URL === "function" ? globalThis.URL : null;
    const createFn = options.createObjectURL !== undefined
        ? options.createObjectURL
        : (typeof defaultUrlApi?.createObjectURL === "function" ? (/** @type {Blob} */ blob) => defaultUrlApi.createObjectURL(blob) : null);
    const revokeFn = options.revokeObjectURL !== undefined
        ? options.revokeObjectURL
        : (typeof defaultUrlApi?.revokeObjectURL === "function" ? (/** @type {string} */ url) => defaultUrlApi.revokeObjectURL(url) : null);
    const onError = typeof options.onError === "function" ? options.onError : null;

    /** @type {Map<string, { url: string, refs: number }>} */
    const entries = new Map();
    /** @type {Map<string, string>} */
    const urlToKey = new Map();
    let autoId = 0;

    /** @param {string | null | undefined} urlOrKey */
    const resolveKey = (urlOrKey) => {
        if (typeof urlOrKey !== "string" || !urlOrKey) return null;
        if (entries.has(urlOrKey)) return urlOrKey;
        return urlToKey.get(urlOrKey) ?? null;
    };

    /** @param {string} url */
    const safeRevoke = (url) => {
        if (typeof revokeFn !== "function" || !url) return;
        try {
            revokeFn(url);
        } catch (error) {
            if (onError) onError(error);
            // Ignore single-entry revoke failure so remaining pool entries still release.
        }
    };

    /**
     * Register a Blob and return its object URL; identical explicit keys reuse the entry and increment refs.
     * @param {Blob | null | undefined} blob
     * @param {string} [key]
     * @returns {string}
     */
    const register = (blob, key) => {
        if (!blob) return "";
        const hasExplicitKey = typeof key === "string" && key.length > 0;
        if (hasExplicitKey) {
            const existing = entries.get(key);
            if (existing) {
                existing.refs += 1;
                return existing.url;
            }
        }
        if (typeof createFn !== "function") return "";
        const url = createFn(blob);
        if (typeof url !== "string" || !url) return "";
        const entryKey = hasExplicitKey ? key : `__object_url_${++autoId}`;
        entries.set(entryKey, { url, refs: 1 });
        urlToKey.set(url, entryKey);
        return url;
    };

    /**
     * Increment the refcount of an existing entry by URL or key.
     * @param {string | null | undefined} urlOrKey
     * @returns {string | null}
     */
    const retain = (urlOrKey) => {
        const key = resolveKey(urlOrKey);
        if (!key) return null;
        const entry = entries.get(key);
        if (!entry) return null;
        entry.refs += 1;
        return entry.url;
    };

    /**
     * Decrement the refcount of an entry and revoke its URL only when refs reach zero.
     * @param {string | null | undefined} urlOrKey
     * @returns {boolean} True when the URL was revoked on this release.
     */
    const release = (urlOrKey) => {
        const key = resolveKey(urlOrKey);
        if (!key) return false;
        const entry = entries.get(key);
        if (!entry) return false;
        entry.refs -= 1;
        if (entry.refs > 0) return false;
        entries.delete(key);
        if (urlToKey.get(entry.url) === key) urlToKey.delete(entry.url);
        safeRevoke(entry.url);
        return true;
    };

    /**
     * Revoke all remaining URLs and clear the pool idempotently.
     * @returns {number} Number of entries released.
     */
    const releaseAll = () => {
        if (entries.size === 0) return 0;
        const urls = [...entries.values()].map((entry) => entry.url);
        entries.clear();
        urlToKey.clear();
        for (const url of urls) safeRevoke(url);
        return urls.length;
    };

    /** @returns {number} */
    const size = () => entries.size;

    /** @param {string | null | undefined} urlOrKey @returns {number} */
    const getRefCount = (urlOrKey) => {
        const key = resolveKey(urlOrKey);
        if (!key) return 0;
        return entries.get(key)?.refs ?? 0;
    };

    return Object.freeze({ register, retain, release, releaseAll, size, getRefCount });
}
