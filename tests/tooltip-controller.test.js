// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initializeTooltips, dismissActiveTooltip } from "../src/core/tooltip-controller.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { OwnedPopover } from "../src/core/owned-popover.js";
let scope;
beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<button id="host" title="宿主提示">宿主</button><div class="jhs-ui"><button id="owned" title="详细说明" aria-describedby="help">操作</button><span id="help">原说明</span><div id="menu"><button>菜单项</button></div></div>';
    scope = new LifecycleScope("tooltip-test"); initializeTooltips(scope, document);
});
afterEach(() => { scope.dispose(); vi.useRealTimers(); document.body.replaceChildren(); });
describe("owned tooltips", () => {
    it.each(["", "   ", "有文字的延迟提示"])("leaves Escape to the owner until a tooltip is mounted (%j)", text => {
        const owned = document.querySelector("#owned"), fallback = vi.fn();
        owned.removeAttribute("title");
        owned.setAttribute("data-tip", text);
        owned.addEventListener("keydown", fallback);
        owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
        expect(dismissActiveTooltip(document)).toBe(false);
        const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        owned.dispatchEvent(escape);
        expect(escape.defaultPrevented).toBe(false);
        expect(fallback).toHaveBeenCalledOnce();
        vi.advanceTimersByTime(100);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
    });
    it("supports focus, stable ids and additive descriptions without migrating host titles", () => {
        document.querySelector("#host").focus();
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        expect(document.querySelector("#host").title).toBe("宿主提示");
        const owned = document.querySelector("#owned"); owned.focus();
        const tooltip = document.querySelector("[role=tooltip]"), id = tooltip.id;
        expect(tooltip.textContent).toBe("详细说明"); expect(owned.hasAttribute("title")).toBe(false);
        expect(owned.getAttribute("aria-describedby")).toBe(`help ${id}`);
        expect(dismissActiveTooltip(document)).toBe(true);
        expect(owned.getAttribute("aria-describedby")).toBe("help");
        owned.blur(); owned.focus(); expect(document.querySelector("[role=tooltip]").id).toBe(id);
    });
    it("keeps the tooltip open when the pointer moves into its content", () => {
        const owned = document.querySelector("#owned");
        owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); vi.advanceTimersByTime(50);
        const tooltip = document.querySelector("[role=tooltip]");
        owned.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: tooltip }));
        tooltip.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: owned }));
        vi.advanceTimersByTime(200); expect(tooltip.isConnected).toBe(true);
        tooltip.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
        vi.advanceTimersByTime(120); expect(tooltip.isConnected).toBe(false);
    });
    it("does not open or retain an ancestor card tooltip when its checkbox receives focus", () => {
        const card = document.createElement("div");
        card.className = "jhs-ui"; card.title = "影片卡片的长说明";
        const checkbox = document.createElement("input"); checkbox.type = "checkbox";
        card.append(checkbox); document.body.append(card);
        checkbox.focus();
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        card.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); vi.advanceTimersByTime(50);
        expect(document.querySelector("[role=tooltip]").textContent).toBe("影片卡片的长说明");
        card.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
        vi.advanceTimersByTime(120);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
    });
    it("retains keyboard help on a label's associated control", () => {
        const label = document.createElement("label"); label.className = "jhs-ui"; label.title = "选项说明";
        const checkbox = document.createElement("input"); checkbox.type = "checkbox";
        label.append(checkbox); document.body.append(label); checkbox.focus();
        expect(document.querySelector("[role=tooltip]").textContent).toBe("选项说明");
    });
    it("dismisses the tooltip before the containing menu on successive Escape presses", () => {
        const owned = document.querySelector("#owned"), menu = document.querySelector("#menu"), popover = new OwnedPopover(owned, menu);
        popover.open(owned); expect(document.querySelector("[role=tooltip]")).not.toBeNull();
        owned.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        expect(document.querySelector("[role=tooltip]")).toBeNull(); expect(popover.opened).toBe(true);
        owned.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        expect(popover.opened).toBe(false);
    });
    it("clears visible content, descriptions and pending timers on disposal", () => {
        const owned = document.querySelector("#owned"); owned.focus(); scope.dispose();
        expect(owned.getAttribute("aria-describedby")).toBe("help");
        owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); vi.advanceTimersByTime(100);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        expect(dismissActiveTooltip(document)).toBe(false);
    });
    it("releases the menu trigger tooltip when a menu command closes its owner", () => {
        const owned = document.querySelector("#owned"), menu = document.querySelector("#menu"), popover = new OwnedPopover(owned, menu);
        popover.open(owned); expect(document.querySelector("[role=tooltip]")).not.toBeNull();
        popover.close(); expect(document.querySelector("[role=tooltip]")).toBeNull();
        expect(owned.getAttribute("aria-describedby")).toBe("help");
    });
    it("cancels a pending hover tooltip before it can appear after Escape", () => {
        const owned = document.querySelector("#owned");
        owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
        owned.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        vi.advanceTimersByTime(100);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        expect(dismissActiveTooltip(document)).toBe(false);
    });
    it("dismisses a pointer tooltip after mouse click leaves activeElement on the trigger", () => {
        const owned = document.querySelector("#owned");
        owned.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
        owned.focus();
        expect(document.activeElement).toBe(owned);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(50);
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");
        owned.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
        vi.advanceTimersByTime(150);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
    });
    it("suppresses focusin tooltip on programmatic refocus after pointer interaction while allowing subsequent hover", () => {
        const owned = document.querySelector("#owned");
        owned.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
        owned.focus();
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        owned.blur();
        owned.focus();
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(50);
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");
        owned.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
        vi.advanceTimersByTime(150);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
    });
    it("restores keyboard focus tooltips after pointer interaction when navigating with Tab", () => {
        const owned = document.querySelector("#owned");
        owned.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
        owned.focus();
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        owned.blur();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        owned.focus();
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");
        owned.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        owned.blur();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        owned.focus();
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");
        owned.blur();
        vi.advanceTimersByTime(150);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
    });
    it.each(["Tab", "ArrowDown", "Enter", " ", "Home", "End"])("re-enables focus tooltips after pointer interaction on %j keydown", key => {
        const owned = document.querySelector("#owned");
        owned.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
        owned.focus();
        expect(document.querySelector("[role=tooltip]")).toBeNull();
        owned.blur();
        document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        owned.focus();
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");
    });
    it("keeps a focus-opened tooltip visible across pointerout and still dismisses on Escape or focusout", () => {
        const owned = document.querySelector("#owned");
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        owned.focus();
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");

        owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(50);
        owned.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
        vi.advanceTimersByTime(150);
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");

        owned.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        expect(document.querySelector("[role=tooltip]")).toBeNull();

        owned.blur();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        owned.focus();
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");
        owned.blur();
        vi.advanceTimersByTime(120);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
    });
    it("suppresses tooltip when OwnedPopover restores focus on Escape close after pointer open", () => {
        const owned = document.querySelector("#owned"), menu = document.querySelector("#menu"), popover = new OwnedPopover(owned, menu);
        owned.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
        popover.open();
        expect(popover.opened).toBe(true);
        expect(document.querySelector("[role=tooltip]")).toBeNull();

        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        expect(popover.opened).toBe(false);
        expect(document.activeElement).toBe(owned);
        expect(document.querySelector("[role=tooltip]")).toBeNull();

        owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(50);
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");
        owned.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
        vi.advanceTimersByTime(120);
        expect(document.querySelector("[role=tooltip]")).toBeNull();
    });
    it("cleans up orphan tooltips and disconnects its observer when the trigger or its ancestor is removed", async () => {
        const owned = document.querySelector("#owned");
        const disconnectSpy = vi.spyOn(MutationObserver.prototype, "disconnect");
        try {
            owned.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
            vi.advanceTimersByTime(50);
            expect(document.querySelector("[role=tooltip]")?.textContent).toBe("详细说明");
            owned.remove();
            await Promise.resolve();
            expect(document.querySelector("[role=tooltip]")).toBeNull();
            expect(dismissActiveTooltip(document)).toBe(false);
            expect(disconnectSpy).toHaveBeenCalled();

            const wrapper = document.createElement("div");
            wrapper.className = "jhs-ui";
            const nested = document.createElement("button");
            nested.setAttribute("data-tip", "嵌套提示");
            wrapper.append(nested);
            document.body.append(wrapper);
            nested.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
            vi.advanceTimersByTime(50);
            expect(document.querySelector("[role=tooltip]")?.textContent).toBe("嵌套提示");
            const callsBeforeWrapperRemove = disconnectSpy.mock.calls.length;
            wrapper.remove();
            await Promise.resolve();
            expect(document.querySelector("[role=tooltip]")).toBeNull();
            expect(disconnectSpy.mock.calls.length).toBeGreaterThan(callsBeforeWrapperRemove);

            const disposable = document.createElement("button");
            disposable.className = "jhs-btn";
            disposable.setAttribute("data-tip", "销毁前提示");
            document.body.append(disposable);
            disposable.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
            vi.advanceTimersByTime(50);
            expect(document.querySelector("[role=tooltip]")?.textContent).toBe("销毁前提示");
            const callsBeforeDispose = disconnectSpy.mock.calls.length;
            scope.dispose();
            expect(disconnectSpy.mock.calls.length).toBeGreaterThan(callsBeforeDispose);
            expect(document.querySelector("[role=tooltip]")).toBeNull();
        } finally {
            disconnectSpy.mockRestore();
        }
    });
    it("switches cleanly between adjacent triggers without stale text or broken observation", async () => {
        const container = document.querySelector(".jhs-ui");
        const first = document.createElement("button");
        first.setAttribute("data-tip", "按钮A");
        const second = document.createElement("button");
        second.setAttribute("data-tip", "按钮B");
        container.append(first, second);

        first.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(20);
        first.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: second }));
        second.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: first }));
        vi.advanceTimersByTime(50);
        expect(document.querySelectorAll("[role=tooltip]")).toHaveLength(1);
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("按钮B");
        expect(first.hasAttribute("aria-describedby")).toBe(false);

        second.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: first }));
        first.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: second }));
        vi.advanceTimersByTime(50);
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("按钮A");
        expect(second.hasAttribute("aria-describedby")).toBe(false);

        first.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: second }));
        second.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: first }));
        vi.advanceTimersByTime(50);
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("按钮B");
        expect(first.hasAttribute("aria-describedby")).toBe(false);

        first.remove();
        await Promise.resolve();
        expect(document.querySelector("[role=tooltip]")?.textContent).toBe("按钮B");

        second.remove();
        await Promise.resolve();
        expect(document.querySelector("[role=tooltip]")).toBeNull();
    });
});
