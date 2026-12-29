// @ts-check

import { extractLocal115Code } from "./one-one-five-organize-rules.js";

/** @typedef {"strong" | "weak" | "none"} ActorMatchLevel */
/** @typedef {"exact" | "prefix" | "folderPrefix" | "substring" | "containedInActor" | "none"} ActorMatchType */
/** @typedef {{ score: number, level: ActorMatchLevel, matchType: ActorMatchType, matchedVariant: string }} ActorFolderScore */
/** @typedef {{ name?: unknown, allName?: unknown, actressProfile?: { matchedName?: unknown } | null }} FavoriteActressLike */
/** @typedef {Readonly<{ entries: Readonly<Record<string, readonly string[]>>, size: number, get: (name: unknown) => readonly string[] }>} ActorAliasGraph */
/** @typedef {{ folderId?: string | number, name?: string, path?: string, parentFolderId?: string | number, [key: string]: any }} ActorFolderEntry */
/** @typedef {ActorFolderEntry & ActorFolderScore} ActorFolderCandidate */
/** @typedef {{ matchedActor: string, strong: boolean, candidates: ActorFolderCandidate[] }} ActorCandidatePickResult */
/** @typedef {{ selfOrExcluded: number, codeFolder: number, downloadFolder: number, total: number }} ActorFolderFilterStats */
/** @typedef {{ kept: ActorFolderEntry[], stats: ActorFolderFilterStats }} ActorFolderFilterResult */

export const ACTOR_STRONG_MATCH_SCORE = 88;

export const ACTOR_MATCH_SCORES = Object.freeze(/** @type {const} */ ({
    exact: 100,
    prefix: 88,
    folderPrefix: 74,
    substring: 70,
    containedInActor: 58,
}));

const NON_CORE_CHARS_RE = /[^\p{L}\p{N}]+/gu;
const TRAILING_YEAR_OR_INDEX_RE = /(?:\s+(?:[（(【\[](?:(?:19|20)\d{2}|\d{1,2})[)）】\]]|(?:19|20)\d{2}|\d{1,2})|\s*[（(【\[](?:(?:19|20)\d{2}|\d{1,2})[)）】\]])\s*$/u;

/** @type {ReadonlySet<string>} */
export const DEFAULT_DOWNLOAD_FOLDER_NAMES = Object.freeze(
    new Set(["云下载", "雲下載", "clouddownload"].map((n) => normActorFolderName(n))),
);
const SHORT_ASCII_ALNUM_RE = /^[a-z0-9]{1,4}$/;
const LEADING_NOISE_RE = /^[^\p{L}\p{N}]+/u;
const BRACKET_CONTENT_RE = /[（(][^（）()]*[)）]|[\[【][^\]】]*[\]】]/gu;
const LABEL_PREFIX_RE = /^(?:出演|演员|演員|女優|女优|主演|Actor|Actors|Cast|CV)\s*[:：]\s*/iu;
const TRAILING_CV_RE = /\s*CV\s*[:：].*$/iu;
const LEADING_HAN_RE = /^(\p{Script=Han}{2,})/u;
const WORD_SPLIT_RE = /[\s\u3000\-_/·・]+/u;
const ALIAS_SPLIT_RE = /[,，;；|]/u;
const DETAIL_LABEL_RE = /(?:(?:出演|演员|演員|女優|女优|主演)|(?<![a-z])(?<!voice\s+)(?:Actors?|Cast))\s*[:：]\s*/giu;
const NEXT_META_LABEL_RE = /\s+(?:制作|製作|发行|發行|导演|導演|監督|时长|時長|分类|分類|标签|標籤|系列|シリーズ|メーカー|レーベル|スタジオ|発売|発売日|収録時間|ジャンル|品番|ID|URL|Date|Release|Studio|Maker|Label|Series|Director|Genre|Tags|Duration|Length)\s*[:：]/iu;
const DETAIL_NAME_SPLIT_RE = /[,，、/／;；|]/u;
const EMPTY_PLACEHOLDER_RE = /^(?:n\/?a|na|none|null|undefined|unknown|未知|暂无|暫無|無|无|なし|-+)$/iu;
const NONE_SCORE = Object.freeze(/** @type {ActorFolderScore} */ ({
    score: 0,
    level: "none",
    matchType: "none",
    matchedVariant: "",
}));

/** @param {string} value @returns {string} */
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** @param {unknown} value @returns {string} */
function toNormalizedRaw(value) {
    return typeof value === "string" ? value.normalize("NFKC").toLowerCase() : "";
}

/** @param {string} token @returns {string} */
function buildShortTokenPattern(token) {
    return token.split("").map(escapeRegex).join("[.·・]?");
}

/** @param {string} rawText @param {string} token @returns {boolean} */
function hasRawPrefixWordBoundary(rawText, token) {
    const stripped = rawText.replace(LEADING_NOISE_RE, "");
    return new RegExp(`^${buildShortTokenPattern(token)}(?![a-z0-9])`).test(stripped);
}

/** @param {string} rawText @param {string} token @returns {boolean} */
function hasRawSubstringWordBoundary(rawText, token) {
    return new RegExp(`(?<![a-z0-9])${buildShortTokenPattern(token)}(?![a-z0-9])`).test(rawText);
}

/** @param {unknown} value @returns {string} */
function normalizeFolderId(value) {
    if (value == null) return "";
    return String(value).trim();
}

/** @param {ReadonlySet<string | number> | readonly (string | number)[] | null | undefined} ids @returns {Set<string>} */
function toNormalizedFolderIdSet(ids) {
    /** @type {Set<string>} */
    const out = new Set();
    const raw = ids instanceof Set ? ids : (Array.isArray(ids) ? ids : []);
    for (const id of raw) {
        const normalized = normalizeFolderId(id);
        if (normalized) out.add(normalized);
    }
    return out;
}

/** @param {unknown} raw @returns {string[]} */
function normalizePathSegments(raw) {
    if (typeof raw !== "string") return [];
    return raw.replace(/\\/g, "/").split("/").map((s) => s.trim()).filter(Boolean).map((s) => normActorFolderName(s));
}

/**
 * Check whether a path starts with all normalized segments of prefix on strict segment boundaries.
 * @param {unknown} path
 * @param {unknown} prefix
 * @returns {boolean}
 */
export function isPathUnderPrefix(path, prefix) {
    const pathSegs = normalizePathSegments(path);
    const prefixSegs = normalizePathSegments(prefix);
    if (!pathSegs.length || !prefixSegs.length || pathSegs.length < prefixSegs.length) return false;
    return prefixSegs.every((seg, i) => Boolean(seg) && pathSegs[i] === seg);
}

/**
 * Check whether the leading path segment matches any default download folder name.
 * @param {unknown} path
 * @param {ReadonlySet<string>} [downloadFolderNames]
 * @returns {boolean}
 */
export function isUnderDefaultDownloadPath(path, downloadFolderNames = DEFAULT_DOWNLOAD_FOLDER_NAMES) {
    const segs = normalizePathSegments(path);
    return segs.length > 0 && Boolean(segs[0]) && downloadFolderNames.has(segs[0]);
}

/**
 * Check whether a single folder name matches any default download folder name after normalization.
 * @param {unknown} name
 * @param {ReadonlySet<string>} [downloadFolderNames]
 * @returns {boolean}
 */
export function isDefaultDownloadFolderName(name, downloadFolderNames = DEFAULT_DOWNLOAD_FOLDER_NAMES) {
    const norm = normActorFolderName(name);
    return Boolean(norm) && downloadFolderNames.has(norm);
}

/**
 * Detect whether a folder name represents a coded media work directory.
 * Exempts actor names followed by a whitespace- or bracket-separated trailing year (1900-2099) or 1-2 digit index.
 * @param {unknown} name
 * @param {readonly string[] | null | undefined} [variants]
 * @returns {boolean}
 */
export function isCodeWorkFolderName(name, variants = []) {
    const raw = typeof name === "string" ? name.trim() : "";
    if (!raw || !extractLocal115Code(raw)) return false;
    if (Array.isArray(variants) && variants.length > 0) {
        const base = raw.replace(TRAILING_YEAR_OR_INDEX_RE, "").trim();
        if (base && base !== raw && !/[-_./·・‐‑‒–—―﹘﹣－]+$/u.test(base.normalize("NFKC")) && !extractLocal115Code(base)) {
            const normBase = normActorFolderName(base);
            if (normBase && variants.some((variant) => typeof variant === "string" && normActorFolderName(variant) === normBase)) {
                return false;
            }
        }
    }
    return true;
}

/**
 * Filter candidate actor folder entries while preserving input order and original object references.
 * Each filtered entry is counted once under the priority order: selfOrExcluded > downloadFolder > codeFolder.
 * @param {readonly ActorFolderEntry[] | null | undefined} folders
 * @param {{
 *   excludeFolderIds?: ReadonlySet<string | number> | readonly (string | number)[],
 *   excludeSubtreeRootIds?: ReadonlySet<string | number> | readonly (string | number)[],
 *   excludeCodeFolders?: boolean,
 *   excludeDefaultDownload?: boolean,
 *   defaultDownloadFolderId?: string | number,
 *   downloadFolderNames?: ReadonlySet<string>,
 *   variants?: readonly string[],
 * }} [options]
 * @returns {ActorFolderFilterResult}
 */
export function filterActorFolderEntries(folders, options = {}) {
    /** @type {ActorFolderFilterStats} */
    const stats = {
        selfOrExcluded: 0,
        codeFolder: 0,
        downloadFolder: 0,
        total: 0,
    };
    if (!Array.isArray(folders) || folders.length === 0) {
        return { kept: [], stats };
    }

    const excludeFolderIds = toNormalizedFolderIdSet(options.excludeFolderIds);
    const excludeSubtreeRootIds = toNormalizedFolderIdSet(options.excludeSubtreeRootIds);
    const excludeCodeFolders = options.excludeCodeFolders !== false;
    const excludeDefaultDownload = options.excludeDefaultDownload !== false;
    const defaultDownloadFolderId = normalizeFolderId(options.defaultDownloadFolderId);
    const downloadFolderNames = options.downloadFolderNames instanceof Set
        ? options.downloadFolderNames
        : DEFAULT_DOWNLOAD_FOLDER_NAMES;
    const variants = Array.isArray(options.variants) ? options.variants : [];

    /** @type {ActorFolderEntry[]} */
    const kept = [];
    for (const folder of folders) {
        if (!folder || typeof folder !== "object") continue;
        const folderId = normalizeFolderId(folder.folderId);
        const parentFolderId = normalizeFolderId(folder.parentFolderId);
        if (
            (folderId && (excludeFolderIds.has(folderId) || excludeSubtreeRootIds.has(folderId)))
            || (parentFolderId && excludeSubtreeRootIds.has(parentFolderId))
        ) {
            stats.selfOrExcluded += 1;
            continue;
        }
        if (
            excludeDefaultDownload
            && (
                (defaultDownloadFolderId && (folderId === defaultDownloadFolderId || parentFolderId === defaultDownloadFolderId))
                || isDefaultDownloadFolderName(folder.name, downloadFolderNames)
            )
        ) {
            stats.downloadFolder += 1;
            continue;
        }
        if (excludeCodeFolders && isCodeWorkFolderName(folder.name, variants)) {
            stats.codeFolder += 1;
            continue;
        }
        kept.push(folder);
    }

    stats.total = stats.selfOrExcluded + stats.downloadFolder + stats.codeFolder;
    return { kept, stats };
}

/**
 * Normalize an actor or folder name by applying NFKC + lowercase and stripping whitespace/punctuation.
 * @param {unknown} value
 * @returns {string}
 */
export function normActorFolderName(value) {
    if (typeof value !== "string") return "";
    return value.normalize("NFKC").toLowerCase().replace(NON_CORE_CHARS_RE, "");
}

/**
 * Clean a single actor name for search variant generation.
 * @param {unknown} value
 * @returns {string}
 */
function cleanActorVariantText(value) {
    if (typeof value !== "string") return "";
    let text = value.replace(LABEL_PREFIX_RE, "").trim();
    let prev = "";
    while (text !== prev) {
        prev = text;
        text = text.replace(BRACKET_CONTENT_RE, " ");
    }
    text = text.replace(TRAILING_CV_RE, "").trim();
    return text.replace(LABEL_PREFIX_RE, "").replace(/\s+/gu, " ").trim();
}

/**
 * Collect alias groups from favorite_actresses records or array.
 * @param {unknown} favoriteActresses
 * @returns {string[][]}
 */
function collectFavoriteGroups(favoriteActresses) {
    /** @type {unknown[]} */
    let items = [];
    if (Array.isArray(favoriteActresses)) {
        items = favoriteActresses;
    } else if (favoriteActresses && typeof favoriteActresses === "object") {
        items = Object.values(favoriteActresses);
    }
    /** @type {string[][]} */
    const groups = [];
    for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const record = /** @type {FavoriteActressLike} */ (item);
        /** @type {string[]} */
        const members = [];
        if (typeof record.name === "string" && record.name.trim()) members.push(record.name.trim());
        if (Array.isArray(record.allName)) {
            for (const alias of record.allName) {
                if (typeof alias === "string" && alias.trim()) members.push(alias.trim());
            }
        }
        const matchedName = record.actressProfile?.matchedName;
        if (typeof matchedName === "string" && matchedName.trim()) members.push(matchedName.trim());
        if (members.length >= 2) groups.push(members);
    }
    return groups;
}

/**
 * Collect alias groups from extraAliases (string[][] or Record<string, string[]>).
 * @param {unknown} extraAliases
 * @returns {string[][]}
 */
function collectExtraGroups(extraAliases) {
    /** @type {string[][]} */
    const groups = [];
    if (Array.isArray(extraAliases)) {
        for (const group of extraAliases) {
            if (!Array.isArray(group)) continue;
            const members = group
                .filter((entry) => typeof entry === "string")
                .map((entry) => entry.trim())
                .filter(Boolean);
            if (members.length >= 2) groups.push(members);
        }
    } else if (extraAliases && typeof extraAliases === "object") {
        for (const [key, value] of Object.entries(extraAliases)) {
            if (!Array.isArray(value)) continue;
            const members = [key.trim(), ...value
                .filter((entry) => typeof entry === "string")
                .map((entry) => entry.trim())]
                .filter(Boolean);
            if (members.length >= 2) groups.push(members);
        }
    }
    return groups;
}

/**
 * Read aliases for an actor name from a graph built by parseMultilineActorAliases.
 * @param {unknown} name
 * @param {ActorAliasGraph | Readonly<Record<string, readonly string[]>> | ReadonlyMap<string, readonly string[]> | null | undefined} aliasGraph
 * @returns {readonly string[]}
 */
export function getActorAliases(name, aliasGraph) {
    const key = normActorFolderName(name);
    if (!key || key.length < 2 || !aliasGraph) return Object.freeze([]);
    if (aliasGraph instanceof Map) {
        const hit = aliasGraph.get(key);
        return Array.isArray(hit) ? hit : Object.freeze([]);
    }
    if (typeof aliasGraph === "object" && "entries" in aliasGraph && aliasGraph.entries && typeof aliasGraph.entries === "object") {
        const entries = /** @type {Record<string, readonly string[]>} */ (aliasGraph.entries);
        return Object.hasOwn(entries, key) ? entries[key] : Object.freeze([]);
    }
    if (typeof aliasGraph === "object" && Object.hasOwn(aliasGraph, key)) {
        const hit = /** @type {Record<string, unknown>} */ (aliasGraph)[key];
        return Array.isArray(hit) ? /** @type {readonly string[]} */ (hit) : Object.freeze([]);
    }
    return Object.freeze([]);
}

/**
 * Parse multiline actor aliases and merge favoriteActresses / extraAliases into an immutable bidirectional graph.
 * Single-character and empty normalized keys are ignored as bridges to prevent transitive black holes.
 * @param {unknown} raw
 * @param {{ favoriteActresses?: unknown, extraAliases?: unknown }} [options]
 * @returns {ActorAliasGraph}
 */
export function parseMultilineActorAliases(raw, options = {}) {
    /** @type {string[][]} */
    const groups = [];
    if (typeof raw === "string" && raw) {
        for (const rawLine of raw.split(/\r?\n/u)) {
            const line = rawLine.trim();
            if (!line || line.startsWith("#")) continue;
            const eqMatch = line.match(/[=＝]/u);
            /** @type {string[]} */
            let members = [];
            if (eqMatch && eqMatch.index !== undefined) {
                const heads = line.slice(0, eqMatch.index)
                    .split(ALIAS_SPLIT_RE)
                    .map((part) => part.trim())
                    .filter(Boolean);
                const tail = line.slice(eqMatch.index + 1)
                    .split(ALIAS_SPLIT_RE)
                    .map((part) => part.trim())
                    .filter(Boolean);
                if (heads.length > 0 && tail.length > 0) members = [...heads, ...tail];
            } else {
                members = line.split(ALIAS_SPLIT_RE).map((part) => part.trim()).filter(Boolean);
            }
            if (members.length >= 2) groups.push(members);
        }
    }
    groups.push(...collectFavoriteGroups(options.favoriteActresses));
    groups.push(...collectExtraGroups(options.extraAliases));

    /** @type {Map<string, string>} */
    const parent = new Map();
    /** @type {Map<string, string[]>} */
    const rawNamesByNorm = new Map();
    /** @type {string[]} */
    const insertionOrder = [];

    /** @param {string} key @returns {string} */
    const find = (key) => {
        let root = key;
        while (parent.get(root) !== root) root = /** @type {string} */ (parent.get(root));
        let cur = key;
        while (parent.get(cur) !== root) {
            const next = /** @type {string} */ (parent.get(cur));
            parent.set(cur, root);
            cur = next;
        }
        return root;
    };

    /** @param {string} left @param {string} right */
    const union = (left, right) => {
        const rootLeft = find(left);
        const rootRight = find(right);
        if (rootLeft !== rootRight) parent.set(rootRight, rootLeft);
    };

    for (const group of groups) {
        /** @type {string[]} */
        const validKeys = [];
        for (const member of group) {
            const key = normActorFolderName(member);
            // Ignore empty or single-char keys so they cannot bridge unrelated actors.
            if (key.length < 2) continue;
            if (!parent.has(key)) {
                parent.set(key, key);
                insertionOrder.push(key);
            }
            let bucket = rawNamesByNorm.get(key);
            if (!bucket) {
                bucket = [];
                rawNamesByNorm.set(key, bucket);
            }
            if (!bucket.includes(member)) bucket.push(member);
            if (!validKeys.includes(key)) validKeys.push(key);
        }
        if (validKeys.length >= 2) {
            const anchor = validKeys[0];
            for (let index = 1; index < validKeys.length; index += 1) {
                union(anchor, validKeys[index]);
            }
        }
    }

    /** @type {Map<string, string[]>} */
    const componentKeys = new Map();
    for (const key of insertionOrder) {
        const root = find(key);
        let list = componentKeys.get(root);
        if (!list) {
            list = [];
            componentKeys.set(root, list);
        }
        list.push(key);
    }

    /** @type {Record<string, readonly string[]>} */
    const entries = Object.create(null);
    let size = 0;
    for (const keys of componentKeys.values()) {
        if (keys.length < 2) continue;
        for (const selfKey of keys) {
            /** @type {string[]} */
            const aliases = [];
            /** @type {Set<string>} */
            const seenNorm = new Set([selfKey]);
            for (const otherKey of keys) {
                if (seenNorm.has(otherKey)) continue;
                seenNorm.add(otherKey);
                const firstRaw = rawNamesByNorm.get(otherKey)?.[0];
                if (firstRaw) aliases.push(firstRaw);
            }
            if (aliases.length > 0) {
                entries[selfKey] = Object.freeze(aliases);
                size += 1;
            }
        }
    }
    Object.freeze(entries);

    /** @type {ActorAliasGraph} */
    const graph = {
        entries,
        size,
        get(name) {
            return getActorAliases(name, graph);
        },
    };
    return Object.freeze(graph);
}

/**
 * Build ordered, deduplicated search variants for an actor name and its aliases.
 * @param {unknown} name
 * @param {ActorAliasGraph | Readonly<Record<string, readonly string[]>> | ReadonlyMap<string, readonly string[]> | null | undefined} [aliasGraph]
 * @returns {string[]}
 */
export function buildActorSearchVariants(name, aliasGraph) {
    /** @type {string[]} */
    const variants = [];
    /** @type {Set<string>} */
    const seenNorm = new Set();

    /** @param {string} candidate */
    const pushVariant = (candidate) => {
        const cleaned = candidate.trim();
        const norm = normActorFolderName(cleaned);
        if (norm.length < 2 || seenNorm.has(norm)) return;
        seenNorm.add(norm);
        variants.push(cleaned);
    };

    /** @param {unknown} source */
    const expandOne = (source) => {
        const cleaned = cleanActorVariantText(source);
        if (!cleaned) return;
        pushVariant(cleaned);
        const firstWord = cleaned.split(WORD_SPLIT_RE)[0] ?? "";
        if (firstWord.length >= 2) pushVariant(firstWord);
        const hanMatch = cleaned.match(LEADING_HAN_RE);
        if (hanMatch) pushVariant(hanMatch[1]);
    };

    const cleanedName = cleanActorVariantText(name);
    expandOne(cleanedName || name);
    for (const alias of getActorAliases(cleanedName, aliasGraph)) {
        expandOne(alias);
    }
    if (cleanedName !== name) {
        for (const alias of getActorAliases(name, aliasGraph)) {
            expandOne(alias);
        }
    }
    return variants;
}

/**
 * Score a folder name against actor search variants using the 5-tier scale.
 * Enforces raw ASCII word boundaries for 1-4 char alphanumeric tokens.
 * @param {unknown} folderName
 * @param {readonly string[] | null | undefined} variants
 * @returns {ActorFolderScore}
 */
export function scoreActorFolder(folderName, variants) {
    const rawFolder = toNormalizedRaw(folderName);
    const normFolder = normActorFolderName(folderName);
    if (!normFolder || !Array.isArray(variants) || variants.length === 0) {
        return NONE_SCORE;
    }

    const isShortFolderAscii = SHORT_ASCII_ALNUM_RE.test(normFolder);
    /** @type {ActorFolderScore} */
    let best = { score: 0, level: "none", matchType: "none", matchedVariant: "" };

    for (const variant of variants) {
        if (typeof variant !== "string") continue;
        const rawVariant = toNormalizedRaw(variant);
        const normVariant = normActorFolderName(variant);
        if (!normVariant) continue;

        /** @type {number} */
        let score = 0;
        /** @type {ActorMatchType} */
        let matchType = "none";
        const isShortVariantAscii = SHORT_ASCII_ALNUM_RE.test(normVariant);

        if (normFolder === normVariant) {
            score = ACTOR_MATCH_SCORES.exact;
            matchType = "exact";
        } else if (
            normFolder.startsWith(normVariant)
            && (!isShortVariantAscii || hasRawPrefixWordBoundary(rawFolder, normVariant))
        ) {
            score = ACTOR_MATCH_SCORES.prefix;
            matchType = "prefix";
        } else if (
            normFolder.length >= 2
            && normVariant.startsWith(normFolder)
            && (!isShortFolderAscii || hasRawPrefixWordBoundary(rawVariant, normFolder))
        ) {
            score = ACTOR_MATCH_SCORES.folderPrefix;
            matchType = "folderPrefix";
        } else if (
            normFolder.includes(normVariant)
            && (!isShortVariantAscii || hasRawSubstringWordBoundary(rawFolder, normVariant))
        ) {
            score = ACTOR_MATCH_SCORES.substring;
            matchType = "substring";
        } else if (
            normFolder.length >= 2
            && normVariant.includes(normFolder)
            && (!isShortFolderAscii || hasRawSubstringWordBoundary(rawVariant, normFolder))
        ) {
            score = ACTOR_MATCH_SCORES.containedInActor;
            matchType = "containedInActor";
        }

        if (score > best.score) {
            best = {
                score,
                level: score >= ACTOR_STRONG_MATCH_SCORE ? "strong" : "weak",
                matchType,
                matchedVariant: variant,
            };
            if (score === ACTOR_MATCH_SCORES.exact) return best;
        }
    }

    return best.score > 0 ? best : NONE_SCORE;
}

/**
 * Extract, clean, and deduplicate actor names from detail page metadata text.
 * @param {unknown} text
 * @returns {string[]}
 */
export function extractActorsFromDetailText(text) {
    if (typeof text !== "string" || !text.trim()) return [];
    /** @type {string[]} */
    const actors = [];
    /** @type {Set<string>} */
    const seenNorm = new Set();

    for (const rawLine of text.split(/\r?\n/u)) {
        const line = rawLine.trim();
        if (!line) continue;
        DETAIL_LABEL_RE.lastIndex = 0;
        let match = DETAIL_LABEL_RE.exec(line);
        while (match) {
            const start = match.index + match[0].length;
            let segment = line.slice(start);
            const nextMeta = segment.match(NEXT_META_LABEL_RE);
            if (nextMeta && nextMeta.index !== undefined) {
                segment = segment.slice(0, nextMeta.index);
            }
            const nextActorLabel = segment.search(DETAIL_LABEL_RE);
            if (nextActorLabel >= 0) {
                segment = segment.slice(0, nextActorLabel);
            }
            const sanitizedSegment = segment.replace(/\bN\s*\/\s*A\b/giu, " ");
            for (const part of sanitizedSegment.split(DETAIL_NAME_SPLIT_RE)) {
                const cleaned = cleanActorVariantText(part);
                if (!cleaned || EMPTY_PLACEHOLDER_RE.test(cleaned)) continue;
                const norm = normActorFolderName(cleaned);
                if (norm.length < 2 || seenNorm.has(norm)) continue;
                seenNorm.add(norm);
                actors.push(cleaned);
            }
            DETAIL_LABEL_RE.lastIndex = start;
            match = DETAIL_LABEL_RE.exec(line);
        }
    }
    return actors;
}

/**
 * Score and rank candidate folders across actors in order.
 * Short-circuits immediately on the first actor that yields any strong match (>=88);
 * otherwise returns the first actor with weak matches.
 * @param {readonly unknown[] | null | undefined} actors
 * @param {readonly ActorFolderEntry[] | null | undefined} folders
 * @param {{ aliasGraph?: ActorAliasGraph | Readonly<Record<string, readonly string[]>> | ReadonlyMap<string, readonly string[]> | null, maxResults?: number, excludeFolderIds?: ReadonlySet<string | number> | readonly (string | number)[], excludeCodeFolders?: boolean }} [options]
 * @returns {ActorCandidatePickResult}
 */
export function rankAndPickActorCandidates(actors, folders, options = {}) {
    if (!Array.isArray(actors) || actors.length === 0 || !Array.isArray(folders) || folders.length === 0) {
        return { matchedActor: "", strong: false, candidates: [] };
    }

    if (typeof options.maxResults === "number" && Number.isFinite(options.maxResults) && options.maxResults <= 0) {
        return { matchedActor: "", strong: false, candidates: [] };
    }

    const aliasGraph = options.aliasGraph;
    const excludeCodeFolders = options.excludeCodeFolders === true;
    const maxResults = Number.isInteger(options.maxResults) && /** @type {number} */ (options.maxResults) > 0
        ? /** @type {number} */ (options.maxResults)
        : 6;
    const excluded = toNormalizedFolderIdSet(options.excludeFolderIds);

    /** @type {ActorCandidatePickResult | null} */
    let firstWeak = null;

    for (const rawActor of actors) {
        if (typeof rawActor !== "string") continue;
        const actor = rawActor.trim();
        if (!actor) continue;
        const variants = buildActorSearchVariants(actor, aliasGraph);
        if (variants.length === 0) continue;

        /** @type {ActorFolderCandidate[]} */
        const matched = [];
        let hasStrong = false;

        for (const folder of folders) {
            if (!folder || typeof folder !== "object") continue;
            const folderId = normalizeFolderId(folder.folderId);
            if (folderId && excluded.has(folderId)) continue;
            const name = typeof folder.name === "string" ? folder.name : "";
            if (!name) continue;
            if (excludeCodeFolders && isCodeWorkFolderName(name, variants)) continue;
            const scored = scoreActorFolder(name, variants);
            if (scored.score <= 0) continue;
            if (scored.score >= ACTOR_STRONG_MATCH_SCORE) hasStrong = true;
            matched.push({ ...folder, ...scored });
        }

        if (matched.length === 0) continue;
        matched.sort((left, right) => {
            if (right.score !== left.score) return right.score - left.score;
            const leftName = String(left.name ?? "");
            const rightName = String(right.name ?? "");
            if (leftName.length !== rightName.length) return leftName.length - rightName.length;
            return leftName.localeCompare(rightName);
        });

        const candidates = matched.slice(0, maxResults);
        if (hasStrong) {
            return { matchedActor: actor, strong: true, candidates };
        }
        if (!firstWeak) {
            firstWeak = { matchedActor: actor, strong: false, candidates };
        }
    }

    return firstWeak ?? { matchedActor: "", strong: false, candidates: [] };
}
