// @ts-check
import { defineIntegration } from "../../contracts/manifests.js";
import { SERVICE } from "../../contracts/tokens.js";
import { isNotFoundError } from "../../core/jhs-error.js";
import { parseWikipediaActressAliases, parseWikipediaActressPage } from "./parser.js";

/** @param {{request: (options: Record<string, any>, scope?: any) => Promise<any>}} http */
export function createWikipediaAdapter(http) {
    const requestPage = (/** @type {string} */ url, /** @type {any} */ scope) => http.request({
        providerId: "wikipedia", capability: "person.actress-info", method: "GET", url, responseType: "text", timeout: 15_000,
        urlPolicy: { trustClass: "builtin-public", hosts: ["ja.wikipedia.org"] },
    }, scope);

    const decodeUrlSafely = (/** @type {string} */ value) => {
        try { return decodeURIComponent(value); } catch { return value; }
    };

    return Object.freeze({
        contracts: ["ActressInfo"],
        /** @param {string} name */
        profileUrl(name) { return new URL(`/wiki/${encodeURIComponent(String(name))}`, "https://ja.wikipedia.org").href; },
        /** @param {string} name @param {{scope?: any}} [options] */
        async lookup(name, options = {}) {
            const requestedName = String(name ?? "").trim();
            if (!requestedName) return null;
            const url = this.profileUrl(requestedName);
            const response = await requestPage(url, options.scope);
            const finalUrl = response.finalUrl || url;
            const parsed = parseWikipediaActressPage(response.data, finalUrl, requestedName);
            if (parsed.info) return parsed.info;
            const decodedFinalUrl = decodeUrlSafely(finalUrl);
            if (requestedName.includes("_(AV女優)") || decodedFinalUrl.includes("_(AV女優)")) return null;
            for (const disambigUrl of parsed.disambigUrls) {
                try {
                    const candidate = await requestPage(disambigUrl, options.scope);
                    const candidateParsed = parseWikipediaActressPage(candidate.data, candidate.finalUrl || disambigUrl, requestedName);
                    if (candidateParsed.info) return candidateParsed.info;
                } catch (error) {
                    if (isNotFoundError(error)) continue;
                    throw error;
                }
            }
            return null;
        },
        /**
         * Read-only actress alias lookup reusing the existing Wikipedia GET policy and disambiguation guards.
         * Returns empty aliases on blank names, 404, non-matches, or unresolved disambiguation pages.
         * @param {string} name
         * @param {{scope?: any}} [options]
         * @returns {Promise<{matchedName: string, aliases: readonly string[], url: string}>}
         */
        async lookupActressAliases(name, options = {}) {
            const requestedName = String(name ?? "").trim();
            if (!requestedName) return Object.freeze({ matchedName: "", aliases: Object.freeze([]), url: "" });
            const url = this.profileUrl(requestedName);
            /** @type {any} */
            let response;
            try {
                response = await requestPage(url, options.scope);
            } catch (error) {
                if (isNotFoundError(error)) return Object.freeze({ matchedName: requestedName, aliases: Object.freeze([]), url });
                throw error;
            }
            const finalUrl = response.finalUrl || url;
            const directAliases = parseWikipediaActressAliases(response.data, requestedName, finalUrl);
            if (directAliases.length) {
                return Object.freeze({ matchedName: requestedName, aliases: Object.freeze(directAliases), url: finalUrl });
            }
            const decodedFinalUrl = decodeUrlSafely(finalUrl);
            if (requestedName.includes("_(AV女優)") || decodedFinalUrl.includes("_(AV女優)")) {
                return Object.freeze({ matchedName: requestedName, aliases: Object.freeze([]), url: finalUrl });
            }
            const parsed = parseWikipediaActressPage(response.data, finalUrl, requestedName);
            for (const disambigUrl of parsed.disambigUrls) {
                try {
                    const candidate = await requestPage(disambigUrl, options.scope);
                    const candidateUrl = candidate.finalUrl || disambigUrl;
                    const candidateAliases = parseWikipediaActressAliases(candidate.data, requestedName, candidateUrl);
                    if (candidateAliases.length) {
                        return Object.freeze({ matchedName: requestedName, aliases: Object.freeze(candidateAliases), url: candidateUrl });
                    }
                } catch (error) {
                    if (isNotFoundError(error)) continue;
                    throw error;
                }
            }
            return Object.freeze({ matchedName: requestedName, aliases: Object.freeze([]), url: finalUrl });
        },
    });
}

export default defineIntegration({
    id: "wikipedia", trustClass: "builtin-public", hosts: ["ja.wikipedia.org"], capabilities: ["person.actress-info"], requires: [SERVICE.http],
    createClient: (/** @type {any} */ dependencies) => Object.freeze({ http: dependencies[SERVICE.http] }),
    createAdapter: (/** @type {any} */ client) => createWikipediaAdapter(client.http), createHostAdapter: null,
    cachePolicy: { "person.actress-info": "none" }, quality: "silver",
});
