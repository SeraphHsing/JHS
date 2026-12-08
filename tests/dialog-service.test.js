import { describe, expect, it, vi } from "vitest";
import { LayerDialogAdapter, patchLayerRuntime } from "../src/platform/userscript/layer-dialog-adapter.js";
import { JHS_Z_INDEX } from "../src/core/theme.js";
import { JSDOM } from "jsdom";

describe("dialog service", () => {
    it("keeps the image viewer above ordinary Layer dialogs", () => {
        expect(JHS_Z_INDEX.viewer).toBeGreaterThan(JHS_Z_INDEX.layer);
        expect(JHS_Z_INDEX.loading).toBeGreaterThan(JHS_Z_INDEX.viewer);
        expect(JHS_Z_INDEX.debug).toBeLessThan(JHS_Z_INDEX.modal);
        expect(JHS_Z_INDEX.toast).toBeGreaterThan(JHS_Z_INDEX.loading);
        expect(JHS_Z_INDEX.tooltip).toBeGreaterThan(JHS_Z_INDEX.toast);
    });

    it("keeps six successive Layer dialogs below the feedback tiers", () => {
        const dom = new JSDOM("");
        const document = dom.window.document;
        vi.stubGlobal("document", document);
        try {
            const zIndices = [];
            const service = new LayerDialogAdapter({ open: ({ zIndex }) => {
                const dialog = document.createElement("div");
                dialog.className = "layui-layer";
                dialog.style.zIndex = String(zIndex);
                document.body.append(dialog);
                zIndices.push(zIndex);
                return zIndices.length;
            } });
            for (let layer = 0; layer < 6; layer++) service.open({});
            expect(zIndices[0]).toBe(JHS_Z_INDEX.layer);
            expect(zIndices.every((value, index) => !index || value > zIndices[index - 1])).toBe(true);
            expect(zIndices.at(-1)).toBeLessThan(JHS_Z_INDEX.viewer);
        } finally { vi.unstubAllGlobals(); dom.window.close(); }
    });

    it("keeps the hover preview below modal dialogs but above host chrome", () => {
        expect(JHS_Z_INDEX.hoverPreview).toBeGreaterThan(JHS_Z_INDEX.hostTopbar);
        expect(JHS_Z_INDEX.modal).toBeGreaterThan(JHS_Z_INDEX.hoverPreview);
    });

    it("forwards open, close, confirm and alert through the DialogPort", () => {
        const layer = {
            open: vi.fn(() => 1), close: vi.fn(), confirm: vi.fn(() => 2), alert: vi.fn(() => 3),
        };
        const service = new LayerDialogAdapter(layer), yes = vi.fn();
        expect(service.open({ title: "dialog" })).toBe(1);
        service.close(1);
        expect(service.confirm("confirm", { icon: 3 }, yes)).toBe(2);
        expect(service.alert("done")).toBe(3);
        expect(layer.close).toHaveBeenCalledWith(1);
        expect(layer.open).toHaveBeenCalledWith(expect.objectContaining({ title: "dialog", zIndex: JHS_Z_INDEX.layer, success: expect.any(Function), end: expect.any(Function) }));
        const [, confirmOptions, onCancel, onConfirm] = layer.confirm.mock.calls[0];
        expect(confirmOptions).toMatchObject({ icon: 3, zIndex: JHS_Z_INDEX.layer, skin: "jhs-confirm-actions", btn: ["取消", "确定"] });
        expect(onConfirm).toBe(yes);
        expect(typeof onCancel).toBe("function");
        expect(layer.alert).toHaveBeenCalledWith("done", expect.objectContaining({ zIndex: JHS_Z_INDEX.layer, success: expect.any(Function), end: expect.any(Function) }));
    });

    it("supports an explicit ui: false opt-out and preserves caller z-index", () => {
        const layer = { open: vi.fn(() => 1), close: vi.fn(), confirm: vi.fn(), alert: vi.fn() };
        const service = new LayerDialogAdapter(layer);
        service.open({ zIndex: 42, ui: false });
        expect(layer.open).toHaveBeenCalledWith({ zIndex: 42 });
    });

    it("defaults confirm and alert shadeClose to false and forwards close for controlled shade click", () => {
        const dom = new JSDOM('<div class="layui-layer-shade" id="layui-layer-shade5"></div><div class="layui-layer" id="layui-layer5" style="z-index:10"></div>');
        const doc = dom.window.document;
        vi.stubGlobal("window", dom.window);
        vi.stubGlobal("document", doc);
        try {
            const layer = { open: vi.fn(() => 5), close: vi.fn(), confirm: vi.fn(() => 6), alert: vi.fn(() => 7) };
            const service = new LayerDialogAdapter(layer);

            service.confirm("确认操作？", {}, vi.fn());
            expect(layer.confirm.mock.calls[0][1].shadeClose).toBe(false);

            service.alert("完成");
            expect(layer.alert.mock.calls[0][1].shadeClose).toBe(false);

            service.open({ title: "受控弹窗" });
            const openOptions = layer.open.mock.calls[0][0];
            expect(openOptions.shadeClose).toBe(false);
            openOptions.success(doc.querySelector("#layui-layer5"), 5);
            doc.querySelector("#layui-layer-shade5").click();
            expect(layer.close).toHaveBeenCalledExactlyOnceWith(5);
            openOptions.end();

            const cancel = vi.fn(() => false);
            service.confirm("允许受控遮罩但保留取消守卫", { shadeClose: true, cancel }, vi.fn());
            const optInConfirm = layer.confirm.mock.calls[1][1];
            expect(optInConfirm.shadeClose).toBe(false);
            optInConfirm.success(doc.querySelector("#layui-layer5"), 5);
            doc.querySelector("#layui-layer-shade5").click();
            expect(cancel).toHaveBeenCalledOnce();
            expect(layer.close).toHaveBeenCalledTimes(1);
            optInConfirm.end();
        } finally { vi.unstubAllGlobals(); dom.window.close(); }
    });

    it("forwards close and escapes through patchLayerRuntime", () => {
        const dom = new JSDOM('<div class="layui-layer-shade" id="layui-layer-shade3"></div><div class="layui-layer" id="layui-layer3" style="z-index:10"></div>');
        const doc = dom.window.document;
        vi.stubGlobal("window", dom.window);
        try {
            const originalClose = vi.fn();
            const originalOpen = vi.fn(options => {
                options.success(doc.querySelector("#layui-layer3"), 3);
                return 3;
            });
            const layer = { open: originalOpen, close: originalClose };
            const esc = { setupEscClose: vi.fn(), releaseEscClose: vi.fn() };
            patchLayerRuntime(layer, esc, doc);

            layer.open({ type: 1, title: "原生通道" });
            expect(originalOpen.mock.calls[0][0].shadeClose).toBe(false);
            expect(esc.setupEscClose).toHaveBeenCalledWith(3);

            doc.querySelector("#layui-layer-shade3").click();
            expect(originalClose).toHaveBeenCalledExactlyOnceWith(3);
            expect(esc.releaseEscClose).toHaveBeenCalledExactlyOnceWith(3);
        } finally { vi.unstubAllGlobals(); dom.window.close(); }
    });
});
