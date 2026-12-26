// @ts-check

export const ONE115_WEB_SUMMARY_KEY = "jhs_one15_web_summary_v1";
export const ONE115_PUBLIC_META_CACHE_KEY = "jhs_one15_public_meta_cache_v1";
export const ONE115_WEB_SUMMARY_VERSION = 1;
export const MAX_ONE115_SUMMARY_AVATARS = 2000;
export const MAX_ONE115_SUMMARY_MOVIES = 3000;

/** @typedef {{ url: string, updatedAt: number }} One115SummaryAvatarEntry */
/** @typedef {{ code: string, title?: string, titleZh?: string, coverUrl?: string, actors?: string[], date?: string, director?: string, duration?: number, tags?: string[], updatedAt: number }} One115SummaryMovieEntry */
/** @typedef {{ version: number, updatedAt: number, avatars: Record<string, One115SummaryAvatarEntry>, movies: Record<string, One115SummaryMovieEntry>, readonlyLocked?: boolean }} One115SummarySnapshot */
/** @typedef {{ getValue: (key: string, fallback?: unknown) => unknown, setValue: (key: string, value: unknown) => void, removeValue: (key: string) => void }} SummaryGmStoragePort */
/** @typedef {{ ok: true, count: number, avatars: number, movies: number } | { ok: false, reason: "readonly-locked" }} SummaryWriteResult */

/** @param {unknown} value @returns {value is Record<string, any>} */
function isPlainObject(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/** @param {unknown} value @returns {string} */
function normalizeActorKey(value) {
    return typeof value === "string" ? value.trim() : "";
}

/** @param {unknown} value @returns {string} */
function normalizeCodeKey(value) {
    return typeof value === "string" ? value.trim().toUpperCase() : "";
}

/** @param {unknown} value @param {number} fallback @returns {number} */
function normalizeTimestamp(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : fallback;
}

/** @param {unknown} value @returns {string} */
function normalizeSafeText(value) {
    return typeof value === "string" ? value.trim() : "";
}

/** @param {unknown} value @returns {string} */
function normalizeSafeUrl(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (/^(?:javascript|vbscript):/i.test(trimmed)) return "";
    return trimmed;
}

/** @param {unknown} value @returns {string[]} */
function normalizeStringList(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    /** @type {string[]} */
    const result = [];
    for (const item of value) {
        const text = normalizeSafeText(item);
        if (!text || seen.has(text)) continue;
        seen.add(text);
        result.push(text);
    }
    return result;
}

/** @param {unknown} raw @param {number} fallbackNow @returns {One115SummaryAvatarEntry | null} */
function sanitizeAvatarEntry(raw, fallbackNow) {
    if (typeof raw === "string") {
        const url = normalizeSafeUrl(raw);
        return url ? { url, updatedAt: fallbackNow } : null;
    }
    if (!isPlainObject(raw)) return null;
    const url = normalizeSafeUrl(raw.url);
    if (!url) return null;
    return {
        url,
        updatedAt: normalizeTimestamp(raw.updatedAt, fallbackNow),
    };
}

/** @param {string} codeKey @param {unknown} raw @param {number} fallbackNow @returns {One115SummaryMovieEntry | null} */
function sanitizeMovieEntry(codeKey, raw, fallbackNow) {
    if (!isPlainObject(raw)) return null;
    const code = normalizeCodeKey(raw.code || codeKey);
    if (!code) return null;
    /** @type {One115SummaryMovieEntry} */
    const clean = {
        code,
        updatedAt: normalizeTimestamp(raw.updatedAt, fallbackNow),
    };
    const title = normalizeSafeText(raw.title);
    if (title) clean.title = title;
    const titleZh = normalizeSafeText(raw.titleZh);
    if (titleZh) clean.titleZh = titleZh;
    const coverUrl = normalizeSafeUrl(raw.coverUrl);
    if (coverUrl) clean.coverUrl = coverUrl;
    const actors = normalizeStringList(raw.actors);
    if (actors.length) clean.actors = actors;
    const date = normalizeSafeText(raw.date);
    if (date) clean.date = date;
    const director = normalizeSafeText(raw.director);
    if (director) clean.director = director;
    if (typeof raw.duration === "number" && Number.isFinite(raw.duration) && raw.duration >= 0) {
        clean.duration = raw.duration;
    }
    const tags = normalizeStringList(raw.tags);
    if (tags.length) clean.tags = tags;
    return clean;
}

/**
 * Evict oldest entries by `updatedAt` ascending until map size <= maxEntries.
 * @template {{ updatedAt: number }} T
 * @param {Record<string, T>} map
 * @param {number} maxEntries
 * @returns {Record<string, T>}
 */
function pruneByUpdatedAt(map, maxEntries) {
    const entries = Object.entries(map);
    if (entries.length <= maxEntries) return map;
    entries.sort((left, right) => {
        const diff = left[1].updatedAt - right[1].updatedAt;
        return diff !== 0 ? diff : left[0].localeCompare(right[0]);
    });
    const kept = entries.slice(entries.length - maxEntries);
    return Object.fromEntries(kept);
}

/** @param {Record<string, One115SummaryAvatarEntry>} map @returns {Record<string, One115SummaryAvatarEntry>} */
function cloneAvatars(map) {
    /** @type {Record<string, One115SummaryAvatarEntry>} */
    const copy = {};
    for (const [key, entry] of Object.entries(map)) {
        copy[key] = { url: entry.url, updatedAt: entry.updatedAt };
    }
    return copy;
}

/** @param {Record<string, One115SummaryMovieEntry>} map @returns {Record<string, One115SummaryMovieEntry>} */
function cloneMovies(map) {
    /** @type {Record<string, One115SummaryMovieEntry>} */
    const copy = {};
    for (const [key, entry] of Object.entries(map)) {
        /** @type {One115SummaryMovieEntry} */
        const item = { code: entry.code, updatedAt: entry.updatedAt };
        if (entry.title !== undefined) item.title = entry.title;
        if (entry.titleZh !== undefined) item.titleZh = entry.titleZh;
        if (entry.coverUrl !== undefined) item.coverUrl = entry.coverUrl;
        if (entry.actors !== undefined) item.actors = [...entry.actors];
        if (entry.date !== undefined) item.date = entry.date;
        if (entry.director !== undefined) item.director = entry.director;
        if (entry.duration !== undefined) item.duration = entry.duration;
        if (entry.tags !== undefined) item.tags = [...entry.tags];
        copy[key] = item;
    }
    return copy;
}

/**
 * Parse raw GM payload with strict fail-closed validation.
 * Any missing/non-integer/unsupported version or non-plain-object root locks reads and writes.
 * @param {unknown} raw
 * @param {number} fallbackNow
 * @returns {{ readonlyLocked: boolean, updatedAt: number, avatars: Record<string, One115SummaryAvatarEntry>, movies: Record<string, One115SummaryMovieEntry> }}
 */
function parseSummaryPayload(raw, fallbackNow) {
    if (raw === undefined || raw === null) {
        return { readonlyLocked: false, updatedAt: 0, avatars: {}, movies: {} };
    }
    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { readonlyLocked: true, updatedAt: 0, avatars: {}, movies: {} };
        }
    }
    if (!isPlainObject(parsed)) {
        return { readonlyLocked: true, updatedAt: 0, avatars: {}, movies: {} };
    }
    if (!Object.hasOwn(parsed, "version") || !Number.isInteger(parsed.version) || parsed.version !== ONE115_WEB_SUMMARY_VERSION) {
        return { readonlyLocked: true, updatedAt: 0, avatars: {}, movies: {} };
    }

    /** @type {Record<string, One115SummaryAvatarEntry>} */
    const avatars = {};
    if (isPlainObject(parsed.avatars)) {
        for (const [rawKey, rawEntry] of Object.entries(parsed.avatars)) {
            const key = normalizeActorKey(rawKey);
            if (!key) continue;
            const entry = sanitizeAvatarEntry(rawEntry, fallbackNow);
            if (entry) avatars[key] = entry;
        }
    }

    /** @type {Record<string, One115SummaryMovieEntry>} */
    const movies = {};
    if (isPlainObject(parsed.movies)) {
        for (const [rawKey, rawEntry] of Object.entries(parsed.movies)) {
            const key = normalizeCodeKey(rawKey);
            const entry = sanitizeMovieEntry(key, rawEntry, fallbackNow);
            if (entry) movies[entry.code] = entry;
        }
    }

    return {
        readonlyLocked: false,
        updatedAt: normalizeTimestamp(parsed.updatedAt, 0),
        avatars: pruneByUpdatedAt(avatars, MAX_ONE115_SUMMARY_AVATARS),
        movies: pruneByUpdatedAt(movies, MAX_ONE115_SUMMARY_MOVIES),
    };
}

/**
 * Normalize actor upsert input into sanitized `[key, entry]` pairs.
 * @param {unknown} entries
 * @param {number} fallbackNow
 * @returns {Array<[string, One115SummaryAvatarEntry]>}
 */
function normalizeActorInputs(entries, fallbackNow) {
    /** @type {Array<[string, One115SummaryAvatarEntry]>} */
    const list = [];
    if (Array.isArray(entries)) {
        for (const item of entries) {
            if (Array.isArray(item) && item.length >= 2) {
                const key = normalizeActorKey(item[0]);
                const entry = sanitizeAvatarEntry(item[1], fallbackNow);
                if (key && entry) list.push([key, entry]);
            } else if (isPlainObject(item)) {
                const key = normalizeActorKey(item.name ?? item.actor ?? item.key);
                const entry = sanitizeAvatarEntry(item, fallbackNow);
                if (key && entry) list.push([key, entry]);
            }
        }
        return list;
    }
    if (isPlainObject(entries)) {
        for (const [rawKey, rawEntry] of Object.entries(entries)) {
            const key = normalizeActorKey(rawKey);
            const entry = sanitizeAvatarEntry(rawEntry, fallbackNow);
            if (key && entry) list.push([key, entry]);
        }
    }
    return list;
}

/**
 * Normalize movie upsert input into sanitized `[code, entry]` pairs.
 * @param {unknown} entries
 * @param {number} fallbackNow
 * @returns {Array<[string, One115SummaryMovieEntry]>}
 */
function normalizeMovieInputs(entries, fallbackNow) {
    /** @type {Array<[string, One115SummaryMovieEntry]>} */
    const list = [];
    if (Array.isArray(entries)) {
        for (const item of entries) {
            if (!isPlainObject(item)) continue;
            const entry = sanitizeMovieEntry(normalizeCodeKey(item.code), item, fallbackNow);
            if (entry) list.push([entry.code, entry]);
        }
        return list;
    }
    if (isPlainObject(entries)) {
        for (const [rawKey, rawEntry] of Object.entries(entries)) {
            const entry = sanitizeMovieEntry(normalizeCodeKey(rawKey), rawEntry, fallbackNow);
            if (entry) list.push([entry.code, entry]);
        }
    }
    return list;
}

/**
 * Device-local bounded cross-origin read-only summary bridge for `115.com`.
 * Stores strictly sanitized public avatar/movie metadata in `jhs_one15_web_summary_v1`.
 */
export class One115WebSummaryService {
    /** @param {{ storage: SummaryGmStoragePort, now?: () => number, logger?: Pick<Console, "warn"> }} deps */
    constructor({ storage, now = () => Date.now(), logger }) {
        this.storage = storage;
        this.now = now;
        this.logger = logger;
        this.readonlyLocked = false;
    }

    /** @returns {{ readonlyLocked: boolean, updatedAt: number, avatars: Record<string, One115SummaryAvatarEntry>, movies: Record<string, One115SummaryMovieEntry> }} */
    #loadState() {
        const state = parseSummaryPayload(this.storage.getValue(ONE115_WEB_SUMMARY_KEY, null), this.now());
        if (state.readonlyLocked && !this.readonlyLocked) {
            this.logger?.warn?.("[One115WebSummaryService] unsupported or corrupt payload; locking read-only");
        }
        this.readonlyLocked = state.readonlyLocked;
        return state;
    }

    /** @param {Record<string, One115SummaryAvatarEntry>} avatars @param {Record<string, One115SummaryMovieEntry>} movies @param {number} updatedAt */
    #persist(avatars, movies, updatedAt) {
        const prunedAvatars = pruneByUpdatedAt(avatars, MAX_ONE115_SUMMARY_AVATARS);
        const prunedMovies = pruneByUpdatedAt(movies, MAX_ONE115_SUMMARY_MOVIES);
        this.storage.setValue(ONE115_WEB_SUMMARY_KEY, {
            version: ONE115_WEB_SUMMARY_VERSION,
            updatedAt,
            avatars: prunedAvatars,
            movies: prunedMovies,
        });
        return { avatars: Object.keys(prunedAvatars).length, movies: Object.keys(prunedMovies).length };
    }

    /** @returns {One115SummarySnapshot} */
    read() {
        const state = this.#loadState();
        if (state.readonlyLocked) {
            return {
                version: ONE115_WEB_SUMMARY_VERSION,
                updatedAt: 0,
                avatars: {},
                movies: {},
                readonlyLocked: true,
            };
        }
        return {
            version: ONE115_WEB_SUMMARY_VERSION,
            updatedAt: state.updatedAt,
            avatars: cloneAvatars(state.avatars),
            movies: cloneMovies(state.movies),
        };
    }

    /** @param {unknown} actorName @returns {One115SummaryAvatarEntry | null} */
    getAvatar(actorName) {
        const key = normalizeActorKey(actorName);
        if (!key) return null;
        const state = this.#loadState();
        if (state.readonlyLocked) return null;
        const found = state.avatars[key];
        return found ? { url: found.url, updatedAt: found.updatedAt } : null;
    }

    /** @param {unknown} code @returns {One115SummaryMovieEntry | null} */
    getMovie(code) {
        const key = normalizeCodeKey(code);
        if (!key) return null;
        const state = this.#loadState();
        if (state.readonlyLocked) return null;
        const found = state.movies[key];
        return found ? cloneMovies({ [key]: found })[key] : null;
    }

    /** @param {unknown} entries @returns {SummaryWriteResult} */
    upsertActors(entries) {
        const state = this.#loadState();
        if (state.readonlyLocked) return { ok: false, reason: "readonly-locked" };
        const now = this.now();
        const updates = normalizeActorInputs(entries, now);
        if (!updates.length) {
            return { ok: true, count: 0, avatars: Object.keys(state.avatars).length, movies: Object.keys(state.movies).length };
        }
        for (const [key, entry] of updates) state.avatars[key] = entry;
        const counts = this.#persist(state.avatars, state.movies, now);
        return { ok: true, count: updates.length, ...counts };
    }

    /** @param {unknown} entries @returns {SummaryWriteResult} */
    upsertMovies(entries) {
        const state = this.#loadState();
        if (state.readonlyLocked) return { ok: false, reason: "readonly-locked" };
        const now = this.now();
        const updates = normalizeMovieInputs(entries, now);
        if (!updates.length) {
            return { ok: true, count: 0, avatars: Object.keys(state.avatars).length, movies: Object.keys(state.movies).length };
        }
        for (const [key, entry] of updates) state.movies[key] = entry;
        const counts = this.#persist(state.avatars, state.movies, now);
        return { ok: true, count: updates.length, ...counts };
    }

    /** @param {{ avatars?: unknown, movies?: unknown }} [input] @returns {SummaryWriteResult} */
    rebuild(input = {}) {
        const state = this.#loadState();
        if (state.readonlyLocked) return { ok: false, reason: "readonly-locked" };
        const now = this.now();
        /** @type {Record<string, One115SummaryAvatarEntry>} */
        const avatars = {};
        for (const [key, entry] of normalizeActorInputs(input.avatars, now)) {
            avatars[key] = entry;
        }
        /** @type {Record<string, One115SummaryMovieEntry>} */
        const movies = {};
        for (const [key, entry] of normalizeMovieInputs(input.movies, now)) {
            movies[key] = entry;
        }
        const counts = this.#persist(avatars, movies, now);
        return { ok: true, count: counts.avatars + counts.movies, ...counts };
    }

    clear() {
        this.storage.removeValue(ONE115_WEB_SUMMARY_KEY);
        this.readonlyLocked = false;
    }
}
