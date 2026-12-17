// @ts-check
import { detectSite } from "../../core/site-context.js";

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGIN_PATH_RE = /^\/(?:login|users\/sign_in)\/?$/;
const ACCOUNT_PATH_RE = /^\/users(?:\/(?:settings|profile|edit|update|account))?\/?$/;
const NAV_LOGIN_SELECTOR = '#navbar-menu-user a[href="/login"],.navbar-menu-user a[href="/login"],#navbar-menu-user a[href="/users/sign_in"],.navbar-menu-user a[href="/users/sign_in"]';
const LOGOUT_SELECTOR = 'a[href="/logout"],a[href="/users/sign_out"],form[action="/logout"],form[action="/users/sign_out"]';
const LOGIN_SIGNAL_SELECTOR = 'form[action="/login"],form[action="/users/sign_in"],a[href="/login"],a[href="/users/sign_in"]';
const GENERIC_NAV_LABELS = new Set(["个人资料", "個人資料", "个人中心", "個人中心", "账号设置", "帳號設置", "账户设置", "帳戶設置", "设置", "設置", "我的", "profile", "settings", "account", "user", "users"]);
/** @param {string} html @param {string} _url */
const browserDocument = (html, _url) => new DOMParser().parseFromString(html, "text/html");
/** @param {string} origin */
function webOrigin(origin) {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.username || url.password || !detectSite(url).isJavDB) throw new Error("清单请求需要当前 JavDB HTTPS 来源");
    return url.origin;
}

/** @param {string} email */
function maskEmail(email) {
    return `${email.slice(0, 1)}***@${email.split("@")[1]}`;
}

/** @param {Document} doc @param {string} base */
function readNavbarAccountLinks(doc, base) {
    return [...doc.querySelectorAll("#navbar-menu-user a[href],.navbar-menu-user a[href]")]
        .filter(link => {
            try {
                const target = new URL(link.getAttribute("href") || "", base);
                return target.origin === base && /^\/users\/(?:settings|profile|edit|account)\/?$/.test(target.pathname);
            } catch { return false; }
        });
}

/** @param {Document} doc @param {string} base */
function readAccountForms(doc, base) {
    const forms = [];
    for (const form of doc.querySelectorAll("form[action]")) {
        let action;
        try { action = new URL(form.getAttribute("action") || "", base); } catch { continue; }
        const method = form.querySelector('input[name="_method"]')?.getAttribute("value")?.toLowerCase() || "";
        const path = action.pathname.replace(/\/+$/, "");
        if (action.origin !== base || !ACCOUNT_PATH_RE.test(action.pathname)) continue;
        if (path === "/users" && !["patch", "put"].includes(method)) continue;
        forms.push(form);
    }
    return forms;
}

/** Extract stable account identity from an authenticated JavDB HTML document.
 * @param {Document} doc @param {string} origin
 * @returns {{identity: string, label: string} | null}
 */
export function readJavDbWebAccountIdentity(doc, origin) {
    const base = webOrigin(origin);
    if (doc.querySelector(NAV_LOGIN_SELECTOR)) return null;
    const ids = new Set([...doc.querySelectorAll('meta[name="current-user-id"],[data-current-user-id],#navbar-menu-user [data-user-id],.navbar-menu-user [data-user-id]')]
        .map(node => node.getAttribute("content") || node.getAttribute("data-current-user-id") || node.getAttribute("data-user-id") || "")
        .filter(value => ID.test(value)));
    if (ids.size > 1) return null;

    const navbarLinks = readNavbarAccountLinks(doc, base);
    const accountForms = readAccountForms(doc, base);
    const hasExplicitMarker = ids.size === 1 || Boolean(doc.querySelector('meta[name="current-user-email"],[data-current-user-email],[data-current-user-name]'));
    const authenticated = navbarLinks.length > 0 || Boolean(doc.querySelector(LOGOUT_SELECTOR)) || accountForms.length > 0 || hasExplicitMarker;
    if (!authenticated && doc.querySelector(LOGIN_SIGNAL_SELECTOR)) return null;

    if (ids.size === 1) {
        const value = [...ids][0];
        const label = doc.querySelector('#navbar-menu-user [data-user-id],.navbar-menu-user [data-user-id],[data-current-user-name]')?.textContent?.trim() || `网页账号 ${value}`;
        return { identity: `id:${value}`, label };
    }

    /** @type {{identity: string, label: string}[]} */
    const identities = [];
    for (const form of accountForms) {
        const id = form.querySelector('input[name="user[id]"]')?.getAttribute("value");
        const email = form.querySelector('input[name="user[email]"],input[name="email"]')?.getAttribute("value")?.trim();
        const username = form.querySelector('input[name="user[username]"],input[name="user[name]"],input[name="user[nickname]"],input[name="username"]')?.getAttribute("value")?.trim();
        if (id && ID.test(id)) identities.push({ identity: `id:${id}`, label: `网页账号 ${id}` });
        else if (email && EMAIL.test(email)) identities.push({ identity: `email:${email}`, label: maskEmail(email) });
        else if (username && username.length <= 128 && !GENERIC_NAV_LABELS.has(username.toLowerCase())) identities.push({ identity: `name:${username}`, label: username });
    }
    if (identities.length === 1) return identities[0];
    if (identities.length > 1) return null;
    if (!authenticated) return null;

    const emails = new Set([...doc.querySelectorAll('meta[name="current-user-email"],[data-current-user-email]')]
        .map(node => (node.getAttribute("content") || node.getAttribute("data-current-user-email") || "").trim())
        .filter(value => EMAIL.test(value)));
    if (emails.size === 1) {
        const email = [...emails][0];
        return { identity: `email:${email}`, label: maskEmail(email) };
    }
    if (emails.size > 1) return null;

    const names = new Set([
        ...[...doc.querySelectorAll('[data-current-user-name]')].map(node => (node.getAttribute("data-current-user-name") || node.textContent || "").trim()),
        ...navbarLinks.map(link => (link.textContent || "").replace(/\s+/g, " ").trim()),
    ].filter(value => value && value.length <= 128 && !GENERIC_NAV_LABELS.has(value.toLowerCase())));
    if (names.size === 1) {
        const name = [...names][0];
        return { identity: `name:${name}`, label: name };
    }
    return null;
}

/** @param {string} html @param {string} origin */
export function parseJavDbWebAccount(html, origin, documentFrom = browserDocument) {
    const base = webOrigin(origin), doc = documentFrom(html, base);
    const csrf = doc.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";
    if (!csrf || /[\r\n]/.test(csrf) || csrf.length > 4096) return null;
    const identity = readJavDbWebAccountIdentity(doc, base);
    return identity ? { ...identity, csrf } : null;
}

/** @param {any} payload @param {string} currentUrl @param {string | null} videoId */
export function parseJavDbListPage(payload, currentUrl, videoId, documentFrom = browserDocument) {
    const base = new URL(currentUrl);
    webOrigin(base.origin);
    if (!payload || typeof payload.lists !== "string" || payload.page != null && typeof payload.page !== "string") throw new Error("清单目录响应格式无效");
    const doc = documentFrom(payload.lists, base.href);
    const inputs = [...doc.querySelectorAll('input[type="checkbox"][data-list-id]')];
    if (payload.lists.trim() && !inputs.length || doc.querySelector('form[action="/login"],form[action="/users/sign_in"]')) throw new Error("未读取到有效清单，请确认网页登录状态");
    const lists = inputs.map(input => {
        const id = input.getAttribute("data-list-id") || "", label = input.closest("label")?.cloneNode(true);
        if (!label || !ID.test(id)) throw new Error("清单条目缺少可靠标识或名称");
        const element = /** @type {Element} */ (label);
        element.querySelectorAll("input").forEach(node => node.remove());
        const countNode = element.querySelector(".jhs-list-item__count,[data-list-count],.count") || [...element.querySelectorAll("span")].find(node => /^\s*[(（]?\s*\d+\s*(?:部(?:影片)?)?\s*[)）]?\s*$/.test(node.textContent || ""));
        const number = countNode?.textContent?.match(/\d+/)?.[0];
        countNode?.remove();
        const name = element.textContent?.replace(/\s+/g, " ").trim() || "";
        if (!name) throw new Error("清单条目缺少名称");
        return { id, name, count: number && Number.isSafeInteger(Number(number)) ? Number(number) : null, checked: input.hasAttribute("checked"), disabled: input.hasAttribute("disabled") };
    });
    const pagination = documentFrom(payload.page || "", base.href);
    const links = [...pagination.querySelectorAll('a[rel~="next"][href]')];
    if (links.length > 1) throw new Error("清单分页存在多个下一页");
    let nextUrl = null;
    if (links.length) {
        const next = new URL(links[0].getAttribute("href") || "", base);
        if (next.origin !== base.origin || next.pathname !== "/users/simple_lists" || next.username || next.password || next.hash) throw new Error("清单分页离开当前来源");
        if (videoId) {
            const requested = next.searchParams.get("vid");
            if (requested && requested !== videoId) throw new Error("清单分页的影片身份发生变化");
            next.searchParams.set("vid", videoId);
        }
        nextUrl = next.href;
    }
    return { lists, nextUrl };
}

/** Native webpage session operations share the existing HTTP boundary. @param {any} http */
export function createJavDbWebLists(http, documentFrom = browserDocument) {
    /** @param {string} origin @param {URL} url @param {any} options @param {any} scope */
    const request = (origin, url, options, scope) => {
        const base = webOrigin(origin);
        if (url.origin !== base) throw new Error("网页清单请求离开当前来源");
        return http.request({
            providerId: "javdb", capability: "lists.membership", url: url.href, method: "GET", responseType: "json",
            transport: "native-fetch", nativeFallback: false, retryCount: 0, timeout: 15000, nativeTimeout: 15000,
            circuitGroup: "account-read",
            requestOptions: { redirect: "error", cache: "no-store" },
            urlPolicy: { trustClass: "custom-public", expectedOrigin: base, expectedUrl: url.href },
            ...options,
        }, scope);
    };
    return {
        /** @param {string} origin @param {string} accountUrl @param {{scope?: any}} [options] */
        async readWebAccount(origin, accountUrl, options = {}) {
            const url = new URL(accountUrl);
            const path = url.pathname.replace(/\/+$/, "");
            const manualRedirect = path === "/users/profile" || path === "/users/settings" || path === "/users/account";
            const response = await request(origin, url, {
                responseType: "text", headers: { Accept: "text/html" },
                ...(manualRedirect && { requestOptions: { redirect: "manual", cache: "no-store" } }),
            }, options.scope);
            if (response.opaqueRedirect === true || response.responseType === "opaqueredirect") return null;
            if (response.finalUrl && URL.canParse(response.finalUrl, url)) {
                const finalUrl = new URL(response.finalUrl, url);
                if (finalUrl.origin === url.origin && LOGIN_PATH_RE.test(finalUrl.pathname)) return null;
            }
            if (typeof response.status === "number" && (response.status < 200 || response.status >= 300)) {
                if (response.status >= 300 && response.status < 400) {
                    const location = String(response.responseHeaders || "").match(/^location:[ \t]*([^\r\n]+)/im)?.[1].trim();
                    if (!location) return null;
                    const target = URL.canParse(location, url) ? new URL(location, url) : null;
                    if (!target || target.origin !== url.origin || target.username || target.password) {
                        throw new Error("无法核对 JavDB 账号页的跳转");
                    }
                    return null;
                }
                throw new Error("无法核对 JavDB 账号页的跳转");
            }
            if (typeof response.data !== "string") throw new Error("网页账号响应无效");
            return parseJavDbWebAccount(response.data, origin, documentFrom);
        },
        /** @param {string} origin @param {string | null} videoId @param {{url?: string, scope?: any}} [options] */
        async readListPage(origin, videoId, options = {}) {
            if (videoId !== null && !ID.test(videoId)) throw new Error("JavDB 影片 ID 无效");
            const url = new URL(options.url || "/users/simple_lists", webOrigin(origin));
            if (url.pathname !== "/users/simple_lists") throw new Error("清单目录地址无效");
            if (videoId) url.searchParams.set("vid", videoId);
            const response = await request(origin, url, { headers: { Accept: "application/json" } }, options.scope);
            return parseJavDbListPage(response.data, url.href, videoId, documentFrom);
        },
        /** @param {string} origin @param {{videoId: string, listId: string, checked: boolean, csrf: string}} input @param {{scope?: any}} [options] */
        async setListMember(origin, input, options = {}) {
            if (!ID.test(input.videoId) || !ID.test(input.listId) || typeof input.checked !== "boolean" || !input.csrf || /[\r\n]/.test(input.csrf)) throw new Error("清单提交参数无效");
            const url = new URL("/users/save_video_to_list", webOrigin(origin));
            const response = await request(origin, url, { method: "POST", circuitGroup: "account-mutation", headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-Token": input.csrf }, body: JSON.stringify({ video_id: input.videoId, checked: input.checked, list_id: input.listId }) }, options.scope);
            return response.data?.success === true ? "accepted" : response.data?.success === false ? "rejected" : "unknown";
        },
    };
}
