// @ts-check

const SENSITIVE_XML_TAGS = new Map([
    ["stringtosign", "StringToSign"],
    ["signatureprovided", "SignatureProvided"],
    ["ossaccesskeyid", "OSSAccessKeyId"],
    ["awsaccesskeyid", "AWSAccessKeyId"],
    ["message", "Message"],
]);

/**
 * @param {string} lower
 * @param {number} start
 * @returns {number}
 */
function readTagNameEnd(lower, start) {
    const len = lower.length;
    let i = start;
    while (i < len) {
        const code = lower.charCodeAt(i);
        const isNameChar = (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 95 || code === 45 || code === 58;
        if (!isNameChar) break;
        i += 1;
    }
    return i;
}

/**
 * Scan an XML opening tag end while ignoring '>' and '/' inside quotes (no backslash escaping per XML).
 * @param {string} text
 * @param {number} nameEnd
 * @returns {{ end: number, selfClosing: boolean }}
 */
function scanOpenTag(text, nameEnd) {
    const len = text.length;
    let i = nameEnd;
    let quote = "";
    while (i < len) {
        const ch = text[i];
        if (quote) {
            if (ch === quote) quote = "";
        } else if (ch === "\"" || ch === "'") {
            quote = ch;
        } else if (ch === ">") {
            let k = i - 1;
            while (k >= nameEnd && /\s/.test(text[k])) k -= 1;
            return { end: i, selfClosing: k >= nameEnd && text[k] === "/" };
        }
        i += 1;
    }
    return { end: -1, selfClosing: false };
}

/**
 * @param {string} text
 * @param {number} nameEnd
 * @returns {boolean}
 */
function hasTagBoundary(text, nameEnd) {
    const nextCh = nameEnd < text.length ? text[nameEnd] : "";
    return !nextCh || nextCh === ">" || nextCh === "/" || /\s/.test(nextCh);
}

/**
 * Single-pass linear XML tag redactor to avoid regex backtracking and nested/unclosed/attributed/self-closing bypasses.
 * Non-string or empty inputs fail closed to ""; callers needing coercion should pass String(raw ?? "").
 * @param {unknown} text
 * @returns {string}
 */
export function redactSensitiveXmlTags(text) {
    if (typeof text !== "string" || !text) return "";
    if (!text.includes("<")) return text;

    const lower = text.toLowerCase();
    const len = text.length;
    let out = "";
    let cursor = 0;

    while (cursor < len) {
        const lt = text.indexOf("<", cursor);
        if (lt < 0) {
            out += text.slice(cursor);
            break;
        }
        if (text[lt + 1] === "/") {
            out += text.slice(cursor, lt + 1);
            cursor = lt + 1;
            continue;
        }

        const nameEnd = readTagNameEnd(lower, lt + 1);
        const nameLower = lower.slice(lt + 1, nameEnd);
        const canonical = SENSITIVE_XML_TAGS.get(nameLower);
        if (!canonical || !hasTagBoundary(text, nameEnd)) {
            out += text.slice(cursor, lt + 1);
            cursor = lt + 1;
            continue;
        }

        out += text.slice(cursor, lt);
        const open = scanOpenTag(text, nameEnd);
        if (open.end < 0) {
            out += `<${canonical}>[REDACTED]</${canonical}>`;
            return out;
        }
        if (open.selfClosing) {
            out += `<${canonical}>[REDACTED]</${canonical}>`;
            cursor = open.end + 1;
            continue;
        }

        let depth = 1;
        let pos = open.end + 1;
        while (pos < len && depth > 0) {
            const nextLt = text.indexOf("<", pos);
            if (nextLt < 0) break;

            if (text.startsWith("<!--", nextLt)) {
                const commentEnd = text.indexOf("-->", nextLt + 4);
                if (commentEnd < 0) break;
                pos = commentEnd + 3;
                continue;
            }
            if (text.startsWith("<![CDATA[", nextLt)) {
                const cdataEnd = text.indexOf("]]>", nextLt + 9);
                if (cdataEnd < 0) break;
                pos = cdataEnd + 3;
                continue;
            }
            if (text[nextLt + 1] === "/") {
                const closeNameEnd = readTagNameEnd(lower, nextLt + 2);
                if (lower.slice(nextLt + 2, closeNameEnd) === nameLower) {
                    let cEnd = closeNameEnd;
                    while (cEnd < len && /\s/.test(text[cEnd])) cEnd += 1;
                    if (cEnd < len && text[cEnd] === ">") {
                        depth -= 1;
                        pos = cEnd + 1;
                        continue;
                    }
                }
                pos = nextLt + 2;
                continue;
            }
            if (text[nextLt + 1] === "?" || text[nextLt + 1] === "!") {
                pos = nextLt + 2;
                continue;
            }

            const innerNameEnd = readTagNameEnd(lower, nextLt + 1);
            if (innerNameEnd === nextLt + 1 || !hasTagBoundary(text, innerNameEnd)) {
                pos = nextLt + 1;
                continue;
            }
            const innerOpen = scanOpenTag(text, innerNameEnd);
            if (innerOpen.end < 0) break;
            if (lower.slice(nextLt + 1, innerNameEnd) === nameLower && !innerOpen.selfClosing) {
                depth += 1;
            }
            pos = innerOpen.end + 1;
        }

        out += `<${canonical}>[REDACTED]</${canonical}>`;
        if (depth > 0) return out;
        cursor = pos;
    }

    return out;
}
