// @ts-check

import { defineMovieDetail, defineMovieRef } from "../../contracts/models.js";
import { normalizeCarNum } from "../../core/movie-identity.js";
import { parseJavBusDetailMetadata } from "../../core/javbus-detail-metadata.js";

/** @param {any} page */
function resolveDocument(page) {
    if (typeof page?.querySelector === "function") return page;
    const candidate = page?.[0] ?? page?.get?.(0);
    if (typeof candidate?.querySelector === "function") return candidate;
    if (typeof candidate?.document?.querySelector === "function") return candidate.document;
    throw new TypeError("JavBus document is invalid");
}

/** @param {any} page @param {string} url */
export function readJavBusIdentifier(page, url) {
    if (typeof page?.find === "function") {
        return normalizeCarNum(page.find("span.header:contains('識別碼:')").parent().text().replace("識別碼:", ""))
            ?? normalizeCarNum(new URL(url).pathname.split("/").filter(Boolean).pop());
    }
    const document = resolveDocument(page);
    const label = [...document.querySelectorAll("span.header")].find((element) => element.textContent?.includes("識別碼"));
    return normalizeCarNum(label?.parentElement?.textContent?.replace("識別碼:", ""))
        ?? normalizeCarNum(new URL(url).pathname.split("/").filter(Boolean).pop());
}

/** @param {any} page @param {string} url */
export function parseJavBusMovieRef(page, url) {
    const carNum = readJavBusIdentifier(page, url);
    if (!carNum) throw new TypeError("JavBus movie identifier is missing");
    return defineMovieRef({ carNum, url: new URL(url).href });
}

/** @param {any} page @param {string} url */
export function parseJavBusMovieDetail(page, url) {
    const movieRef = parseJavBusMovieRef(page, url);
    const nativeDocument = resolveDocument(page);
    const metadata = parseJavBusDetailMetadata(nativeDocument, url);
    return defineMovieDetail({
        ...movieRef,
        title: metadata.title || movieRef.carNum,
        coverUrl: metadata.coverUrl || null,
        actors: metadata.actors,
        date: metadata.date,
        director: metadata.director,
        duration: metadata.duration,
        maker: metadata.maker,
        publisher: metadata.publisher,
        series: metadata.series,
        tags: metadata.tags,
        genres: metadata.genres,
        sampleImages: metadata.sampleImages,
        stills: metadata.sampleImages,
        providerId: "javbus",
    });
}
