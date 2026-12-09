// @ts-check
export const ONE115_RENAME_STYLES = `
.jhs-115-match { display:flex; flex-wrap:wrap; width:100%; box-sizing:border-box; align-items:center; gap:var(--jhs-space-2); padding:var(--jhs-space-2) 0; }
.jhs-115-match-row { display:flex; flex-wrap:wrap; align-items:center; min-width:0; max-width:100%; gap:var(--jhs-space-1); }
.jhs-115-match-filename { min-width:0; max-width:100%; overflow-wrap:anywhere; white-space:normal; }
.jhs-115-list-match.jhs-btn { display:inline-flex; min-height:0; vertical-align:baseline; max-width:100%; padding:0 var(--jhs-space-1); margin-right:var(--jhs-space-1); font-size:var(--jhs-font-size-xs); white-space:normal; line-height:var(--jhs-line-height-ui); }
.jhs-115-rename-preview { padding:var(--jhs-space-4); color:var(--jhs-text); }
.jhs-115-rename-preview label.jhs-115-rename-preview__row { display:flex; width:100%; box-sizing:border-box; gap:var(--jhs-space-2); align-items:start; padding:var(--jhs-space-3) 0; border-bottom:1px solid var(--jhs-border); overflow-wrap:anywhere; }
.jhs-115-rename-preview__text { display:grid; min-width:0; gap:var(--jhs-space-1); }
.jhs-115-rename-preview__text strong { color:var(--jhs-text); }
.jhs-115-rename-preview__status { color:var(--jhs-text-muted); }
.jhs-115-rename-preview__status.is-danger { color:var(--jhs-danger-text); }
.jhs-115-rename-preview__status.is-warning { color:var(--jhs-warning-text); }
.jhs-115-rename-preview__row.is-conflict { background:var(--jhs-danger-tint); }
.jhs-115-rename-preview__row.is-partial-error { background:var(--jhs-warning-tint); }
`;

/** @param {{document: Document, records: any[]}} options */
export function create115RenamePreview({ document, records }) {
    const root = document.createElement("div");
    root.className = "jhs-115-rename-preview";
    const note = document.createElement("p");
    note.textContent = "勾选需要重命名的文件，核对新名称后确认执行。扩展名会保留。";
    root.append(note);
    const entries = records.map(record => {
        const row = document.createElement("label"), checkbox = document.createElement("input"), text = document.createElement("span"), before = document.createElement("span"), after = document.createElement("strong"), status = document.createElement("span");
        row.className = "jhs-115-rename-preview__row";
        text.className = "jhs-115-rename-preview__text";
        checkbox.type = "checkbox";
        checkbox.className = "jhs-checkbox";
        const eligible = Boolean(record.fileId && record.accountId && record.name !== record.nextName);
        checkbox.disabled = !eligible;
        checkbox.checked = eligible;
        before.textContent = record.name;
        after.textContent = `→ ${record.nextName}`;
        const baseStatus = !record.accountId ? "请重新匹配以确认账号" : record.name === record.nextName ? "名称已规范，无需修改" : "未开始";
        status.className = "jhs-115-rename-preview__status";
        status.textContent = baseStatus;
        text.append(before, after, status);
        row.append(checkbox, text);
        root.append(row);
        return { record, row, checkbox, status, eligible, baseStatus };
    });
    const actions = document.createElement("div");
    actions.className = "jhs-toolbar";
    for (const label of ["全选", "反选"]) {
        const button = document.createElement("button");
        button.type = "button"; button.className = "jhs-btn jhs-btn--secondary"; button.textContent = label;
        button.addEventListener("click", () => {
            for (const { checkbox } of entries) if (!checkbox.disabled) checkbox.checked = label === "全选" || !checkbox.checked;
            sync();
        });
        actions.append(button);
    }
    root.prepend(actions);
    const progress = document.createElement("p"), submit = document.createElement("button");
    progress.setAttribute("role", "status"); progress.setAttribute("aria-live", "polite");
    submit.type = "button"; submit.className = "jhs-btn jhs-btn--primary"; submit.textContent = "确认重命名所选文件";
    let currentConflict = false;
    const sync = () => {
        const selected = entries.filter(({ checkbox }) => checkbox.checked && !checkbox.disabled);
        /** @type {Map<string, number>} */
        const nameCounts = new Map();
        for (const { record } of selected) {
            const key = String(record.nextName ?? "").trim().toLowerCase();
            if (!key) continue;
            nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
        }
        let conflict = false;
        for (const entry of entries) {
            if (entry.checkbox.dataset.settled === "1") {
                entry.row.classList.remove("is-conflict");
                entry.row.removeAttribute("data-jhs-conflict");
                continue;
            }
            const key = String(entry.record.nextName ?? "").trim().toLowerCase();
            const isSelected = entry.checkbox.checked && !entry.checkbox.disabled;
            const isEntryConflict = Boolean(isSelected && key && (nameCounts.get(key) || 0) >= 2);
            entry.row.classList.toggle("is-conflict", isEntryConflict);
            if (isEntryConflict) {
                conflict = true;
                entry.row.setAttribute("data-jhs-conflict", "true");
                entry.status.classList.add("is-danger");
                entry.status.textContent = "目标文件名与其他勾选项重名，请取消重复项";
            } else {
                entry.row.removeAttribute("data-jhs-conflict");
                entry.status.classList.remove("is-danger");
                entry.status.textContent = entry.baseStatus;
            }
        }
        currentConflict = conflict;
        if (conflict) {
            if (!progress.textContent || progress.dataset.conflictHint === "1") {
                progress.textContent = "存在重名冲突，请调整勾选项后再确认";
                progress.dataset.conflictHint = "1";
            }
        } else if (progress.dataset.conflictHint === "1") {
            progress.textContent = "";
            delete progress.dataset.conflictHint;
        }
        submit.disabled = !selected.length || conflict;
    };
    root.addEventListener("change", sync);
    sync();
    root.append(progress, submit);
    return { root, entries, progress, submit, sync, hasConflict: () => currentConflict };
}
