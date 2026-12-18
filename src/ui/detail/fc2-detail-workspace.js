// @ts-check

import { normalizeCarNum } from "../../core/constants.js";

/** @typedef {any} JQueryHandle Legacy jQuery runtime handle. */

const SENTINEL_TITLES = new Set(["无标题", "loading...", "加载中...", "加载中…"]);

/** @param {unknown} value @returns {string} */
function readNonEmptyString(value) {
    return typeof value === "string" ? value.trim() : "";
}

/** 清理哨兵标题词，返回有效标题或空串。 */
/** @param {unknown} value @returns {string} */
export function cleanWorkspaceMetadataTitle(value) {
    const trimmed = readNonEmptyString(value);
    if (!trimmed) return "";
    return SENTINEL_TITLES.has(trimmed.toLowerCase()) ? "" : trimmed;
}

/** 提取非空且不含哨兵占位词的影片元数据字段。 */
/** @param {unknown} value @returns {Record<string, unknown>} */
export function extractWorkspaceMovieMetadata(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const raw = /** @type {Record<string, unknown>} */ (value);
    /** @type {Record<string, unknown>} */
    const extracted = {};

    const title = cleanWorkspaceMetadataTitle(raw.title);
    if (title) extracted.title = title;

    const originalTitle = cleanWorkspaceMetadataTitle(raw.originalTitle);
    if (originalTitle) extracted.originalTitle = originalTitle;

    const coverUrl = readNonEmptyString(raw.coverUrl) || readNonEmptyString(raw.cover);
    if (coverUrl) extracted.coverUrl = coverUrl;

    const maker = readNonEmptyString(raw.maker);
    if (maker) extracted.maker = maker;

    const series = readNonEmptyString(raw.series);
    if (series) extracted.series = series;

    const releaseDate = readNonEmptyString(raw.releaseDate);
    const publishTime = readNonEmptyString(raw.publishTime);
    if (releaseDate) extracted.releaseDate = releaseDate;
    if (publishTime) extracted.publishTime = publishTime;
    if (releaseDate && !publishTime) extracted.publishTime = releaseDate;
    else if (publishTime && !releaseDate) extracted.releaseDate = publishTime;

    /** @type {any[]} */
    const cleanActors = [];
    if (Array.isArray(raw.actors)) {
        for (const item of raw.actors) {
            if (typeof item === "string") {
                const name = item.trim();
                if (name) cleanActors.push(name);
            } else if (item && typeof item === "object") {
                const record = /** @type {Record<string, unknown>} */ (item);
                const name = readNonEmptyString(record.name);
                if (name) cleanActors.push(Object.freeze({ ...record, name }));
            }
        }
        if (cleanActors.length) extracted.actors = Object.freeze(cleanActors);
    }

    const actress = readNonEmptyString(raw.actress);
    if (actress) {
        extracted.actress = actress;
    } else if (cleanActors.length) {
        const hasFemale = cleanActors.some(item => typeof item === "object" && item.gender === 0);
        const names = cleanActors
            .filter(item => typeof item === "string" || (hasFemale ? item.gender === 0 : item.gender !== 1))
            .map(item => typeof item === "string" ? item : String(item.name));
        if (names.length) extracted.actress = names.join(", ");
    }

    if (Array.isArray(raw.imageUrls)) {
        const urls = [...new Set(raw.imageUrls.map(readNonEmptyString).filter(Boolean))];
        if (urls.length) extracted.imageUrls = Object.freeze(urls);
    }

    if (Array.isArray(raw.tags)) {
        const tags = [...new Set(raw.tags.map(readNonEmptyString).filter(Boolean))];
        if (tags.length) extracted.tags = Object.freeze(tags);
    } else {
        const tagsText = readNonEmptyString(raw.tags);
        if (tagsText) extracted.tags = tagsText;
    }

    return extracted;
}

/** @typedef {import("../../core/movie-context.js").MovieContext} MovieContext */
/** @typedef {import("../../core/movie-context.js").MovieSurface} MovieSurface */

/** Keep the workspace context self-contained for legacy VM-loaded fixtures. */
/** @param {unknown} value @param {MovieSurface | string} [surface] @returns {MovieContext | null} */
function normalizeWorkspaceMovieContext(value, surface = "other") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const raw = /** @type {Record<string, unknown>} */ (value), carNum = normalizeCarNum(raw.carNum);
    if (!carNum) return null;
    const next = { ...raw };
    for (const key of ["title", "originalTitle", "coverUrl", "releaseDate", "publishTime", "maker", "series", "actress"]) {
        delete next[key];
    }
    if (Array.isArray(next.actors) && !next.actors.length) delete next.actors;
    if (Array.isArray(next.imageUrls) && !next.imageUrls.length) delete next.imageUrls;
    if (Array.isArray(next.tags) && !next.tags.length) delete next.tags;
    const cleanFields = extractWorkspaceMovieMetadata(raw);
    const movieId = typeof raw.movieId === "string" && raw.movieId.trim() ? raw.movieId.trim() : null;
    const resolvedSurface = /** @type {MovieSurface} */ (typeof raw.surface === "string" && raw.surface ? raw.surface : surface);
    return Object.freeze(/** @type {MovieContext} */ ({
        ...next,
        ...cleanFields,
        carNum,
        movieId,
        surface: resolvedSurface,
    }));
}

/** 将异步详情增量非空字段合并到工作区上下文，绝不以空值或哨兵覆盖已有有效值。 */
/** @param {unknown} baseContext @param {unknown} movie @param {MovieSurface | string} [surface] @returns {MovieContext | null} */
export function mergeWorkspaceMovieContext(baseContext, movie, surface = "other") {
    const normalizedBase = normalizeWorkspaceMovieContext(baseContext, surface);
    const patch = extractWorkspaceMovieMetadata(movie);
    if (!normalizedBase) {
        const carNum = movie && typeof movie === "object" ? /** @type {Record<string, unknown>} */ (movie).carNum : undefined;
        return normalizeWorkspaceMovieContext({ ...patch, carNum, surface }, surface);
    }
    return normalizeWorkspaceMovieContext({
        ...normalizedBase,
        ...patch,
        carNum: normalizedBase.carNum,
        surface: normalizedBase.surface || surface,
    }, surface);
}

/** 创建 FC2 自有详情壳，所有异步模块只写入固定插槽。 */
/** @param {{ carNum?: string, movieId?: string|null, url?: string, source?: string, mode?: string }} [options] */
export function createFc2DetailShell({ carNum = "", source = "fc2", mode = "dialog" } = {}) {
    const workspace = $('<div class="jhs-fc2-workspace jhs-ui"></div>').attr({
        "data-jhs-fc2-source": source,
        "data-jhs-fc2-mode": mode,
        "data-jhs-car-num": normalizeCarNum(carNum) || ""
    });
    const definitions = [ [ "summary", "影片概览" ], [ "gallery", "预览与剧照" ], [ "resources", "资源" ], [ "reviews", "评论" ], [ "related", "相关清单" ] ];
    definitions.forEach((([ name, title ]) => {
        const section = $('<section class="jhs-fc2-section"></section>').attr("data-jhs-section", name);
        const header = $('<header class="jhs-fc2-section__header"></header>'), heading = $("<h2></h2>").text(title), actions = $('<div class="jhs-fc2-section__actions"></div>').attr("data-jhs-section-actions", name);
        section.append(header.append(heading, actions), $('<div class="jhs-fc2-section__content"></div>').attr("data-jhs-slot", name)), workspace.append(section);
    }));
    return workspace;
}

/** 创建只属于单个 FC2 详情实例的生命周期和插槽上下文。 */
/** @param {JQueryHandle | Element} root @param {Record<string, unknown>} [options] */
export function createFc2DetailContext(root, options = {}) {
    const workspace = $(root).is(".jhs-fc2-workspace") ? $(root) : $(root).find(".jhs-fc2-workspace").first();
    let destroyed = !1;
    const namespace = `.jhsFc2Detail${Date.now()}${Math.random().toString(36).slice(2)}`, observers = new Set();
    const surface = options.mode === "dialog" ? "fc2-dialog" : "native-detail";
    const initialFields = extractWorkspaceMovieMetadata(options.initialMovie);
    const optionFields = extractWorkspaceMovieMetadata(options);
    const movieContext = normalizeWorkspaceMovieContext({
        ...options,
        ...initialFields,
        ...optionFields,
        carNum: options.carNum || workspace.attr("data-jhs-car-num"),
        detailUrl: options.url,
        surface,
    }, surface);
    const context = {
        ...options,
        movieContext,
        root: workspace,
        workspace,
        namespace,
        observers,
        getSlot: (/** @type {string} */ name) => workspace.find(`[data-jhs-slot="${name}"]`).first(),
        getSection: (/** @type {string} */ name) => workspace.find(`[data-jhs-section="${name}"]`).first(),
        isAlive: () => !destroyed && workspace[0]?.isConnected !== !1,
        addObserver(/** @type {{ disconnect?: () => void }} */ observer) { observer && observers.add(observer); return observer; },
        destroy() {
            if (destroyed) return;
            destroyed = !0, workspace.off(namespace).find("*").off(namespace), observers.forEach((observer => observer.disconnect?.())), observers.clear(), workspace.removeData("jhsFc2Context");
            workspace.find('[aria-busy="true"]').addBack('[aria-busy="true"]').attr("aria-busy", "false");
        }
    };
    workspace.data("jhsFc2Context", context).attr("data-jhs-surface", surface);
    movieContext && workspace.data("jhsMovieContext", movieContext);
    return context;
}
