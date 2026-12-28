// @ts-check

/** @param {string} url @param {Document} [doc] */
export function importResource(url, doc = document) {
    const destination = new URL(url, doc.baseURI).href;
    const nodes = doc.head.querySelectorAll("link[href], script[src]");
    if ([...nodes].some(node => ("href" in node ? node.href : /** @type {HTMLScriptElement} */ (node).src) === destination)) return;
    if (url.includes("css")) {
        const style = doc.createElement("link");
        style.rel = "stylesheet";
        style.href = destination;
        doc.head.appendChild(style);
    } else {
        const script = doc.createElement("script");
        script.type = "text/javascript";
        script.src = destination;
        doc.head.appendChild(script);
    }
}

const VENDOR_STYLE_ID = "jhs-vendor-styles";

/** @param {Document} [doc] */
export function importVendorStyles(doc = document) {
    if (doc.getElementById(VENDOR_STYLE_ID)) return;
    const css = typeof __JHS_VENDOR_CSS__ === "string" ? __JHS_VENDOR_CSS__ : "";
    if (!css) return;
    const style = doc.createElement("style");
    style.id = VENDOR_STYLE_ID;
    style.textContent = css;
    doc.head.appendChild(style);
}
