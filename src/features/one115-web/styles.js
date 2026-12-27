// @ts-check

export const ONE115_WEB_STYLE_ID = "jhs-115-web-style";

export const ONE115_WEB_STYLES = `
.jhs-115-info-card {
    box-sizing: border-box;
    display: grid;
    grid-template-columns: var(--one115-cover-width, 180px) minmax(0, 1fr);
    gap: var(--jhs-space-3);
    margin: var(--jhs-space-2) 0 var(--jhs-space-2) 0;
    padding: var(--jhs-space-3);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface);
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-sm);
    line-height: var(--jhs-line-height-ui);
    box-shadow: var(--jhs-shadow-xs);
}
.jhs-115-info-card[data-single-column="true"] {
    grid-template-columns: minmax(0, 1fr);
}
.jhs-115-info-card[data-mode="compact"] {
    padding: var(--jhs-space-2);
    gap: var(--jhs-space-2);
}
.jhs-115-info-card__cover {
    position: relative;
    width: var(--one115-cover-width, 180px);
    max-width: 100%;
    border-radius: var(--jhs-radius-xs);
    overflow: hidden;
    background: var(--jhs-surface-2);
    border: 1px solid var(--jhs-border);
}
.jhs-115-info-card__cover img {
    display: block;
    width: 100%;
    height: auto;
    object-fit: cover;
    cursor: zoom-in;
}
.jhs-115-info-card__body {
    display: grid;
    gap: var(--jhs-space-1);
    min-width: 0;
    align-content: start;
}
.jhs-115-info-card__header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--jhs-space-2);
}
.jhs-115-info-card__code {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-1);
    padding: var(--jhs-space-half) var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-pill);
    background: var(--jhs-accent-tint);
    color: var(--jhs-accent);
    font-family: var(--jhs-font-mono);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    cursor: pointer;
    transition: background-color var(--jhs-motion-fast) var(--jhs-ease),
                border-color var(--jhs-motion-fast) var(--jhs-ease);
}
.jhs-115-info-card__code:hover,
.jhs-115-info-card__code:focus-visible {
    border-color: var(--jhs-accent);
    background: var(--jhs-surface-hover);
    outline: none;
}
.jhs-115-info-card__code[data-copied="true"] {
    background: var(--jhs-success-tint);
    color: var(--jhs-success);
    border-color: var(--jhs-success);
}
.jhs-115-info-card__title {
    margin: 0;
    color: var(--jhs-text);
    font-size: var(--jhs-font-size-md);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    word-break: break-word;
}
.jhs-115-info-card__meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--jhs-space-1) var(--jhs-space-3);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
}
.jhs-115-info-card__actors,
.jhs-115-info-card__tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--jhs-space-1);
}
.jhs-115-info-card__chip {
    display: inline-flex;
    align-items: center;
    padding: 0 var(--jhs-space-2);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-pill);
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    font-size: var(--jhs-font-size-xs);
    line-height: var(--jhs-line-height-ui);
}
.jhs-115-info-card__stills {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--one115-stills-width, 160px), 1fr));
    gap: var(--jhs-space-2);
    margin-top: var(--jhs-space-2);
}
.jhs-115-info-card__still {
    border-radius: var(--jhs-radius-xs);
    overflow: hidden;
    border: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
}
.jhs-115-info-card__still img {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    cursor: zoom-in;
}
.jhs-115-avatar-group {
    display: inline-flex;
    align-items: center;
    gap: var(--jhs-space-half);
}
.jhs-115-avatar {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: var(--jhs-radius-pill);
    border: 1px solid var(--jhs-border);
    background: var(--jhs-surface-2);
    color: var(--jhs-text-muted);
    overflow: hidden;
    flex-shrink: 0;
}
.jhs-115-avatar img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}
.jhs-115-avatar svg {
    display: block;
    width: 16px;
    height: 16px;
}
.jhs-115-hover-preview {
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--jhs-z-hover-preview);
    pointer-events: none;
    visibility: hidden;
    opacity: 0;
    max-width: 420px;
    max-height: 420px;
    padding: var(--jhs-space-1);
    border: 1px solid var(--jhs-border-strong);
    border-radius: var(--jhs-radius-sm);
    background: var(--jhs-surface);
    box-shadow: var(--jhs-shadow-lg);
    overflow: hidden;
    transition: opacity var(--jhs-motion-fast) var(--jhs-ease);
}
.jhs-115-hover-preview.is-visible {
    visibility: visible;
    opacity: 1;
}
.jhs-115-hover-preview img {
    display: block;
    max-width: 100%;
    max-height: 408px;
    width: auto;
    height: auto;
    object-fit: contain;
    border-radius: var(--jhs-radius-xs);
}
.jhs-115-potplayer-btn {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--jhs-space-1);
    min-height: 24px;
    padding: 0 var(--jhs-space-2);
    margin-right: var(--jhs-space-1);
    border: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-accent);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-xs);
    font-weight: var(--jhs-font-weight-semibold);
    line-height: var(--jhs-line-height-tight);
    cursor: pointer;
    white-space: nowrap;
    transition: background-color var(--jhs-motion-fast) var(--jhs-ease),
                border-color var(--jhs-motion-fast) var(--jhs-ease);
}
.jhs-115-potplayer-btn:hover,
.jhs-115-potplayer-btn:focus-visible {
    border-color: var(--jhs-accent);
    background: var(--jhs-accent-tint);
    outline: none;
}
.jhs-115-potplayer-btn[aria-busy="true"] {
    opacity: 0.65;
    cursor: progress;
}
.jhs-115-menu-group {
    display: grid;
    gap: var(--jhs-space-half);
    margin-top: var(--jhs-space-1);
    padding: var(--jhs-space-1) 0;
    border-top: 1px solid var(--jhs-border);
    border-radius: var(--jhs-radius-xs);
    background: var(--jhs-surface);
    color: var(--jhs-text);
}
.jhs-115-menu-item {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    width: 100%;
    padding: var(--jhs-space-1) var(--jhs-space-3);
    border: 0;
    background: transparent;
    color: var(--jhs-text);
    font-family: var(--jhs-font);
    font-size: var(--jhs-font-size-sm);
    text-align: left;
    cursor: pointer;
}
.jhs-115-menu-item:hover:not(:disabled),
.jhs-115-menu-item:focus-visible:not(:disabled) {
    background: var(--jhs-surface-hover);
    outline: none;
}
.jhs-115-menu-item:disabled {
    color: var(--jhs-text-disabled);
    cursor: not-allowed;
}
@media (max-width:767px), (max-height:480px) and (pointer:coarse) {
    .jhs-115-info-card,
    .jhs-115-hover-preview,
    .jhs-115-potplayer-btn,
    .jhs-115-avatar-group {
        display: none;
    }
}
`;

/** Inject one115-web styles idempotently by style ID and return a cleanup function.
 * @param {Document | null | undefined} doc
 * @param {string} [styles]
 * @returns {() => void}
 */
export function ensureOne115WebStyles(doc, styles = ONE115_WEB_STYLES) {
    if (!doc?.head) return () => {};
    if (doc.getElementById(ONE115_WEB_STYLE_ID)) return () => {};
    const styleEl = doc.createElement("style");
    styleEl.id = ONE115_WEB_STYLE_ID;
    styleEl.textContent = styles;
    doc.head.append(styleEl);
    return () => { styleEl.remove(); };
}
