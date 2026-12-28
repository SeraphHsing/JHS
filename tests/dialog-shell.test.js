import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { getDialogArea, openOwnedDialog, prepareDialogOptions, trapDialogFocus } from "../src/core/dialog-shell.js";
import { DialogEscController } from "../src/core/dialog-esc-controller.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { OwnedPopover } from "../src/core/owned-popover.js";
import { LayerDialogAdapter } from "../src/platform/userscript/layer-dialog-adapter.js";
import { openOne115Subdialog } from "../src/ui/settings/one115-subdialogs.js";
import jquery from "jquery";

let dom;
afterEach(() => { dom?.window.close(); vi.unstubAllGlobals(); });

it.each([false, true])("releases a failed open with a synchronous success callback=%s without firing end", mounted => {
    dom = new JSDOM('<div id="content"></div>');
    const root = dom.window.document.querySelector("#content");
    const scope = new LifecycleScope("owned-dialog"), cleanup = vi.fn(), end = vi.fn();
    const failure = new Error("open failed"), close = vi.fn();
    scope.addCleanup(cleanup);
    const dialog = { close, open(options) {
        if (mounted) options.success(root, 7);
        throw failure;
    } };
    expect(() => openOwnedDialog(dialog, scope, { root, end })).toThrow(failure);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(scope.disposed).toBe(true);
    expect(root.isConnected).toBe(false);
    expect(close).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
});

it.each([false, true])("cleans owned content when close omits end and throws=%s", throws => {
    dom = new JSDOM('<div id="content"></div>');
    const root = dom.window.document.querySelector("#content"), remove = vi.spyOn(root, "remove");
    const scope = new LifecycleScope("owned-dialog"), end = vi.fn();
    const failure = new Error("close failed");
    const dialog = { open: vi.fn(() => 7), close: vi.fn(() => { if (throws) throw failure; }) };
    openOwnedDialog(dialog, scope, { root, end });
    if (throws) expect(() => scope.dispose()).toThrow(failure);
    else scope.dispose();
    expect(dialog.close).toHaveBeenCalledExactlyOnceWith(7);
    expect(root.isConnected).toBe(false);
    expect(end).not.toHaveBeenCalled();
    const options = dialog.open.mock.calls[0][0];
    options.end("later");
    expect(end).toHaveBeenCalledExactlyOnceWith("later");
    expect(remove).toHaveBeenCalledOnce();
});

it("runs the caller's detach hook before ending a detached owned dialog", async () => {
    dom = new JSDOM('<div class="layui-layer"><div id="content"></div></div>');
    const doc = dom.window.document, root = doc.querySelector("#content"), shell = root.parentElement;
    const scope = new LifecycleScope("owned-dialog"), onDetach = vi.fn(), end = vi.fn(), close = vi.fn();
    let mounted;
    openOwnedDialog({ close, open: options => {
        mounted = prepareDialogOptions(options);
        mounted.success(shell, 7);
        return 7;
    } }, scope, { root, end, ui: { onDetach } });
    shell.remove();
    await vi.waitFor(() => expect(end).toHaveBeenCalledOnce());
    expect(onDetach).toHaveBeenCalledOnce();
    expect(onDetach).toHaveBeenCalledBefore(end);
    expect(scope.disposed).toBe(true);
    expect(shell.contains(root)).toBe(false);
    mounted.end();
    expect(end).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
});

it("cleans a real Layer object dialog when its owner scope closes", async () => {
    dom = new JSDOM('<div id="content"></div><script src="https://example.test/layer.js"></script>', { runScripts: "outside-only" });
    const { window } = dom, doc = window.document;
    window.jQuery = jquery(window);
    window.eval(readFileSync(join(import.meta.dirname, "browser/fixtures/layer-runtime/layer-1.0.9.min.js"), "utf8"));
    const root = window.jQuery(doc.querySelector("#content")), scope = new LifecycleScope("owned-dialog"), end = vi.fn();
    const dialog = { open: options => window.layer.open(prepareDialogOptions(options)), close: id => window.layer.close(id) };
    const id = openOwnedDialog(dialog, scope, { root, end, type: 1, content: root, scrollbar: false, anim: -1 });
    expect(doc.querySelector(`#layui-layer${id} .layui-layer-wrap`)).toBe(root[0]);
    expect(doc.body.style.overflow).toBe("hidden");
    scope.dispose();
    await vi.waitFor(() => expect(end).toHaveBeenCalledOnce());
    expect(doc.querySelector(".layui-layer,.layui-layer-shade,#content")).toBeNull();
    expect(doc.body.style.overflow).toBe("");
});

it("removes abandoned Layer object content after the close animation window", () => {
    dom = new JSDOM('<div id="layui-layer7" class="layui-layer"><div id="content"></div></div>');
    const doc = dom.window.document, root = jquery(dom.window)(doc.querySelector("#content"));
    const scope = new LifecycleScope("owned-dialog"), end = vi.fn();
    vi.useFakeTimers();
    try {
        openOwnedDialog({ open: () => 7, close() {} }, scope, { root, content: root, end });
        scope.dispose();
        expect(root[0].isConnected).toBe(true);
        vi.advanceTimersByTime(200);
        expect(root[0].isConnected).toBe(false);
        expect(doc.querySelector("#layui-layer7")).toBeNull();
        expect(end).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
});

it.each(["loading-container", "fancybox-container fancybox-is-open"])("shares the focus guard and yields to a visible %s", async classes => {
    dom = new JSDOM('<button id="opener">打开</button><div class="layui-layer" id="root"><button>首项</button><button id="requested">末项</button></div>');
    const doc = dom.window.document, root = doc.querySelector("#root"), opener = doc.querySelector("#opener");
    opener.focus();
    const release = trapDialogFocus(root, "#requested");
    await Promise.resolve();
    expect(doc.activeElement.id).toBe("requested");
    opener.focus();
    expect(doc.activeElement.id).toBe("requested");
    const overlay = doc.createElement("div");
    overlay.className = classes;
    overlay.append(doc.createElement("button"));
    doc.body.append(overlay);
    overlay.firstChild.focus();
    expect(doc.activeElement).toBe(overlay.firstChild);
    const tab = new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    overlay.firstChild.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    overlay.remove();
    root.querySelector("#requested").focus();
    release();
    expect(doc.activeElement).toBe(opener);
});
it("consumes UI metadata, preserves callbacks and releases resize listeners", () => {
    dom = new JSDOM('<div id="dialog"></div>');
    vi.stubGlobal("window", dom.window);
    const remove = vi.spyOn(dom.window, "removeEventListener"), success = vi.fn(() => "mounted"), end = vi.fn(() => "closed");
    const options = prepareDialogOptions({ ui: { size: "lg", body: "table" }, success, end, shadeClose: false }, { getDialogArea: () => ["800px", "600px"] });
    expect(options.ui).toBeUndefined();
    expect(Object.getOwnPropertySymbols(options)).toEqual([]);
    expect(options.shadeClose).toBe(false);
    expect(options.area).toEqual(["800px", "600px"]);
    expect(prepareDialogOptions(options)).toBe(options);
    const copied = { ...options };
    expect(prepareDialogOptions(copied)).toBe(copied);
    const root = dom.window.document.querySelector("#dialog");
    expect(options.success(root, 7)).toBe("mounted");
    expect(root.dataset.jhsDialogBody).toBe("table");
    Object.defineProperty(dom.window, "innerWidth", { value:390, configurable:true });
    dom.window.dispatchEvent(new dom.window.Event("resize"));
    expect(root.style.maxWidth).toBe("374px");
    expect(options.end("reason")).toBe("closed");
    expect(end).toHaveBeenCalledExactlyOnceWith("reason");
    expect(remove.mock.calls.some(([event]) => event === "resize")).toBe(true);
});

it("owns one iframe scroll lock across repeated success and ignores success after end", () => {
    dom = new JSDOM('<div id="dialog"></div>'); vi.stubGlobal("window",dom.window);
    const root=dom.window.document.querySelector('#dialog'), success=vi.fn();
    const options=prepareDialogOptions({type:2,scrollbar:false,success});
    options.success(root,1); options.success(root,1);
    expect(success).toHaveBeenCalledTimes(2);
    expect(dom.window.document.body.style.overflow).toBe('hidden');
    options.end();
    expect(dom.window.document.body.style.overflow).toBe('');
    options.success(root,1);
    expect(success).toHaveBeenCalledTimes(2);
    expect(dom.window.document.body.style.overflow).toBe('');
});
it("clamps and centers against the client viewport when innerWidth includes a scrollbar gutter",()=>{
    dom=new JSDOM('<div id="dialog"></div>');vi.stubGlobal("window",dom.window);
    const doc=dom.window.document,root=doc.querySelector("#dialog");
    Object.defineProperty(doc.documentElement,"clientWidth",{configurable:true,value:360});
    Object.defineProperty(doc.documentElement,"clientHeight",{configurable:true,value:640});
    Object.defineProperty(dom.window,"innerWidth",{configurable:true,value:372});
    Object.defineProperty(dom.window,"innerHeight",{configurable:true,value:652});
    Object.defineProperty(root,"offsetLeft",{get:()=>parseFloat(root.style.left)||0});
    Object.defineProperty(root,"offsetTop",{get:()=>parseFloat(root.style.top)||0});
    root.getBoundingClientRect=()=>new dom.window.DOMRect(root.offsetLeft,root.offsetTop,Math.min(parseFloat(root.style.width)||800,parseFloat(root.style.maxWidth)||Infinity),Math.min(parseFloat(root.style.height)||700,parseFloat(root.style.maxHeight)||Infinity));
    const options=prepareDialogOptions({type:1,ui:{size:"md",body:"scroll"}},{getDialogArea:()=>["800px","700px"]});
    options.success(root,1);
    expect(root.style.maxWidth).toBe("344px");expect(root.style.maxHeight).toBe("624px");
    expect(root.getBoundingClientRect().right).toBe(352);expect(root.getBoundingClientRect().bottom).toBe(632);
    options.end();
});

it("releases a removed iframe dialog even when the vendor end callback is absent", async () => {
    dom=new JSDOM('<div id="dialog"></div>'); vi.stubGlobal('window',dom.window);
    const root=dom.window.document.querySelector('#dialog'), options=prepareDialogOptions({type:2,scrollbar:false});
    options.success(root,1); expect(dom.window.document.body.style.overflow).toBe('hidden');
    root.remove(); await Promise.resolve();
    expect(dom.window.document.body.style.overflow).toBe('');
    options.end(); expect(dom.window.document.body.style.overflow).toBe('');
});

it("names the dialog, contains keyboard focus and restores its opener", async () => {
    dom = new JSDOM('<button id="opener">打开</button><div class="layui-layer" id="dialog"><div class="layui-layer-title">影片</div><button id="first">首项</button><button id="last">末项</button></div>');
    vi.stubGlobal("window", dom.window);
    const doc = dom.window.document, root = doc.querySelector('#dialog'), opener = doc.querySelector('#opener');
    opener.focus();
    const options = prepareDialogOptions({ type:1, ui:{body:'scroll'} });
    options.success(root, 1); await Promise.resolve();
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-labelledby')).toBe(root.querySelector('.layui-layer-title').id);
    expect(doc.activeElement.id).toBe('first');
    const tab = shiftKey => doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Tab',shiftKey,bubbles:true,cancelable:true}));
    tab(true); expect(doc.activeElement.id).toBe('last');
    tab(false); expect(doc.activeElement.id).toBe('first');
    opener.focus(); expect(doc.activeElement.id).toBe('first');
    options.end(); expect(doc.activeElement).toBe(opener);
    opener.focus(); expect(doc.activeElement).toBe(opener);
});

it("leaves caller focus and iframe ownership intact and skips closed initial focus", async () => {
    dom = new JSDOM('<button id="opener">打开</button><div id="dialog"><button>内容</button></div>');
    vi.stubGlobal('window',dom.window);
    const doc=dom.window.document, root=doc.querySelector('#dialog'), opener=doc.querySelector('#opener');
    opener.focus();
    for (const config of [{type:1,ui:{focus:'caller'}},{type:2,ui:{body:'scroll'}}]) {
        const options=prepareDialogOptions(config);options.success(root,1);await Promise.resolve();
        expect(doc.activeElement).toBe(opener);options.end();
    }
    const options=prepareDialogOptions({type:1,ui:{body:'scroll'}});options.success(root,2);options.end();await Promise.resolve();
    expect(doc.activeElement).toBe(opener);
});

it("lets nested viewers and portal menus own focus without trapping the background",async()=>{
    dom=new JSDOM('<button id="opener">打开</button><div class="layui-layer" style="z-index:10" id="dialog"><button id="anchor">菜单</button><div id="menu"><button id="menuItem">动作</button></div></div>');
    vi.stubGlobal('window',dom.window);
    const doc=dom.window.document,root=doc.querySelector('#dialog'),opener=doc.querySelector('#opener');opener.focus();
    const options=prepareDialogOptions({type:1,ui:{body:'scroll'}});options.success(root,1);await Promise.resolve();
    const popover=new OwnedPopover(doc.querySelector('#anchor'),doc.querySelector('#menu'));popover.open();
    expect(doc.activeElement.id).toBe('menuItem');popover.close(true);
    const viewer=doc.createElement('div');viewer.className='viewer-container';viewer.innerHTML='<button id="viewerAction">图片</button>';doc.body.append(viewer);
    viewer.querySelector('button').focus();expect(doc.activeElement.id).toBe('viewerAction');
    viewer.remove();doc.querySelector('#anchor').focus();expect(doc.activeElement.id).toBe('anchor');
    options.end();expect(doc.activeElement).toBe(opener);
});

it("restores nested Layer focus after native removal and still respects later higher layers", async () => {
    dom = new JSDOM('<button id="opener">打开</button><script src="https://example.test/layer.js"></script>', { runScripts: "outside-only" });
    const { window } = dom, doc = window.document;
    window.jQuery = jquery(window);
    window.eval(readFileSync(join(import.meta.dirname, "browser/fixtures/layer-runtime/layer-1.0.9.min.js"), "utf8"));
    vi.stubGlobal("window", window);
    const computed = window.getComputedStyle.bind(window);
    // Chromium returns no computed z-index after Layer removes its DOM, unlike jsdom.
    vi.spyOn(window, "getComputedStyle").mockImplementation(node => !node.isConnected
        ? new Proxy(computed(node), { get: (style, key) => key === "zIndex" ? "" : Reflect.get(style, key) })
        : computed(node));
    const open = (label, zIndex) => window.layer.open(prepareDialogOptions({ type: 1, title: label, content: `<button id="${label}">${label}</button>`, zIndex, anim: -1, ui: {} }));
    const close = async id => { window.layer.close(id); await new Promise(resolve => window.setTimeout(resolve, 0)); };
    doc.querySelector("#opener").focus();
    const parent = open("parent", 100); await Promise.resolve();
    const child = open("child", 200); await Promise.resolve();
    doc.querySelector(`#layui-layer${child}`).style.zIndex = "300";
    await close(child);
    expect(doc.activeElement.id).toBe("parent");
    const lower = open("lower", 200); await Promise.resolve();
    const higher = doc.createElement("div"); higher.className = "layui-layer"; higher.style.zIndex = "400";
    higher.innerHTML = '<button id="higher">higher</button>'; doc.body.append(higher); higher.firstChild.focus();
    await close(lower);
    expect(doc.activeElement.id).toBe("higher");
    higher.remove(); doc.querySelector("#parent").focus();
    await close(parent);
    expect(doc.activeElement.id).toBe("opener");
});

it("recenters content-adaptive forms as their content grows and releases observation", () => {
    dom = new JSDOM('<div id="dialog"></div>'); vi.stubGlobal("window", dom.window);
    const root = dom.window.document.querySelector("#dialog");
    Object.defineProperty(dom.window.document.documentElement, "clientWidth", { value: 390 });
    Object.defineProperty(dom.window.document.documentElement, "clientHeight", { value: 640 });
    let height = 100, resized;
    const disconnect = vi.fn();
    dom.window.ResizeObserver = class {
        constructor(callback) { resized = callback; }
        observe() {}
        disconnect = disconnect;
    };
    Object.defineProperty(root, "offsetLeft", { get: () => parseFloat(root.style.left) || 0 });
    Object.defineProperty(root, "offsetTop", { get: () => parseFloat(root.style.top) || 0 });
    root.getBoundingClientRect = () => new dom.window.DOMRect(root.offsetLeft, root.offsetTop, 300, height);
    const options = prepareDialogOptions({ type: 1, ui: { size: "form", body: "scroll" } }, { getDialogArea: () => ["300px", "auto"] });
    options.success(root, 1);
    expect(root.style.height).toBe("auto"); expect(root.style.top).toBe("270px");
    height = 500; resized(); expect(root.style.top).toBe("70px");
    expect(root.style.maxHeight).toBe("624px");
    options.end(); expect(disconnect).toHaveBeenCalledOnce();
});

it("keeps sm width with autoHeight, constrains maxHeight, recenters via ResizeObserver, and preserves 640px default", () => {
    dom = new JSDOM('<div id="dialog"></div>'); vi.stubGlobal("window", dom.window);
    const doc = dom.window.document, root = doc.querySelector("#dialog");
    Object.defineProperty(doc.documentElement, "clientWidth", { configurable: true, value: 1440 });
    Object.defineProperty(doc.documentElement, "clientHeight", { configurable: true, value: 900 });
    Object.defineProperty(dom.window, "innerWidth", { configurable: true, value: 1440 });
    Object.defineProperty(dom.window, "innerHeight", { configurable: true, value: 900 });
    let height = 200, resized, observeCalls = 0;
    const disconnect = vi.fn();
    dom.window.ResizeObserver = class {
        constructor(callback) { resized = callback; }
        observe() { observeCalls += 1; }
        disconnect = disconnect;
    };
    Object.defineProperty(root, "offsetLeft", { get: () => parseFloat(root.style.left) || 0 });
    Object.defineProperty(root, "offsetTop", { get: () => parseFloat(root.style.top) || 0 });
    root.getBoundingClientRect = () => new dom.window.DOMRect(root.offsetLeft, root.offsetTop, parseFloat(root.style.width) || 480, height);

    const resolveArea = size => getDialogArea(size, dom.window);
    const autoOptions = prepareDialogOptions({ type: 1, ui: { size: "sm", body: "scroll", autoHeight: true } }, { getDialogArea: resolveArea });
    expect(autoOptions.area).toEqual(["480px", "auto"]);
    autoOptions.success(root, 1);
    expect(root.style.width).toBe("480px");
    expect(root.style.height).toBe("auto");
    expect(root.style.maxHeight).toBe("884px");
    expect(root.style.left).toBe("480px");
    expect(root.style.top).toBe("350px");
    expect(observeCalls).toBe(1);

    height = 520;
    resized();
    expect(root.style.top).toBe("190px");

    Object.defineProperty(doc.documentElement, "clientWidth", { configurable: true, value: 390 });
    Object.defineProperty(doc.documentElement, "clientHeight", { configurable: true, value: 844 });
    Object.defineProperty(dom.window, "innerWidth", { configurable: true, value: 390 });
    Object.defineProperty(dom.window, "innerHeight", { configurable: true, value: 844 });
    dom.window.dispatchEvent(new dom.window.Event("resize"));
    expect(root.style.width).toBe("374px");
    expect(root.style.height).toBe("auto");
    expect(root.style.maxHeight).toBe("828px");
    autoOptions.end();
    expect(disconnect).toHaveBeenCalledOnce();

    Object.defineProperty(doc.documentElement, "clientWidth", { configurable: true, value: 1440 });
    Object.defineProperty(doc.documentElement, "clientHeight", { configurable: true, value: 900 });
    Object.defineProperty(dom.window, "innerWidth", { configurable: true, value: 1440 });
    Object.defineProperty(dom.window, "innerHeight", { configurable: true, value: 900 });
    const defaultOptions = prepareDialogOptions({ type: 1, ui: { size: "sm", body: "scroll" } }, { getDialogArea: resolveArea });
    expect(defaultOptions.area).toEqual(["480px", "640px"]);
    defaultOptions.success(root, 2);
    expect(root.style.width).toBe("480px");
    expect(root.style.height).toBe("640px");
    expect(observeCalls).toBe(1);
    defaultOptions.end();
});

it("stops trapping focus while layer-anim-close is animating out and preserves focus moved to underlying dialog", async () => {
    dom = new JSDOM('<button id="opener">打开</button><div class="layui-layer" style="z-index:10" id="parent"><button id="parentFirst">首项</button><input id="parentInput" type="text"></div><div class="layui-layer" style="z-index:20" id="child"><button id="childBtn">确认</button></div>');
    vi.stubGlobal("window", dom.window);
    const doc = dom.window.document;
    const parent = doc.querySelector("#parent"), child = doc.querySelector("#child"), input = doc.querySelector("#parentInput");
    const parentOpts = prepareDialogOptions({ type: 1, ui: { body: "scroll" } });
    parentOpts.success(parent, 1); await Promise.resolve();
    const childOpts = prepareDialogOptions({ type: 1, ui: { body: "scroll" } });
    childOpts.success(child, 2); await Promise.resolve();
    expect(doc.activeElement.id).toBe("childBtn");

    child.classList.add("layer-anim-close");
    input.focus();
    expect(doc.activeElement).toBe(input);

    childOpts.end();
    expect(doc.activeElement).toBe(input);
    parentOpts.end();
});

it("closes tier-1 dialogs on genuine shade click and blocks drag-out or non-primary pointer clicks", () => {
    dom = new JSDOM('<div class="layui-layer-shade" id="layui-layer-shade7"></div><div class="layui-layer" id="layui-layer7" style="z-index:10"><div id="inner">文本内容</div></div>', { url: "https://example.test/" });
    vi.stubGlobal("window", dom.window);
    const doc = dom.window.document;
    const root = doc.querySelector("#layui-layer7"), shade = doc.querySelector("#layui-layer-shade7"), inner = doc.querySelector("#inner");
    const addDocSpy = vi.spyOn(doc, "addEventListener");
    const removeDocSpy = vi.spyOn(doc, "removeEventListener");
    const removeShadeSpy = vi.spyOn(shade, "removeEventListener");
    const close = vi.fn();
    const options = prepareDialogOptions({ type: 1, ui: { body: "scroll" } }, { close });
    expect(options.shadeClose).toBe(false);
    options.success(root, 7);

    inner.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 }));
    shade.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    expect(close).not.toHaveBeenCalled();

    if (dom.window.PointerEvent) {
        inner.dispatchEvent(new dom.window.PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        shade.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        expect(close).not.toHaveBeenCalled();
    }

    shade.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 }));
    inner.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    shade.click();
    expect(close).toHaveBeenCalledTimes(1);

    shade.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 2 }));
    shade.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    expect(close).toHaveBeenCalledTimes(1);

    shade.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 }));
    shade.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    expect(close).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenLastCalledWith(7);

    shade.click();
    expect(close).toHaveBeenCalledTimes(3);

    options.end();
    shade.click();
    expect(close).toHaveBeenCalledTimes(3);

    const capturedEvents = addDocSpy.mock.calls.filter(([, , capture]) => capture === true).map(([event]) => event);
    for (const eventName of ["pointerdown", "mousedown", "click"]) {
        expect(capturedEvents).toContain(eventName);
        expect(removeDocSpy.mock.calls.some(([event, , capture]) => event === eventName && capture === true)).toBe(true);
    }
    expect(removeShadeSpy.mock.calls.some(([event]) => event === "click")).toBe(true);
});

it("routes tier-2 shade clicks through cancel before closing", () => {
    dom = new JSDOM('<div class="layui-layer-shade" id="layui-layer-shade8"></div><div class="layui-layer" id="layui-layer8" style="z-index:10"><button>内容</button></div>', { url: "https://example.test/" });
    vi.stubGlobal("window", dom.window);
    const doc = dom.window.document, root = doc.querySelector("#layui-layer8"), shade = doc.querySelector("#layui-layer-shade8");
    const close = vi.fn();
    let allow = false;
    const cancel = vi.fn(() => allow);
    const options = prepareDialogOptions({ type: 1, cancel }, { close });
    options.success(root, 8);

    shade.click();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(8, root);
    expect(close).not.toHaveBeenCalled();

    allow = true;
    shade.click();
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledExactlyOnceWith(8);
    options.end();
});

it("blocks tier-3, busy state, and higher-overlay shade clicks without leaking listeners", () => {
    dom = new JSDOM('<div class="layui-layer-shade" id="layui-layer-shade9"></div><div class="layui-layer" id="layui-layer9" style="z-index:10"><span id="child"></span></div>', { url: "https://example.test/" });
    vi.stubGlobal("window", dom.window);
    const doc = dom.window.document, root = doc.querySelector("#layui-layer9"), shade = doc.querySelector("#layui-layer-shade9"), child = doc.querySelector("#child");

    for (const blockedConfig of [{ type: 1, shadeClose: false }, { type: 3 }, { type: 1, shade: false }, { type: 1, shade: 0 }]) {
        const close = vi.fn();
        const opts = prepareDialogOptions(blockedConfig, { close });
        opts.success(root, 9);
        shade.click();
        expect(close).not.toHaveBeenCalled();
        opts.end();
    }

    let canClose = false;
    const close = vi.fn();
    const opts = prepareDialogOptions({ type: 1, ui: { canShadeClose: () => canClose } }, { close });
    opts.success(root, 9);
    shade.click();
    expect(close).not.toHaveBeenCalled();

    canClose = true;
    root.setAttribute("aria-busy", "true");
    shade.click();
    expect(close).not.toHaveBeenCalled();
    root.removeAttribute("aria-busy");

    child.setAttribute("data-jhs-dialog-busy", "true");
    shade.click();
    expect(close).not.toHaveBeenCalled();
    child.removeAttribute("data-jhs-dialog-busy");

    const higher = doc.createElement("div");
    higher.className = "layui-layer";
    higher.style.zIndex = "20";
    doc.body.append(higher);
    shade.click();
    expect(close).not.toHaveBeenCalled();
    higher.remove();

    for (const [overlayClass, zIndex] of [
        ["loading-container", "5"],
        ["fancybox-container fancybox-is-open", "5"],
        ["viewer-container", "5"],
        ["jhs-quick-setting-sheet", "20"],
    ]) {
        const blocker = doc.createElement("div");
        blocker.className = overlayClass;
        blocker.style.zIndex = zIndex;
        doc.body.append(blocker);
        shade.click();
        expect(close).not.toHaveBeenCalled();
        blocker.remove();
    }

    shade.click();
    expect(close).toHaveBeenCalledExactlyOnceWith(9);
    opts.end();
});

it("prevents real Layer shadeClose from bypassing cancel guard", () => {
    dom = new JSDOM('<script src="https://example.test/layer.js"></script>', { runScripts: "outside-only" });
    const { window } = dom, doc = window.document;
    window.jQuery = jquery(window);
    window.eval(readFileSync(join(import.meta.dirname, "browser/fixtures/layer-runtime/layer-1.0.9.min.js"), "utf8"));
    vi.stubGlobal("window", window);
    const cancel = vi.fn(() => false);
    const id = window.layer.open(prepareDialogOptions({
        type: 1, title: "守卫弹窗", content: "<div>内容</div>", shadeClose: true, anim: -1, cancel,
    }, { close: layerId => window.layer.close(layerId) }));
    const shade = doc.querySelector(`#layui-layer-shade${id}`);
    expect(shade).not.toBeNull();
    shade.click();
    expect(cancel).toHaveBeenCalledOnce();
    expect(doc.querySelector(`#layui-layer${id}`)).not.toBeNull();
    window.layer.close(id);
});

it("closes real Layer tier-1 dialogs on shade click while blocking drag-out and right-click", async () => {
    dom = new JSDOM('<script src="https://example.test/layer.js"></script>', { url: "https://example.test/", runScripts: "outside-only" });
    const { window } = dom, doc = window.document;
    window.jQuery = jquery(window);
    window.eval(readFileSync(join(import.meta.dirname, "browser/fixtures/layer-runtime/layer-1.0.9.min.js"), "utf8"));
    vi.stubGlobal("window", window);
    const close = vi.fn(layerId => window.layer.close(layerId));
    const id = window.layer.open(prepareDialogOptions({
        type: 1, title: "普通弹窗", content: '<div id="real-layer-inner">正文</div>', anim: -1, isOutAnim: false,
    }, { close }));
    const shade = doc.querySelector(`#layui-layer-shade${id}`);
    const inner = doc.querySelector("#real-layer-inner");
    expect(Boolean(shade)).toBe(true);

    inner.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, button: 0 }));
    shade.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    expect(close).not.toHaveBeenCalled();
    expect(Boolean(doc.querySelector(`#layui-layer${id}`))).toBe(true);

    shade.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, button: 2 }));
    shade.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    expect(close).not.toHaveBeenCalled();
    expect(Boolean(doc.querySelector(`#layui-layer${id}`))).toBe(true);

    shade.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, button: 0 }));
    shade.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    expect(close).toHaveBeenCalledExactlyOnceWith(id);
    await vi.waitFor(() => expect(Boolean(doc.querySelector(`#layui-layer${id}`))).toBe(false));
});

it('blocks shade clicks when a descendant carries aria-busy="true" and resumes after removal', () => {
    dom = new JSDOM('<div class="layui-layer-shade" id="layui-layer-shade10"></div><div class="layui-layer" id="layui-layer10" style="z-index:10"><button id="busy-btn">核实</button></div>', { url: "https://example.test/" });
    vi.stubGlobal("window", dom.window);
    const doc = dom.window.document;
    const root = doc.querySelector("#layui-layer10");
    const shade = doc.querySelector("#layui-layer-shade10");
    const busyBtn = doc.querySelector("#busy-btn");
    const close = vi.fn();
    const options = prepareDialogOptions({ type: 1, ui: { body: "scroll" } }, { close });
    options.success(root, 10);

    busyBtn.setAttribute("aria-busy", "true");
    shade.click();
    expect(close).not.toHaveBeenCalled();

    busyBtn.removeAttribute("aria-busy");
    shade.click();
    expect(close).toHaveBeenCalledExactlyOnceWith(10);
    options.end();
});

it("blocks Escape, cancel button, and shade clicks while openOne115Subdialog is applying async patch", async () => {
    dom = new JSDOM('<!doctype html><html><body><button id="opener">打开</button></body></html>', { url: "https://example.test/" });
    const doc = dom.window.document;
    const $ = jquery(dom.window);
    vi.stubGlobal("$", $);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", doc);
    vi.stubGlobal("HTMLElement", dom.window.HTMLElement);

    let nextId = 0;
    const layers = new Map();
    const layerRuntime = {
        open: vi.fn((opts) => {
            const id = ++nextId;
            const shade = doc.createElement("div");
            shade.id = `layui-layer-shade${id}`;
            shade.className = "layui-layer-shade";
            const box = doc.createElement("div");
            box.id = `layui-layer${id}`;
            box.className = "layui-layer";
            box.style.zIndex = String(opts.zIndex || 100);
            const title = doc.createElement("div");
            title.className = "layui-layer-title";
            title.textContent = opts.title || "";
            const contentEl = opts.content?.jquery ? opts.content[0] : opts.content;
            box.append(title, contentEl);
            doc.body.append(shade, box);
            layers.set(id, { box, shade, end: opts.end });
            opts.success?.(box, id);
            return id;
        }),
        close: vi.fn((id) => {
            const layer = layers.get(id);
            if (!layer) return;
            layers.delete(id);
            layer.shade.remove();
            layer.box.remove();
            layer.end?.();
        }),
    };
    const esc = new DialogEscController({ jquery: $, close: (id) => layerRuntime.close(id), document: doc });
    const dialog = new LayerDialogAdapter(layerRuntime);

    let resolvePatch;
    const patchPromise = new Promise((resolve) => { resolvePatch = resolve; });
    const session = {
        snapshot: () => ({ oneOneFiveSubtitleDefaultDir: "/初始" }),
        patch: vi.fn(() => patchPromise),
    };
    const onApplied = vi.fn();
    const onCancel = vi.fn();
    const trigger = doc.querySelector("#opener");
    trigger.focus();

    openOne115Subdialog({
        document: doc,
        dialog,
        ui: {
            jquery: $,
            getDialogArea: () => ["720px", "700px"],
            setupEscClose: esc.setupEscClose.bind(esc),
            releaseEscClose: esc.releaseEscClose.bind(esc),
        },
        jquery: $,
        session,
        title: "异步提交守卫测试",
        trigger,
        keys: ["oneOneFiveSubtitleDefaultDir"],
        renderBody: ({ document: bodyDoc, body, draft }) => {
            const input = bodyDoc.createElement("input");
            input.type = "text";
            input.value = draft.oneOneFiveSubtitleDefaultDir || "";
            input.addEventListener("input", () => { draft.oneOneFiveSubtitleDefaultDir = input.value; });
            body.append(input);
        },
        onApplied,
        onCancel,
    });

    const shell = doc.querySelector("[data-jhs-115-subdialog-shell]");
    const layerBox = doc.querySelector("#layui-layer1");
    const shade = doc.querySelector("#layui-layer-shade1");
    const input = shell.querySelector("input");
    input.value = "/新目录";
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

    shell.querySelector("[data-jhs-115-subdialog-apply]").click();
    expect(session.patch).toHaveBeenCalledExactlyOnceWith({ oneOneFiveSubtitleDefaultDir: "/新目录" });

    shell.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    layerBox.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    shell.querySelector("[data-jhs-115-subdialog-cancel]").click();
    shade.click();

    expect(onCancel).not.toHaveBeenCalled();
    expect(layerRuntime.close).not.toHaveBeenCalled();
    expect(doc.querySelector("[data-jhs-115-subdialog-shell]")).toBe(shell);

    resolvePatch();
    await vi.waitFor(() => expect(doc.querySelector("[data-jhs-115-subdialog-shell]")).toBeNull());
    expect(onApplied).toHaveBeenCalledExactlyOnceWith({ oneOneFiveSubtitleDefaultDir: "/新目录" });
    expect(onCancel).not.toHaveBeenCalled();
    expect(layerRuntime.close).toHaveBeenCalledExactlyOnceWith(1);
    esc.dispose();
});
