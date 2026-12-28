// @ts-check

const OBJECT_CTOR_STRING = Function.prototype.toString.call(Object);

/**
 * 判定 value 是否为纯对象（兼容同 realm、null 原型与跨 realm 沙箱普通对象）。
 * 早退前以无副作用的 getOwnPropertyDescriptor 拦截自有与原型 Symbol.toStringTag，避免触发 getter；
 * 拒绝 null、基本类型、Array、Date、RegExp、Map、Set、Error、自定义类实例、arguments、
 * 含自有/原型 Symbol.toStringTag 的对象、一般 Object.create(proto)，以及探测期抛错或已撤销的 Proxy/宿主对象。
 * 理论极限说明：若调用方刻意构造同时具备不可枚举 constructor: Object 与不可枚举 hasOwnProperty 函数
 * 的 null 原型对象，因标准 ECMAScript 下与真实异域 Object.prototype 结构不可区分，不作为拒绝承诺。
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
export function isPlainObject(value) {
    try {
        if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
        if (Object.getOwnPropertyDescriptor(value, Symbol.toStringTag) !== undefined) return false;
        const proto = Object.getPrototypeOf(value);
        if (proto === null) return true;
        if (Object.getOwnPropertyDescriptor(proto, Symbol.toStringTag) !== undefined) return false;
        if (proto === Object.prototype) return Object.prototype.toString.call(value) === "[object Object]";
        if (Object.getPrototypeOf(proto) !== null) return false;
        const ctorDesc = Object.getOwnPropertyDescriptor(proto, "constructor");
        const ctor = ctorDesc?.value;
        if (!ctorDesc || ctorDesc.enumerable !== false || typeof ctor !== "function") return false;
        if (Function.prototype.toString.call(ctor) !== OBJECT_CTOR_STRING) return false;
        const hasOwnDesc = Object.getOwnPropertyDescriptor(proto, "hasOwnProperty");
        if (!hasOwnDesc || hasOwnDesc.enumerable !== false || typeof hasOwnDesc.value !== "function") return false;
        return Object.prototype.toString.call(value) === "[object Object]";
    } catch {
        return false;
    }
}

/** Canonical key order for stored JSON data. WebDAV also encodes explicit undefined array entries. @param {any} value @param {boolean} [explicitUndefined] @returns {string | undefined} */
export function stableJson(value, explicitUndefined = false) {
    if (explicitUndefined && value === undefined) return "undefined";
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(item => stableJson(item, explicitUndefined)).join(",") + "]";
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key], explicitUndefined)).join(",") + "}";
}

/** @param {string | undefined} text */
export function sha256Digest(text) { return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)); }

/** @param {string | undefined} text */
export async function sha256Hex(text) {
    const digest = await sha256Digest(text);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
