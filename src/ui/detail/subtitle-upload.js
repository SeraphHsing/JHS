// @ts-check
import { JhsSelect } from "../../core/ui-primitives.js";
import { SUBTITLE_LANG_SUFFIXES } from "../../core/subtitle-asset.js";

export const UNAVAILABLE_PATH_LABEL = "路径暂不可用";

const LANG_LABELS = Object.freeze({
    "": "无（默认）",
    ".chs": ".chs（简体中文）",
    ".cht": ".cht（繁体中文）",
    ".jpn": ".jpn（日语）",
    ".eng": ".eng（英语）",
});

const CONFLICT_MODES = Object.freeze([
    ["skip", "遇同名跳过（默认）"],
    ["keep-both", "保留两者（自动编号）"],
    ["overwrite", "覆盖旧同名（先核实新落地再软删旧）"],
]);

/** @param {{document: Document, scope: any, langSuffix?: string, conflictMode?: string, autoAlign?: boolean, lockedMatch?: any}} options */
export function createSubtitleUploadView({ document, scope, langSuffix = "", conflictMode = "skip", autoAlign = true, lockedMatch = null }) {
    const root = document.createElement("div");
    root.className = "jhs-subtitles";

    const note = document.createElement("p");
    note.setAttribute("role", "status");
    note.setAttribute("aria-live", "polite");
    note.textContent = "正在核对 115 账号和影片目录…";

    const lockedBanner = document.createElement("div");
    lockedBanner.className = "jhs-task-status";
    lockedBanner.hidden = !lockedMatch;
    const lockedTitle = document.createElement("div");
    lockedTitle.className = "jhs-task-status__name";
    const lockedMeta = document.createElement("span");
    lockedMeta.className = "jhs-task-status__meta";
    lockedBanner.append(lockedTitle, lockedMeta);
    const updateLockedBanner = (/** @type {string} */ folderPath) => {
        if (!lockedMatch) return;
        lockedTitle.textContent = `已锁定目标视频：${String(lockedMatch.name || "未命名视频")}`;
        const location = folderPath || UNAVAILABLE_PATH_LABEL;
        lockedMeta.textContent = `目标目录：${location}`;
    };
    updateLockedBanner(String(lockedMatch?.folderPath || ""));

    const controls = document.createElement("div");
    controls.className = "jhs-subtitles__filters";

    const form = document.createElement("label");
    const filename = document.createElement("input");
    filename.className = "jhs-field";
    form.append("最终字幕文件名", filename);

    const langLabel = document.createElement("label");
    const langSelect = document.createElement("select");
    langSelect.className = "jhs-field jhs-select-source";
    langSelect.setAttribute("aria-label", "语言后缀");
    for (const suffix of SUBTITLE_LANG_SUFFIXES) {
        const opt = document.createElement("option");
        opt.value = suffix;
        opt.textContent = LANG_LABELS[/** @type {keyof typeof LANG_LABELS} */ (suffix)] || suffix;
        langSelect.append(opt);
    }
    langSelect.value = SUBTITLE_LANG_SUFFIXES.includes(langSuffix) ? langSuffix : "";
    langLabel.append("语言后缀", langSelect);

    const conflictLabel = document.createElement("label");
    const conflictSelect = document.createElement("select");
    conflictSelect.className = "jhs-field jhs-select-source";
    conflictSelect.setAttribute("aria-label", "同名冲突处理");
    for (const [value, labelText] of CONFLICT_MODES) {
        const opt = document.createElement("option");
        opt.value = value;
        opt.textContent = labelText;
        conflictSelect.append(opt);
    }
    conflictSelect.value = CONFLICT_MODES.some(([value]) => value === conflictMode) ? conflictMode : "skip";
    conflictLabel.append("同名冲突处理", conflictSelect);

    controls.append(form, langLabel, conflictLabel);

    const alignRow = document.createElement("div");
    alignRow.className = "jhs-subtitles__actions";
    const autoAlignSwitch = document.createElement("button");
    autoAlignSwitch.type = "button";
    autoAlignSwitch.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
    autoAlignSwitch.setAttribute("role", "switch");
    const setAutoAlign = (/** @type {boolean} */ enabled) => {
        autoAlignSwitch.setAttribute("aria-checked", String(Boolean(enabled)));
        autoAlignSwitch.textContent = enabled ? "按各自视频自动对齐命名：已开启" : "按各自视频自动对齐命名：已关闭（统一自定义）";
    };
    setAutoAlign(autoAlign);
    alignRow.append(autoAlignSwitch);

    const targets = document.createElement("div");
    const results = document.createElement("div");
    const actions = document.createElement("div");
    targets.className = "jhs-subtitles__results";
    results.className = "jhs-subtitles__results";
    targets.setAttribute("aria-label", "115 匹配目录");
    actions.className = "jhs-subtitles__actions";

    const button = (/** @type {string} */ text, /** @type {() => void} */ run) => {
        const node = document.createElement("button");
        node.type = "button";
        node.className = "jhs-btn jhs-btn--secondary";
        node.textContent = text;
        scope.listen(node, "click", run);
        actions.append(node);
        return node;
    };

    root.append(note, lockedBanner, controls, alignRow, targets, results, actions);

    /** @type {Map<string, any>} */
    const directories = new Map();
    /** @param {any} target */
    const keyFor = target => {
        if (target?.isFallbackDir) return `fallback:${String(target.folderPath || "")}`;
        if (target?.locked) return `locked:${String(target.accountId || "")}:${String(target.folderId || "")}:${String(target.selectedVideo?.fileId || "")}`;
        return JSON.stringify([String(target?.accountId ?? ""), String(target?.folderId ?? "")]);
    };

    let hasSelection = false;
    scope.listen(targets, "change", (/** @type {Event} */ event) => {
        if (event.target instanceof HTMLInputElement && event.target.type === "checkbox") hasSelection = true;
    });

    /** @param {any} target */
    const videoSelectAriaLabel = (target) => `${target?.folderPath || target?.selectedVideo?.name || target?.name || "当前目录"} 目标视频`;

    /** @param {any} item */
    const renderEntryText = (item) => {
        const target = item.target;
        const base = target.isFallbackDir
            ? `默认目录 ${target.folderPath}（提交时延迟建夹）`
            : `${target.selectedVideo?.name || target.name || "视频"}${target.folderPath ? ` · ${target.folderPath}` : ""}`;
        item.text.textContent = `${base}${item.state ? " · " + item.state : ""}`;
        item.pathMeta.textContent = target.isFallbackDir
            ? `将延迟创建并直传至：${target.folderPath}`
            : `路径：${target.folderPath || UNAVAILABLE_PATH_LABEL}`;
        item.extBadge.hidden = !target.hasExternalSubtitle;
        item.hardBadge.hidden = !target.hasHardSubtitle;
        item.previewMeta.textContent = `落盘文件名：${item.previewFilename || target.suggestedFilename || ""}`;
        if (item.videoSelect) {
            const nextAriaLabel = videoSelectAriaLabel(target);
            if (item.videoSelect.getAttribute("aria-label") !== nextAriaLabel) {
                item.videoSelect.setAttribute("aria-label", nextAriaLabel);
                JhsSelect.instances?.get(item.videoSelect)?.refresh();
            }
        }
    };

    /** @param {any[]} targetList */
    function addTargets(targetList) {
        for (const rawTarget of targetList) {
            const target = rawTarget.videos ? rawTarget : {
                ...rawTarget,
                videos: rawTarget.name ? [rawTarget] : [],
                selectedVideo: rawTarget.name ? rawTarget : null,
            };
            const key = keyFor(target);
            const existing = directories.get(key);
            if (existing) {
                existing.target = { ...existing.target, ...target, videos: target.videos?.length ? target.videos : existing.target.videos };
                if (existing.videoSelect && target.videos?.length) {
                    const currentId = existing.videoSelect.value;
                    existing.videoSelect.replaceChildren();
                    for (const video of existing.target.videos) {
                        const opt = document.createElement("option");
                        opt.value = String(video.fileId || video.name || "");
                        opt.textContent = `${String(video.name || "未命名视频")}${video.lowPriorityReason ? `（${video.lowPriorityReason}）` : ""}`;
                        existing.videoSelect.append(opt);
                    }
                    if ([...existing.videoSelect.options].some(opt => opt.value === currentId)) {
                        existing.videoSelect.value = currentId;
                    }
                    JhsSelect.instances?.get(existing.videoSelect)?.refresh();
                }
                renderEntryText(existing);
                continue;
            }

            const row = document.createElement("div");
            row.className = "jhs-subtitles__row";

            const label = document.createElement("label");
            label.className = "jhs-option-row";
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.className = "jhs-checkbox";
            const text = document.createElement("span");
            label.append(checkbox, text);

            const metaBar = document.createElement("div");
            metaBar.className = "jhs-subtitles__actions";
            const pathMeta = document.createElement("span");
            pathMeta.className = "jhs-subtitles__meta";
            const extBadge = document.createElement("span");
            extBadge.className = "jhs-badge jhs-badge--success";
            extBadge.textContent = "已有外挂字幕";
            extBadge.hidden = true;
            const hardBadge = document.createElement("span");
            hardBadge.className = "jhs-badge jhs-badge--neutral";
            hardBadge.textContent = "硬字幕版";
            hardBadge.hidden = true;
            metaBar.append(pathMeta, extBadge, hardBadge);

            /** @type {HTMLSelectElement | null} */
            let videoSelect = null;
            if (Array.isArray(target.videos) && target.videos.length > 1) {
                const videoWrap = document.createElement("label");
                videoWrap.className = "jhs-form-field";
                videoSelect = document.createElement("select");
                videoSelect.className = "jhs-field jhs-select-source";
                videoSelect.setAttribute("aria-label", videoSelectAriaLabel(target));
                for (const video of target.videos) {
                    const opt = document.createElement("option");
                    opt.value = String(video.fileId || video.name || "");
                    opt.textContent = `${String(video.name || "未命名视频")}${video.lowPriorityReason ? `（${video.lowPriorityReason}）` : ""}`;
                    videoSelect.append(opt);
                }
                videoWrap.append("同目录目标视频", videoSelect);
                row.append(label, metaBar, videoWrap);
            } else {
                row.append(label, metaBar);
            }

            const previewMeta = document.createElement("div");
            previewMeta.className = "jhs-subtitles__meta";
            row.append(previewMeta);

            targets.append(row);
            const item = {
                key,
                row,
                checkbox,
                text,
                pathMeta,
                extBadge,
                hardBadge,
                videoSelect,
                previewMeta,
                target,
                previewFilename: target.suggestedFilename || "",
                state: "",
            };
            if (videoSelect) {
                scope.listen(videoSelect, "change", () => {
                    const chosen = item.target.videos.find((/** @type {any} */ v) => String(v.fileId || v.name || "") === videoSelect?.value);
                    if (chosen) {
                        item.target.selectedVideo = chosen;
                        renderEntryText(item);
                    }
                });
            }
            renderEntryText(item);
            directories.set(key, item);
        }
        if (directories.size === 1 && !hasSelection) {
            const [item] = directories.values();
            if (!item.state) item.checkbox.checked = true;
        }
    }

    /** @param {Record<string, {folderPath?: string, hasExternalSubtitle?: boolean, hasHardSubtitle?: boolean}>} infoMap */
    function applyInspection(infoMap) {
        if (!infoMap) return;
        for (const item of directories.values()) {
            const info = infoMap[String(item.target.folderId || "")];
            if (!info) continue;
            if (info.folderPath) item.target.folderPath = info.folderPath;
            if ("hasExternalSubtitle" in info) item.target.hasExternalSubtitle = Boolean(info.hasExternalSubtitle);
            if ("hasHardSubtitle" in info) item.target.hasHardSubtitle = Boolean(info.hasHardSubtitle);
            renderEntryText(item);
            if (item.target.locked && info.folderPath) updateLockedBanner(info.folderPath);
        }
    }

    /** @param {(item: any) => string} compute */
    function refreshPreviews(compute) {
        for (const item of directories.values()) {
            item.previewFilename = compute(item.target);
            renderEntryText(item);
        }
    }

    return {
        root,
        filename,
        langSelect,
        conflictSelect,
        autoAlignSwitch,
        setAutoAlign,
        button,
        add: addTargets,
        addTargets,
        applyInspection,
        refreshPreviews,
        results,
        targets,
        controls,
        alignRow,
        /** @param {string} text */
        message(text) { note.textContent = text; },
        selected() {
            return [...directories.values()]
                .filter(item => item.checkbox.checked)
                .map(item => ({ ...item.target, previewFilename: item.previewFilename || item.target.suggestedFilename || "" }));
        },
        allTargets() { return [...directories.values()].map(item => item.target); },
        /** @param {boolean} busy */
        setBusy(busy) {
            filename.disabled = busy;
            langSelect.disabled = busy;
            conflictSelect.disabled = busy;
            autoAlignSwitch.disabled = busy;
            for (const select of [langSelect, conflictSelect]) JhsSelect.instances?.get(select)?.refresh();
            for (const item of directories.values()) {
                item.checkbox.disabled = busy || Boolean(item.state);
                if (item.videoSelect) {
                    item.videoSelect.disabled = busy || Boolean(item.state);
                    JhsSelect.instances?.get(item.videoSelect)?.refresh();
                }
            }
        },
        /** @param {any} target @param {string} state */
        mark(target, state) {
            const item = directories.get(keyFor(target)) || [...directories.values()].find(entry => entry.target.folderId === target?.folderId && entry.target.accountId === target?.accountId);
            if (!item) return;
            if (target?.folderPath) item.target.folderPath = target.folderPath;
            item.state = state;
            if (state) item.checkbox.checked = false;
            renderEntryText(item);
        },
        /** @param {string} text @param {{label: string, onClick: (btn: HTMLButtonElement, row: HTMLElement) => void}} [action] */
        result(text, action) {
            const row = document.createElement("div");
            row.className = "jhs-subtitles__actions";
            const node = document.createElement("p");
            node.textContent = text;
            row.append(node);
            if (action) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "jhs-btn jhs-btn--secondary jhs-btn--sm";
                btn.textContent = action.label;
                scope.listen(btn, "click", () => action.onClick(btn, row));
                row.append(btn);
            }
            results.append(row);
            return row;
        },
    };
}
