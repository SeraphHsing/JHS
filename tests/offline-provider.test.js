import jqueryFactory from "jquery";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { OfflineProviderRegistry } from "../src/features/external-bridge/offline-provider-registry.js";
import { UnifiedOfflineController } from "../src/features/external-bridge/unified-offline-controller.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";

function loadRegistry() { return OfflineProviderRegistry; }

function loadOfflinePlugin(submit, history = vi.fn(async () => {})) {
    const dom = new JSDOM('<button class="jhs-offline-btn">离线</button>', { url: "https://javdb.example/v/abc-1" }), $ = jqueryFactory(dom.window);
    const layer = {
        close: vi.fn(),
        open: vi.fn(options => { options.content.appendTo("body"); return 7; }),
    };
    const stateService = { appendOfflineHistory: history, patch: vi.fn(), getState: vi.fn(async () => ({ stateFlags: { downloaded: true } })) }, closePage = vi.fn().mockResolvedValue(true);
    const notifications = { ok: vi.fn(), error: vi.fn(), info: vi.fn() }, confirm = vi.fn();
    const settings = { snapshot: () => ({ needClosePage: "yes", offlineProviderMode: "ask" }) };
    const context = { show: notifications, utils: { q: confirm } };
    const scope = new LifecycleScope("test:offline");
    const plugin = new UnifiedOfflineController({
        window: dom.window, document: dom.window.document, route: "detail", site: "javdb",
        hostAdapter: { site: "javdb", locateListItems: () => [], readMovieRef: () => ({ carNum: "ABC-1" }) },
        offline: { submitWithIntegration: vi.fn(), getIntegrationHomeUrl: () => "https://pan.example/" },
        dialog: { open: layer.open, close: layer.close }, state: stateService, settings,
        styles: { register: vi.fn(() => () => {}) }, events: { on: vi.fn(() => () => {}) },
        pan123Credential: { getStoredToken: async () => "token" }, ui: { jquery: $, confirm, closePage, getDialogArea: vi.fn(() => []), getOwningLayerIndex: vi.fn(() => 9) },
        notifications, diagnostics: { recordError: vi.fn() }, scope,
    });
    const provider = { id: "115", name: "115", isEnabled: async () => true, submit };
    plugin.registry = { getCandidates: vi.fn(async () => [ { provider, availability: { authState: "ready" } } ]), updateAvailability: vi.fn() };
    return { $, button: $("button"), closePage, context, history, layer, plugin, scope, stateService };
}

describe("offline provider registry", () => {
    it("forwards the configured 115 folder without coercing its digits", async () => {
        const { plugin, scope } = loadOfflinePlugin(vi.fn());
        const snapshot = { enable115Offline: true, oneOneFiveOfflineFolderId: " 01234567890123456789 " };
        plugin.settings = { snapshot: () => snapshot };
        plugin.registry = new OfflineProviderRegistry();
        plugin.offline.submitWithIntegration = vi.fn();
        plugin.registerProviders();
        const { submit } = plugin.registry.providers.get("115");
        submit("magnet:?xt=test", {});
        expect(plugin.offline.submitWithIntegration).toHaveBeenLastCalledWith("one115", "magnet:?xt=test", expect.objectContaining({ folderId: "01234567890123456789" }));
        delete snapshot.oneOneFiveOfflineFolderId;
        submit("ed2k://file", {});
        expect(plugin.offline.submitWithIntegration.mock.lastCall[2]).not.toHaveProperty("folderId");
        snapshot.oneOneFiveOfflineFolderId = "12/34";
        expect(() => submit("ed2k://file", {})).toThrow("115 离线目录 ID");
        expect(plugin.offline.submitWithIntegration).toHaveBeenCalledTimes(2);
        scope.dispose();
    });

    it("explains disabled, unsupported and unauthenticated candidates without exposing credentials", async () => {
        const Registry=loadRegistry(),registry=new Registry();
        registry.register({id:"123",name:"123 云盘",capabilities:["magnet"],isEnabled:async()=>true,getAvailability:async()=>({available:false,authState:"token-missing",reason:"尚未同步 123 授权"}),submit(){}});
        registry.register({id:"115",name:"115",capabilities:["magnet","ed2k"],isEnabled:async()=>false,getAvailability:vi.fn(),submit(){}});
        expect(await registry.getCandidates("magnet:?xt=test")).toEqual([]);
        expect(registry.getUnavailableReason()).toBe("123 云盘：尚未同步 123 授权；115：未启用");
        await registry.getCandidates("ed2k://file");
        expect(registry.getUnavailableReason()).toBe("123 云盘：不支持 ED2K；115：未启用");
        registry.providers.delete("123");
        await registry.getCandidates("magnet:?xt=test");
        expect(registry.getUnavailableReason()).toBe("123 云盘：授权桥接插件未加载或已禁用；115：未启用");
    });

    it("refreshes rejected availability on a manual submission before giving up", async () => {
        const submit=vi.fn(async()=>{}),{plugin,button}=loadOfflinePlugin(submit);
        plugin.registry.getCandidates.mockImplementation(async(_resource,{force})=>force?[{provider:{id:"123",name:"123 云盘",isEnabled:async()=>true,submit},availability:{authState:"ready"}}]:[]);
        await plugin.submitResource({},"magnet:?xt=test",button,{carNum:"ABC-123"});
        expect(submit).toHaveBeenCalledOnce();
        expect(plugin.registry.getCandidates).toHaveBeenLastCalledWith("magnet:?xt=test",{force:true});
    });
    it("filters resources by enabled capability and availability", async () => {
        const Registry = loadRegistry(), registry = new Registry(), ready = vi.fn().mockResolvedValue({ available: true, authState: "ready" });
        registry.register({ id: "123", name: "123", capabilities: ["magnet"], isEnabled: async () => true, getAvailability: ready, submit() {} });
        registry.register({ id: "115", name: "115", capabilities: ["magnet", "ed2k"], isEnabled: async () => true, getAvailability: async () => ({ available: true, authState: "unknown" }), submit() {} });
        expect((await registry.getCandidates("ed2k://file")).map(item => item.provider.id)).toEqual(["115"]);
        expect((await registry.getCandidates("magnet:?xt=urn:btih:abc")).map(item => item.provider.id)).toEqual(["123", "115"]);
        await registry.getCandidates("magnet:?xt=urn:btih:def");
        expect(ready).toHaveBeenCalledTimes(1);
    });

    it("excludes login-required providers before ranking", async () => {
        const Registry = loadRegistry(), registry = new Registry();
        registry.register({ id: "115", name: "115", capabilities: ["ed2k"], isEnabled: async () => true, getAvailability: async () => ({ available: false, authState: "login-required" }), submit() {} });
        expect(await registry.getCandidates("ed2k://file")).toEqual([]);
    });

    it("uses short negative caching and lets manual retry force an immediate refresh", async () => {
        const Registry = loadRegistry(), registry = new Registry(), availability = vi.fn()
            .mockResolvedValueOnce({ available: false, authState: "login-required" })
            .mockResolvedValue({ available: true, authState: "ready" });
        registry.register({ id: "115", name: "115", capabilities: ["magnet"], isEnabled: async () => true, getAvailability: availability, submit() {} });
        expect(await registry.getCandidates("magnet:?xt=one")).toEqual([]);
        expect(await registry.getCandidates("magnet:?xt=one")).toEqual([]);
        expect(availability).toHaveBeenCalledOnce();
        expect((await registry.getCandidates("magnet:?xt=one", { force: true }))[0].provider.id).toBe("115");
        expect(availability).toHaveBeenCalledTimes(2);
        expect(registry.positiveTtl).toBe(300000);
        expect(registry.negativeTtl).toBe(20000);
    });

    it("treats a persisted string false as disabled instead of enabling the provider", async () => {
        const { plugin } = loadOfflinePlugin(vi.fn());
        plugin.registry = new OfflineProviderRegistry();
        plugin.settings = { snapshot: () => ({ enable115Offline: "false", enable123Offline: "false" }) };
        plugin.registerProviders();
        expect(await plugin.registry.providers.get("115").isEnabled()).toBe(false);
        expect(await plugin.registry.providers.get("123").isEnabled()).toBe(false);
    });
});

describe("unified offline button state", () => {
    it("uses the saved provider mode when multiple providers support the resource", async () => {
        const { plugin, layer } = loadOfflinePlugin(vi.fn());
        const candidates = [
            { provider: { id: "123", name: "123 云盘" }, availability: { authState: "ready" } },
            { provider: { id: "115", name: "115" }, availability: { authState: "ready" } },
        ];
        const preferred = candidates[1];
        plugin.settings = { snapshot: () => ({ offlineProviderMode: "115" }) };

        await expect(plugin.chooseCandidate({}, candidates)).resolves.toBe(preferred);
        expect(layer.open).not.toHaveBeenCalled();
    });

    it("releases the button when busy-state initialization throws", async () => {
        const submit=vi.fn(), {plugin,button}=loadOfflinePlugin(submit);
        vi.spyOn(button,"attr").mockImplementationOnce(()=>{throw new Error("button failed");});
        await plugin.submitResource({},"magnet:?xt=init",button,{carNum:"ABC-1"});
        expect(button.hasClass("loading")).toBe(false); expect(submit).not.toHaveBeenCalled();
    });
    it("settles a provider chooser closed through its end callback", async () => {
        const {plugin,layer}=loadOfflinePlugin(vi.fn());
        const candidates=[{provider:{id:"123",name:"123"},availability:{authState:"ready"}},{provider:{id:"115",name:"115"},availability:{authState:"ready"}}];
        const pending=plugin.chooseCandidate({},candidates);
        await vi.waitFor(()=>expect(layer.open).toHaveBeenCalledOnce());
        layer.open.mock.calls[0][0].end(); await expect(pending).resolves.toBeNull();
    });
    it("closes an open provider chooser and resolves it when its owning Feature stops", async () => {
        const { plugin, layer, scope } = loadOfflinePlugin(vi.fn());
        const candidates = [
            { provider: { id: "123", name: "123" }, availability: { authState: "ready" } },
            { provider: { id: "115", name: "115" }, availability: { authState: "unknown" } },
        ];
        const pending = plugin.chooseCandidate({}, candidates);
        await vi.waitFor(() => expect(layer.open).toHaveBeenCalledOnce());
        scope.dispose();
        await expect(pending).resolves.toBeNull();
        expect(layer.close).toHaveBeenCalledWith(7);
    });
    it("releases ownership when availability fails and allows an immediate retry", async () => {
        const submit = vi.fn(async () => {}), { plugin,button } = loadOfflinePlugin(submit);
        plugin.registry.getCandidates.mockRejectedValueOnce(new Error("availability failed"));
        await plugin.submitResource({}, "magnet:?xt=retry", button, {carNum:"ABC-1"});
        expect(button.hasClass("loading")).toBe(false);
        await plugin.submitResource({}, "magnet:?xt=retry", button, {carNum:"ABC-1"});
        expect(submit).toHaveBeenCalledOnce();
    });
    it("locks the initiating button before availability awaits and rejects a provider disabled during selection", async () => {
        const submit = vi.fn(async () => {}), { plugin, button } = loadOfflinePlugin(submit);
        const candidates = await plugin.registry.getCandidates();
        plugin.registry.getCandidates.mockClear();
        let releaseCandidates;
        plugin.registry.getCandidates.mockImplementation(() => new Promise((resolve) => { releaseCandidates = resolve; }));

        const first = plugin.submitResource({}, "magnet:?xt=single-flight", button, { carNum: "ABC-1" });
        expect(button.hasClass("loading")).toBe(true);
        await plugin.submitResource({}, "magnet:?xt=single-flight", button.clone(), { carNum: "ABC-1" });
        await plugin.submitResource({}, "magnet:?xt=single-flight", button, { carNum: "ABC-1" });
        releaseCandidates(candidates);
        await first;
        expect(plugin.registry.getCandidates).toHaveBeenCalledOnce();
        expect(submit).toHaveBeenCalledOnce();

        const disabledSubmit = vi.fn(async () => {}), disabled = loadOfflinePlugin(disabledSubmit);
        const [candidate] = await disabled.plugin.registry.getCandidates();
        candidate.provider.isEnabled = vi.fn(async () => false);
        disabled.plugin.chooseCandidate = vi.fn(async () => candidate);
        await disabled.plugin.submitResource({}, "magnet:?xt=disabled", disabled.button, { carNum: "ABC-1" });
        expect(candidate.provider.isEnabled).toHaveBeenCalledOnce();
        expect(disabledSubmit).not.toHaveBeenCalled();
        expect(disabled.context.show.error).toHaveBeenCalledWith("所选离线服务已关闭，未提交任务");
    });
    it("does not submit after the owning scope or button disappears during availability", async () => {
        for (const mode of ["scope", "button"]) {
            const submit = vi.fn(), {plugin,button} = loadOfflinePlugin(submit);
            let release; const candidates = await plugin.registry.getCandidates();
            plugin.lifecycleScope = {disposed:false};
            plugin.registry.getCandidates = () => new Promise(resolve=>{release=resolve;});
            const pending = plugin.submitResource({}, "magnet:?xt=closed", button, {carNum:"ABC-1"});
            if (mode === "scope") plugin.lifecycleScope.disposed = true; else button.remove();
            release(candidates); await pending;
            expect(submit).not.toHaveBeenCalled();
            // Closing owns UI cleanup; completion must not mutate the inactive surface.
            expect(button.hasClass("loading")).toBe(true);
        }
    });
    it("releases a cancelled provider choice without submitting", async () => {
        const submit = vi.fn(), {plugin,button} = loadOfflinePlugin(submit);
        plugin.chooseCandidate = async()=>null;
        await plugin.submitResource({}, "magnet:?xt=cancel", button, {carNum:"ABC-1"});
        expect(submit).not.toHaveBeenCalled(); expect(button.hasClass("loading")).toBe(false);
    });

    it("restores the mounted button when authorization changes before submission", async () => {
        const submit = vi.fn(), { plugin, button, context } = loadOfflinePlugin(submit);
        const candidates = await plugin.registry.getCandidates();
        let session = 1;
        plugin.submissionSession = () => session;
        let releaseCandidates;
        plugin.registry.getCandidates.mockImplementation(() => new Promise(resolve => { releaseCandidates = resolve; }));
        const pending = plugin.submitResource({}, "magnet:?xt=switched", button, { carNum: "ABC-1" });
        expect(button.attr("aria-busy")).toBe("true");
        session += 1;
        releaseCandidates(candidates);
        await pending;
        expect(submit).not.toHaveBeenCalled();
        expect(context.show.error).not.toHaveBeenCalled();
        expect(button.text()).toBe("离线");
        expect(button.attr("aria-busy")).toBeUndefined();
    });
    it("keeps cloud success when local history fails and never records a false failure", async () => {
        const submit = vi.fn(async()=>{}), history = vi.fn(async()=>{throw new Error("disk");});
        const {plugin,button,context}=loadOfflinePlugin(submit,history);
        await plugin.submitResource({}, "magnet:?xt=success", button, {carNum:"ABC-1"});
        expect(submit).toHaveBeenCalledOnce(); expect(history).toHaveBeenCalledOnce();
        expect(history.mock.calls[0][0].status).toBe("submitted"); expect(button.text()).toBe("已提交");
        expect(context.show.error).toHaveBeenCalledWith(expect.stringContaining("任务已创建"));
        expect(context.show.ok).not.toHaveBeenCalled();
        await plugin.submitResource({}, "magnet:?xt=success", button.clone(), { carNum: "ABC-1" });
        expect(submit).toHaveBeenCalledOnce();
    });
    it("keeps the submitted UI state when reporting a local history failure also throws", async () => {
        const submit = vi.fn(async () => {}), history = vi.fn(async () => { throw new Error("disk"); });
        const { plugin, button, context } = loadOfflinePlugin(submit, history);
        context.show.error.mockImplementation(() => { throw new Error("toast unavailable"); });

        await plugin.submitResource({}, "magnet:?xt=notice-failed", button, { carNum: "ABC-1" });

        expect(submit).toHaveBeenCalledOnce();
        expect(history).toHaveBeenCalledOnce();
        expect(button.text()).toBe("已提交");
        expect(context.show.ok).not.toHaveBeenCalled();
        await plugin.submitResource({}, "magnet:?xt=notice-failed", button.clone().removeClass("loading"), { carNum: "ABC-1" });
        expect(submit).toHaveBeenCalledOnce();
    });
    it("reports the provider failure even when recording that failure also fails", async () => {
        const failure = new Error("cloud failure https://private.example/?token=secret"), historyFailure = new Error("disk failure");
        const {plugin,button,context}=loadOfflinePlugin(vi.fn(async()=>{throw failure;}),vi.fn(async()=>{throw historyFailure;}));
        await expect(plugin.submitResource({}, "magnet:?xt=failed", button, {carNum:"ABC-1"})).resolves.toBeUndefined();
        expect(context.show.error).toHaveBeenCalledWith("离线提交失败，请稍后重试"); expect(button.hasClass("loading")).toBe(false);
        expect(context.show.error.mock.calls.flat().join(" ")).not.toContain("secret");
        expect(plugin.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-submit", message: failure.message, error: failure }));
        expect(plugin.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-failure-history", message: historyFailure.message }));
    });
    it("shows the configured 115 login entry only for authentication failures", async () => {
        const authFailure = Object.assign(new Error("115 未登录"), { code: "AUTH_REQUIRED" });
        const enabled = loadOfflinePlugin(vi.fn(async () => { throw authFailure; }));
        enabled.plugin.settings = { snapshot: () => ({ enable115LoginRedirect: true }) };
        enabled.plugin.offline.getIntegrationHomeUrl = () => "https://115.com";
        await enabled.plugin.submitResource({}, "magnet:?xt=needs-login", enabled.button, { carNum: "ABC-1" });
        const login = enabled.$(".jhs-115-login-link");
        expect(login).toHaveLength(1);
        expect(login.attr("href")).toBe("https://115.com");
        expect(login.attr("target")).toBe("_blank");
        expect(login.attr("rel")).toContain("noopener");
        expect(enabled.context.show.error).toHaveBeenCalledWith("离线失败，请登录后重试");
        expect(enabled.context.show.error.mock.calls.flat().join(" ")).not.toContain("https://115.com");
        expect(enabled.plugin.diagnostics.recordError).toHaveBeenCalledWith(expect.objectContaining({ source: "offline-submit", message: authFailure.message, error: authFailure }));
        enabled.plugin.dispose();
        expect(enabled.$(".jhs-115-login-link")).toHaveLength(0);

        const disabled = loadOfflinePlugin(vi.fn(async () => { throw authFailure; }));
        disabled.plugin.settings = { snapshot: () => ({ enable115LoginRedirect: false }) };
        await disabled.plugin.submitResource({}, "magnet:?xt=disabled-login", disabled.button, { carNum: "ABC-1" });
        expect(disabled.$(".jhs-115-login-link")).toHaveLength(0);
        expect(disabled.context.show.error).not.toHaveBeenCalledWith(expect.stringContaining("https://115.com"));

        const otherFailure = loadOfflinePlugin(vi.fn(async () => { throw new Error("network down"); }));
        otherFailure.plugin.settings = { snapshot: () => ({ enable115LoginRedirect: true }) };
        otherFailure.plugin.offline.getIntegrationHomeUrl = () => "https://115.com";
        await otherFailure.plugin.submitResource({}, "magnet:?xt=network-error", otherFailure.button, { carNum: "ABC-1" });
        expect(otherFailure.$(".jhs-115-login-link")).toHaveLength(0);
    });
    it("removes 115 login guidance immediately when the setting is disabled", async () => {
        const { $, button, plugin } = loadOfflinePlugin(vi.fn());
        const settings = new plugin.window.EventTarget();
        let loginEnabled = true;
        settings.snapshot = () => ({ enable115LoginRedirect: loginEnabled, enable115Offline: true, enable123Offline: false, offlineProviderMode: "115" });
        plugin.settings = settings;
        plugin.offline.getIntegrationHomeUrl = () => "https://115.com";
        plugin.offline.submitWithIntegration = vi.fn(async () => { throw Object.assign(new Error("115 未登录"), { code: "AUTH_REQUIRED" }); });
        plugin.registry = new OfflineProviderRegistry();
        plugin.start();
        await plugin.submitResource({}, "magnet:?xt=live-toggle", button, { carNum: "ABC-1" });
        expect($(".jhs-115-login-link")).toHaveLength(1);
        loginEnabled = false;
        settings.dispatchEvent(new plugin.window.CustomEvent("settings.changed", { detail: { names: ["enable115LoginRedirect"] } }));
        expect($(".jhs-115-login-link")).toHaveLength(0);
        expect(plugin.scope.snapshot().listeners).toBe(1);
        plugin.dispose();
        expect(plugin.scope.snapshot().listeners).toBe(0);
    });
    it("does not attach delayed 115 login guidance to a removed button", async () => {
        let rejectSubmit;
        const { $, button, plugin } = loadOfflinePlugin(() => new Promise((_resolve, reject) => { rejectSubmit = reject; }));
        plugin.settings = { snapshot: () => ({ enable115LoginRedirect: true }) };
        plugin.offline.getIntegrationHomeUrl = () => "https://115.com";
        const pending = plugin.submitResource({}, "magnet:?xt=closed-before-error", button, { carNum: "ABC-1" });
        await vi.waitFor(() => expect(rejectSubmit).toBeTypeOf("function"));
        button.remove();
        rejectSubmit(Object.assign(new Error("115 未登录"), { code: "AUTH_REQUIRED" }));
        await pending;
        expect($(".jhs-115-login-link")).toHaveLength(0);
    });
    it("closes the owning detail surface after confirming the downloaded state", async () => {
        const { button, closePage, context, plugin, stateService } = loadOfflinePlugin(vi.fn(async () => {}));
        context.utils.q.mockImplementation((_event, _message, confirm) => confirm());
        await plugin.submitResource({ currentTarget: button[0] }, "magnet:?xt=downloaded", button, { carNum: "ABC-1" });
        await vi.waitFor(() => expect(closePage).toHaveBeenCalledOnce());
        expect(stateService.patch).toHaveBeenCalledWith("ABC-1", { downloaded: true }, expect.objectContaining({ type: "offline-mark-downloaded" }));
        expect(closePage).toHaveBeenCalledWith({ root: button[0], layerIndex: 9 });
        expect(stateService.patch.mock.invocationCallOrder[0]).toBeLessThan(closePage.mock.invocationCallOrder[0]);
    });

    it("keeps the detail open and reports a targeted error when marking downloaded fails", async () => {
        const { closePage, context, plugin, stateService } = loadOfflinePlugin(vi.fn(async () => {}));
        stateService.patch.mockRejectedValueOnce(new Error("write failed"));
        await expect(plugin.markDownloadedAndClose({ carNum: "ABC-1" }, { layerIndex: 9 })).resolves.toBe(false);
        expect(closePage).not.toHaveBeenCalled();
        expect(context.show.error).toHaveBeenCalledWith("离线已提交，但标记已下载失败");
    });

    it("keeps the detail open when the downloaded state disappears on readback", async () => {
        const { closePage, context, plugin, stateService } = loadOfflinePlugin(vi.fn(async () => {}));
        stateService.getState.mockResolvedValueOnce(null);
        await expect(plugin.markDownloadedAndClose({ carNum: "ABC-1" }, { layerIndex: 9 })).resolves.toBe(false);
        expect(stateService.patch).toHaveBeenCalledOnce();
        expect(closePage).not.toHaveBeenCalled();
        expect(context.show.error).toHaveBeenCalledWith("离线已提交，但标记已下载失败");
    });

    it("keeps the downloaded state and reports a close-only error when no owner closes", async () => {
        const { closePage, context, plugin, stateService } = loadOfflinePlugin(vi.fn(async () => {}));
        closePage.mockResolvedValueOnce(false);
        await expect(plugin.markDownloadedAndClose({ carNum: "ABC-1" }, { layerIndex: 9 })).resolves.toBe(false);
        expect(stateService.patch).toHaveBeenCalledOnce();
        expect(context.show.error).toHaveBeenCalledWith("已标记下载，但无法自动关闭");
    });

    it("does nothing when no car number can be identified", async () => {
        const { closePage, plugin, stateService } = loadOfflinePlugin(vi.fn(async () => {}));
        await expect(plugin.markDownloadedAndClose({}, { layerIndex: 9 })).resolves.toBe(false);
        expect(stateService.patch).not.toHaveBeenCalled();
        expect(closePage).not.toHaveBeenCalled();
    });

    it("does not submit a remote task when the action has no movie identity", async () => {
        const submit = vi.fn(), { button, context, plugin, stateService } = loadOfflinePlugin(submit);
        plugin.hostAdapter.readMovieRef = () => null;
        await plugin.submitResource({}, "magnet:?xt=urn:btih:missing-movie", button);
        expect(submit).not.toHaveBeenCalled();
        expect(stateService.appendOfflineHistory).not.toHaveBeenCalled();
        expect(context.show.error).toHaveBeenCalledWith("未识别影片，未提交离线任务");
    });

    it("uses the declared dialog service when the user must select a provider", async () => {
        const { $, layer, plugin } = loadOfflinePlugin(vi.fn());
        const candidates = [
            { provider: { id: "123", name: "123 云盘" }, availability: { authState: "ready" } },
            { provider: { id: "115", name: "115" }, availability: { authState: "unknown" } },
        ];
        const selected = plugin.chooseCandidate({}, candidates);
        await vi.waitFor(() => expect(layer.open).toHaveBeenCalledOnce());
        $(".jhs-toolbar button").eq(1).trigger("click");
        await expect(selected).resolves.toBe(candidates[1]);
        expect(layer.close).toHaveBeenCalledWith(7);
    });

    it.each([false, true])("restores focusable success feedback after cooldown (account changed: %s)", async accountChanged => {
        vi.useFakeTimers();
        try {
            let resolveSubmit;
            const submit = vi.fn(() => new Promise(resolve => { resolveSubmit = resolve; }));
            const { button, history, plugin } = loadOfflinePlugin(submit);
            let session = 1;
            plugin.submissionSession = () => session;
            plugin.getSubmissionAccount = async () => ({ binding: "first-account" });
            const pending = plugin.submitResource({}, "magnet:?xt=ok", button, { carNum: "ABC-1" });
            await vi.waitFor(() => expect(submit).toHaveBeenCalled());
            expect(button.text()).toBe("提交中");
            expect(button.prop("disabled")).toBe(false);
            expect(button.attr("aria-busy")).toBe("true");
            expect(button.attr("aria-disabled")).toBe("true");

            resolveSubmit();
            await pending;
            expect(button.text()).toBe("已提交");
            expect(button.prop("disabled")).toBe(false);
            expect(button.attr("aria-disabled")).toBe("true");
            expect(history).toHaveBeenCalledOnce();
            expect(history.mock.calls[0][0].status).toBe("submitted");

            if (accountChanged) session += 1;
            await vi.advanceTimersByTimeAsync(1800);
            expect(button.text()).toBe("离线");
            expect(button.prop("disabled")).toBe(false);
            expect(button.hasClass("loading")).toBe(false);
            expect(button.attr("aria-busy")).toBeUndefined();
            expect(button.attr("aria-disabled")).toBeUndefined();
        } finally { vi.useRealTimers(); }
    });

    it("releases the operation after recording a failed submission", async () => {
        let resolveHistory;
        const history = vi.fn(() => new Promise(resolve => { resolveHistory = resolve; }));
        const { button, plugin } = loadOfflinePlugin(vi.fn(async () => { throw new Error("failed"); }), history);
        const pending = plugin.submitResource({}, "magnet:?xt=failed", button, { carNum: "ABC-1" });
        await vi.waitFor(() => expect(history).toHaveBeenCalled());
        expect(button.text()).toBe("提交中");
        expect(button.prop("disabled")).toBe(false);
        expect(button.hasClass("loading")).toBe(true);
        expect(button.attr("aria-busy")).toBe("true");
        resolveHistory();
        await pending;
        expect(button.text()).toBe("离线");
        expect(button.hasClass("loading")).toBe(false);
        expect(history).toHaveBeenCalledOnce();
        expect(history.mock.calls[0][0].status).toBe("failed");
    });

    it("bypasses organize wiring on right-click contextmenu and degrades cleanly when organize is disabled", async () => {
        const submit = vi.fn(async () => ({ success: true, taskId: "t-right" }));
        const { button, context, plugin } = loadOfflinePlugin(submit);
        const organize = { enqueue: vi.fn(async () => {}) };
        plugin.organize = organize;
        plugin.settings = { snapshot: () => ({ enable115Offline: true, enable115OfflineOrganize: true, oneOneFiveOfflineFolderId: "5193736" }) };
        plugin.offline.ensureFolderPath = vi.fn();
        plugin.offline.listDirectory = vi.fn();
        button.attr("data-resource", "magnet:?xt=urn:btih:0123456789012345678901234567890123456789");
        plugin.bindSubmit();
        plugin.syncOfflineButtonTitles();

        expect(button.attr("title")).toBe("左键推送并整理 / 右键直接推送");
        const rightClick = new plugin.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        button[0].dispatchEvent(rightClick);
        expect(rightClick.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());

        expect(plugin.offline.ensureFolderPath).not.toHaveBeenCalled();
        expect(plugin.offline.listDirectory).not.toHaveBeenCalled();
        expect(organize.enqueue).not.toHaveBeenCalled();
        expect(context.show.ok).toHaveBeenCalledWith("已右键直推 115（跳过整理）");
    });

    it("gates offline.manual115 command, enforces live force:true account check, and reuses submitResource", async () => {
        const { default: manualManifest } = await import("../src/features/external-bridge/one115-manual-offline-manifest.js");
        const { PORT, SERVICE } = await import("../src/contracts/tokens.js");
        expect(manualManifest).toMatchObject({ id: "one115-manual-offline", startup: "on-command", providesCommands: ["offline.manual115"], contributes: [] });

        const notifications = { ok: vi.fn(), error: vi.fn(), info: vi.fn() };
        const scope = new LifecycleScope("test:manual115");
        const offlineApi = {
            checkAccount: vi.fn(async () => ({ authenticated: true, accountId: "live-acc-9" })),
            listDirectory: vi.fn(async () => ({ items: [], total: 0, hasMore: false, nextOffset: 0, path: "/" })),
            ensureFolderPath: vi.fn(async () => ({ exists: false, folderId: "", path: "" })),
        };
        const submitResource = vi.fn()
            .mockResolvedValueOnce({ ok: true, status: "submitted", code: "" })
            .mockResolvedValueOnce({ ok: false, skipped: true, status: "exists", code: "TASK_EXISTS" })
            .mockResolvedValueOnce({ ok: false, status: "failed", code: "AUTH_REQUIRED" });
        const settingsState = { enable115Offline: false, enable115ActorFolderMatch: false };
        const dialogEntries = new Map();
        let nextId = 1;
        const dialog = {
            open: vi.fn((opts) => {
                const id = nextId++;
                const layerEl = document.createElement("div");
                layerEl.className = "jhs-dialog";
                const rootEl = opts.content?.[0] ?? opts.content;
                if (rootEl) layerEl.append(rootEl);
                document.body.append(layerEl);
                dialogEntries.set(id, { opts, layerEl });
                opts.success?.(layerEl, id);
                return id;
            }),
            close: vi.fn((id) => {
                const entry = dialogEntries.get(id);
                if (!entry) return;
                dialogEntries.delete(id);
                entry.layerEl.remove();
                entry.opts.end?.();
            }),
        };
        const dom = new JSDOM("<!doctype html><html><body></body></html>");
        const prevDoc = globalThis.document;
        const prevWin = globalThis.window;
        globalThis.document = dom.window.document;
        globalThis.window = dom.window;
        try {
            const $ = jqueryFactory(dom.window);
            const activated = await manualManifest.activate({
                [PORT.style]: { register: vi.fn(() => () => {}) },
                [SERVICE.dialog]: dialog,
                [SERVICE.domUi]: { jquery: $, getDialogArea: () => [] },
                [SERVICE.notifications]: notifications,
                [SERVICE.settings]: { snapshot: () => ({ ...settingsState }) },
                [SERVICE.offline]: { api: offlineApi, folderPins: null, actorFolders: null },
            }, {
                scope,
                diagnostics: { recordError: vi.fn() },
                getCapability: (id) => (id === "external-bridge.offline" ? { submitResource } : null),
            });

            // Disabled gate
            expect(await activated.commands["offline.manual115"]({})).toBeNull();
            expect(notifications.info).toHaveBeenCalled();

            // Enabled flow: live account verification + submitResource reuse
            settingsState.enable115Offline = true;
            const runPromise = activated.commands["offline.manual115"]({
                initialText: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567\nmagnet:?xt=urn:btih:fedcba9876543210fedcba9876543210fedcba98\nmagnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            });
            await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledOnce());
            const pickBtn = dom.window.document.querySelector(".jhs-115-mo__pick-folder");
            pickBtn.click();
            await vi.waitFor(() => expect(offlineApi.checkAccount).toHaveBeenCalledWith("one115", expect.objectContaining({ force: true })));
            await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(2));
            // close picker after it opens
            const pickerCloseIds = [...dialogEntries.keys()].filter((id) => id > 1);
            pickerCloseIds.forEach((id) => dialog.close(id));
            await vi.waitFor(() => expect(dialogEntries.size).toBe(1));

            const submitBtn = dom.window.document.querySelector(".jhs-115-mo__submit");
            await vi.waitFor(() => expect(submitBtn.disabled).toBe(false));
            submitBtn.click();
            await vi.waitFor(() => expect(submitResource).toHaveBeenCalledTimes(3));
            expect(submitResource.mock.calls[0][5]).toMatchObject({
                preferredProviderId: "115",
                allowMissingCode: true,
                bypassActorMatch: true,
                returnResult: true,
            });
            dom.window.document.querySelector(".jhs-115-mo__cancel")?.click();
            const res = await runPromise;
            expect(res).toMatchObject({ succeeded: 1, skipped: 1, failed: 1 });
        } finally {
            scope.dispose();
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
            dom.window.close();
        }
    });

    it("integrates real offline.manual115 with real UnifiedOfflineController (button=null, detail bg isolation, TOKEN_EXPIRED/TOKEN_MISSING stop batch)", async () => {
        const { default: manualManifest } = await import("../src/features/external-bridge/one115-manual-offline-manifest.js");
        const { PORT, SERVICE } = await import("../src/contracts/tokens.js");
        const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://javdb.example/v/ssis-001" });
        const prevDoc = globalThis.document;
        const prevWin = globalThis.window;
        globalThis.document = dom.window.document;
        globalThis.window = dom.window;

        const createRealManualHarness = (overrides = {}) => {
            const $ = jqueryFactory(dom.window);
            const scope = new LifecycleScope(`test:real-manual115-${Math.random().toString(16).slice(2)}`);
            const settingsState = {
                enable115Offline: true,
                enable123Offline: false,
                offlineProviderMode: "115",
                enable115OfflineOrganize: true,
                enable115ActorFolderMatch: false,
                oneOneFiveOfflineDirTemplate: "云下载/${code}",
                oneOneFiveOfflineFolderId: "5193736",
                needClosePage: "no",
                ...overrides.settings,
            };
            const notifications = { ok: vi.fn(), error: vi.fn(), info: vi.fn() };
            const confirm = vi.fn();
            const history = [];
            const state = {
                appendOfflineHistory: vi.fn(async (entry) => { history.push(entry); }),
                patch: vi.fn(async () => {}),
                getState: vi.fn(async () => ({ stateFlags: { downloaded: true } })),
            };
            const organize = {
                enqueue: vi.fn(async (input) => ({ id: "org-real", ...input })),
            };
            const offlineApi = {
                getIntegrationHomeUrl: () => "https://115.com",
                getAccountIdentity: vi.fn(async () => ({ accountId: "acc-real-1" })),
                checkAccount: vi.fn(async () => ({ authenticated: true, accountId: "acc-real-1" })),
                ensureFolderPath: vi.fn(async (_id, dirPath) => ({
                    exists: true,
                    folderId: "888111",
                    path: `/${dirPath}`,
                })),
                listDirectory: vi.fn(async () => ({ items: [], total: 0, hasMore: false, nextOffset: 0, path: "/" })),
                submitWithIntegration: vi.fn(async () => ({ success: true, taskId: "t-real-1" })),
                ...overrides.offlineApi,
            };
            const dialogEntries = new Map();
            let nextId = 1;
            const dialog = {
                open: vi.fn((opts) => {
                    const id = nextId++;
                    const layerEl = dom.window.document.createElement("div");
                    layerEl.className = "jhs-dialog";
                    const rootEl = opts.content?.[0] ?? opts.content;
                    if (rootEl) layerEl.append(rootEl);
                    dom.window.document.body.append(layerEl);
                    dialogEntries.set(id, { opts, layerEl });
                    opts.success?.(layerEl, id);
                    return id;
                }),
                close: vi.fn((id) => {
                    const entry = dialogEntries.get(id);
                    if (!entry) return;
                    dialogEntries.delete(id);
                    entry.layerEl.remove();
                    entry.opts.end?.();
                }),
            };
            const ui = { jquery: $, confirm, closePage: vi.fn(async () => true), getDialogArea: () => [], getOwningLayerIndex: () => null };
            const controller = new UnifiedOfflineController({
                window: dom.window,
                document: dom.window.document,
                route: overrides.route ?? "detail",
                site: "javdb",
                hostAdapter: {
                    site: "javdb",
                    locateListItems: () => [],
                    readMovieInfo: vi.fn(() => ({ carNum: "SSIS-001", title: "Background Detail" })),
                    readMovieRef: vi.fn(() => ({ carNum: "SSIS-001" })),
                },
                offline: offlineApi,
                organize,
                dialog,
                state,
                settings: { snapshot: () => ({ ...settingsState }) },
                styles: { register: vi.fn(() => () => {}) },
                events: { on: vi.fn(() => () => {}), emit: vi.fn() },
                pan123Credential: { getStoredToken: vi.fn(async () => "") },
                ui,
                notifications,
                diagnostics: { recordError: vi.fn() },
                scope,
            });
            controller.registerProviders();
            return { scope, settingsState, notifications, confirm, history, state, organize, offlineApi, dialog, ui, controller };
        };

        try {
            // button=null with coded magnet and organize enabled succeeds and enqueues organize
            const h1 = createRealManualHarness();
            const act1 = await manualManifest.activate({
                [PORT.style]: { register: vi.fn(() => () => {}) },
                [SERVICE.dialog]: h1.dialog,
                [SERVICE.domUi]: h1.ui,
                [SERVICE.notifications]: h1.notifications,
                [SERVICE.settings]: { snapshot: () => ({ ...h1.settingsState }) },
                [SERVICE.offline]: { api: h1.offlineApi, folderPins: null, actorFolders: null },
            }, {
                scope: h1.scope,
                diagnostics: { recordError: vi.fn() },
                getCapability: (id) => (id === "external-bridge.offline" ? h1.controller : null),
            });
            const p1 = act1.commands["offline.manual115"]({
                movieContext: null,
                initialText: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=SSIS-001.mp4",
                trigger: null,
            });
            await vi.waitFor(() => expect(h1.dialog.open).toHaveBeenCalledOnce());
            dom.window.document.querySelector(".jhs-115-mo__submit").click();
            await vi.waitFor(() => expect(h1.organize.enqueue).toHaveBeenCalledOnce());
            expect(h1.organize.enqueue).toHaveBeenCalledWith(expect.objectContaining({ carNum: "SSIS-001" }));
            dom.window.document.querySelector(".jhs-115-mo__cancel")?.click();
            await expect(p1).resolves.toMatchObject({ succeeded: 1, failed: 0 });
            h1.scope.dispose();

            // on detail page with movieContext:null and bare magnet, must NOT steal SSIS-001
            const h2 = createRealManualHarness({ route: "detail" });
            const act2 = await manualManifest.activate({
                [PORT.style]: { register: vi.fn(() => () => {}) },
                [SERVICE.dialog]: h2.dialog,
                [SERVICE.domUi]: h2.ui,
                [SERVICE.notifications]: h2.notifications,
                [SERVICE.settings]: { snapshot: () => ({ ...h2.settingsState }) },
                [SERVICE.offline]: { api: h2.offlineApi, folderPins: null, actorFolders: null },
            }, {
                scope: h2.scope,
                diagnostics: { recordError: vi.fn() },
                getCapability: (id) => (id === "external-bridge.offline" ? h2.controller : null),
            });
            const p2 = act2.commands["offline.manual115"]({
                movieContext: null,
                initialText: "magnet:?xt=urn:btih:fedcba9876543210fedcba9876543210fedcba98",
                trigger: null,
            });
            await vi.waitFor(() => expect(h2.dialog.open).toHaveBeenCalledOnce());
            dom.window.document.querySelector(".jhs-115-mo__submit").click();
            await vi.waitFor(() => expect(h2.offlineApi.submitWithIntegration).toHaveBeenCalledOnce());
            expect(h2.history).toHaveLength(1);
            expect(h2.history[0].carNum).toBeNull();
            expect(h2.organize.enqueue).not.toHaveBeenCalled();
            expect(h2.confirm).not.toHaveBeenCalled();
            dom.window.document.querySelector(".jhs-115-mo__cancel")?.click();
            await expect(p2).resolves.toMatchObject({ succeeded: 1, failed: 0 });
            h2.scope.dispose();

            // TOKEN_EXPIRED and TOKEN_MISSING normalize to AUTH_REQUIRED and stop batch after 1 call
            for (const authCode of ["TOKEN_EXPIRED", "TOKEN_MISSING"]) {
                const h3 = createRealManualHarness({
                    offlineApi: {
                        submitWithIntegration: vi.fn(async () => {
                            throw Object.assign(new Error(`auth failed ${authCode}`), { code: authCode });
                        }),
                    },
                });
                const act3 = await manualManifest.activate({
                    [PORT.style]: { register: vi.fn(() => () => {}) },
                    [SERVICE.dialog]: h3.dialog,
                    [SERVICE.domUi]: h3.ui,
                    [SERVICE.notifications]: h3.notifications,
                    [SERVICE.settings]: { snapshot: () => ({ ...h3.settingsState }) },
                    [SERVICE.offline]: { api: h3.offlineApi, folderPins: null, actorFolders: null },
                }, {
                    scope: h3.scope,
                    diagnostics: { recordError: vi.fn() },
                    getCapability: (id) => (id === "external-bridge.offline" ? h3.controller : null),
                });
                const directResult = await h3.controller.submitResource(
                    { currentTarget: null },
                    "magnet:?xt=urn:btih:1111111111111111111111111111111111111111",
                    null,
                    { carNum: "" },
                    null,
                    { preferredProviderId: "115", allowMissingCode: true, bypassActorMatch: true, returnResult: true },
                );
                expect(directResult).toMatchObject({ ok: false, status: "failed", code: "AUTH_REQUIRED" });
                h3.offlineApi.submitWithIntegration.mockClear();

                const p3 = act3.commands["offline.manual115"]({
                    movieContext: null,
                    initialText: "magnet:?xt=urn:btih:2222222222222222222222222222222222222222\nmagnet:?xt=urn:btih:3333333333333333333333333333333333333333",
                    trigger: null,
                });
                await vi.waitFor(() => expect(h3.dialog.open).toHaveBeenCalledOnce());
                dom.window.document.querySelector(".jhs-115-mo__submit").click();
                await vi.waitFor(() => expect(h3.offlineApi.submitWithIntegration).toHaveBeenCalledOnce());
                await new Promise((r) => setTimeout(r, 30));
                expect(h3.offlineApi.submitWithIntegration).toHaveBeenCalledOnce();
                dom.window.document.querySelector(".jhs-115-mo__cancel")?.click();
                const batchRes = await p3;
                expect(batchRes).toMatchObject({ succeeded: 0, failed: 1, aborted: 1 });
                h3.scope.dispose();
            }
        } finally {
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
            dom.window.close();
        }
    });

    it("returns structured ABORTED/UNAVAILABLE results on early exits when returnResult is true", async () => {
        // 1) aborted during getCandidates
        const abortHarness = loadOfflinePlugin(vi.fn());
        let releaseCandidates;
        abortHarness.plugin.registry.getCandidates = vi.fn(() => new Promise((resolve) => { releaseCandidates = resolve; }));
        const abortPromise = abortHarness.plugin.submitResource(
            {},
            "magnet:?xt=urn:btih:4444444444444444444444444444444444444444",
            abortHarness.button,
            { carNum: "ABC-1" },
            null,
            { returnResult: true },
        );
        abortHarness.scope.dispose();
        releaseCandidates([{ provider: { id: "115", name: "115", isEnabled: async () => true, submit: vi.fn() }, availability: { authState: "ready" } }]);
        await expect(abortPromise).resolves.toMatchObject({ ok: false, status: "aborted", code: "ABORTED" });

        // 2) confirmRetry cancelled
        const retryHarness = loadOfflinePlugin(vi.fn());
        retryHarness.plugin.confirmRetry = vi.fn(async () => false);
        const retryCancel = await retryHarness.plugin.submitResource(
            {},
            "magnet:?xt=urn:btih:5555555555555555555555555555555555555555",
            retryHarness.button,
            { carNum: "ABC-1" },
            "prev-1",
            { preferredProviderId: "115", previousOutcome: "unknown", returnResult: true },
        );
        expect(retryCancel).toMatchObject({ ok: false, status: "aborted", code: "ABORTED" });

        // 3) candidate missing after retry refresh -> UNAVAILABLE
        const missingHarness = loadOfflinePlugin(vi.fn());
        const cand = { provider: { id: "115", name: "115", isEnabled: async () => true, submit: vi.fn() }, availability: { authState: "ready" } };
        missingHarness.plugin.registry.getCandidates = vi.fn()
            .mockResolvedValueOnce([cand])
            .mockResolvedValueOnce([]);
        missingHarness.plugin.confirmRetry = vi.fn(async () => true);
        const missingRes = await missingHarness.plugin.submitResource(
            {},
            "magnet:?xt=urn:btih:6666666666666666666666666666666666666666",
            missingHarness.button,
            { carNum: "ABC-1" },
            "prev-2",
            { preferredProviderId: "115", previousOutcome: "unknown", returnResult: true },
        );
        expect(missingRes).toMatchObject({ ok: false, status: "failed", code: "UNAVAILABLE" });
    });

    it("avoids Duplicate style errors across manual115 and actor route dialog with real BrowserStyleAdapter in both orders", async () => {
        const { default: manualManifest } = await import("../src/features/external-bridge/one115-manual-offline-manifest.js");
        const { BrowserStyleAdapter } = await import("../src/platform/browser/browser-style-adapter.js");
        const { PORT, SERVICE } = await import("../src/contracts/tokens.js");
        const { ONE115_FOLDER_PICKER_STYLE_ID } = await import("../src/ui/detail/one115-folder-picker.js");
        const { ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID } = await import("../src/ui/detail/one115-manual-offline-dialog.js");
        const { ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID } = await import("../src/ui/detail/one115-actor-route-dialog.js");

        const runOrder = async (order) => {
            const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.example/v/ssis-001" });
            const prevDoc = globalThis.document;
            const prevWin = globalThis.window;
            globalThis.document = dom.window.document;
            globalThis.window = dom.window;
            try {
                const $ = jqueryFactory(dom.window);
                const styles = new BrowserStyleAdapter(dom.window.document);
                const controllerScope = new LifecycleScope(`test:style-ctrl-${order}`);
                const manualScope = new LifecycleScope(`test:style-manual-${order}`);
                const settingsState = {
                    enable115Offline: true,
                    enable115ActorFolderMatch: true,
                    enable115ActorAutoSelect: false,
                    oneOneFiveActorOrder: "actor,manual,custom",
                };
                const dialogEntries = new Map();
                let nextId = 1;
                const dialog = {
                    open: vi.fn((opts) => {
                        const id = nextId++;
                        const layerEl = dom.window.document.createElement("div");
                        layerEl.className = "jhs-dialog";
                        const rootEl = opts.content?.[0] ?? opts.content;
                        if (rootEl) layerEl.append(rootEl);
                        dom.window.document.body.append(layerEl);
                        dialogEntries.set(id, { opts, layerEl });
                        opts.success?.(layerEl, id);
                        return id;
                    }),
                    close: vi.fn((id) => {
                        const entry = dialogEntries.get(id);
                        if (!entry) return;
                        dialogEntries.delete(id);
                        entry.layerEl.remove();
                        entry.opts.end?.();
                    }),
                };
                const ui = { jquery: $, confirm: vi.fn(), closePage: vi.fn(async () => true), getDialogArea: () => [], getOwningLayerIndex: () => null };
                const actorFolders = {
                    matchActors: vi.fn(async () => ({
                        status: "matched",
                        strong: false,
                        matchedActor: "三上悠亚",
                        candidates: [{ folderId: "101", name: "三上悠亚", path: "/演员库/三上悠亚", score: 70 }],
                    })),
                };
                const offlineApi = {
                    getIntegrationHomeUrl: () => "https://115.com",
                    getAccountIdentity: vi.fn(async () => ({ accountId: "acc-style" })),
                    checkAccount: vi.fn(async () => ({ authenticated: true, accountId: "acc-style" })),
                    listDirectory: vi.fn(async () => ({ items: [], total: 0, hasMore: false, nextOffset: 0, path: "/" })),
                    submitWithIntegration: vi.fn(async () => ({ success: true, taskId: "t-style" })),
                };
                const controller = new UnifiedOfflineController({
                    window: dom.window,
                    document: dom.window.document,
                    route: "detail",
                    site: "javdb",
                    hostAdapter: { site: "javdb", locateListItems: () => [], readMovieInfo: () => ({ carNum: "SSIS-001", actress: "三上悠亚" }) },
                    offline: offlineApi,
                    actorFolders,
                    dialog,
                    state: { appendOfflineHistory: vi.fn(async () => {}), patch: vi.fn(async () => {}), getState: vi.fn(async () => ({})) },
                    settings: { snapshot: () => ({ ...settingsState }) },
                    styles,
                    events: { on: vi.fn(() => () => {}), emit: vi.fn() },
                    pan123Credential: { getStoredToken: vi.fn(async () => "") },
                    ui,
                    notifications: { ok: vi.fn(), error: vi.fn(), info: vi.fn() },
                    diagnostics: { recordError: vi.fn() },
                    scope: controllerScope,
                });

                const openManual = async (scope) => {
                    const activated = await manualManifest.activate({
                        [PORT.style]: styles,
                        [SERVICE.dialog]: dialog,
                        [SERVICE.domUi]: ui,
                        [SERVICE.notifications]: { ok: vi.fn(), error: vi.fn(), info: vi.fn() },
                        [SERVICE.settings]: { snapshot: () => ({ ...settingsState }) },
                        [SERVICE.offline]: { api: offlineApi, folderPins: null, actorFolders },
                    }, {
                        scope,
                        diagnostics: { recordError: vi.fn() },
                        getCapability: (id) => (id === "external-bridge.offline" ? controller : null),
                    });
                    const promise = activated.commands["offline.manual115"]({ movieContext: null, initialText: "", trigger: null });
                    await vi.waitFor(() => expect(dom.window.document.querySelector(".jhs-115-mo__pick-folder")).toBeTruthy());
                    dom.window.document.querySelector(".jhs-115-mo__pick-folder").click();
                    await vi.waitFor(() => expect(dom.window.document.querySelector(".jhs-115-fp__cancel")).toBeTruthy());
                    dom.window.document.querySelector(".jhs-115-fp__cancel").click();
                    await vi.waitFor(() => expect(dom.window.document.querySelector(".jhs-115-fp__cancel")).toBeNull());
                    dom.window.document.querySelector(".jhs-115-mo__cancel").click();
                    await promise;
                };

                const openRoute = async () => {
                    const promise = controller.resolveActorRouteSelection({
                        info: { carNum: "SSIS-001", actress: "三上悠亚" },
                        metaSnapshot: { actors: ["三上悠亚"] },
                        accountId: "acc-style",
                        actorSettings: controller.readActorRouteSettings(),
                        organizeEnabled: false,
                        trigger: null,
                        active: () => true,
                    });
                    await vi.waitFor(() => expect(dom.window.document.querySelector(".jhs-115-ar__manual-btn")).toBeTruthy());
                    dom.window.document.querySelector(".jhs-115-ar__manual-btn").click();
                    await vi.waitFor(() => expect(dom.window.document.querySelector(".jhs-115-fp__cancel")).toBeTruthy());
                    dom.window.document.querySelector(".jhs-115-fp__cancel").click();
                    await vi.waitFor(() => expect(dom.window.document.querySelector(".jhs-115-fp__cancel")).toBeNull());
                    dom.window.document.querySelector(".jhs-115-ar__cancel").click();
                    await promise;
                };

                if (order === "manual-first") {
                    await openManual(manualScope);
                    await openRoute();
                    // Re-activate manual feature after dispose and re-open route to confirm idempotency
                    manualScope.dispose();
                    const manualScope2 = new LifecycleScope("test:style-manual-reopen");
                    await openManual(manualScope2);
                    await openRoute();
                    manualScope2.dispose();
                } else {
                    await openRoute();
                    await openManual(manualScope);
                    await openRoute();
                    manualScope.dispose();
                    // Route dialog still opens cleanly even after manual scope is disposed
                    await openRoute();
                }

                expect(dom.window.document.querySelectorAll(`#${ONE115_FOLDER_PICKER_STYLE_ID}`)).toHaveLength(1);
                expect(dom.window.document.querySelectorAll(`#${ONE115_MANUAL_OFFLINE_DIALOG_STYLE_ID}`)).toHaveLength(1);
                expect(dom.window.document.querySelectorAll(`#${ONE115_ACTOR_ROUTE_DIALOG_STYLE_ID}`)).toHaveLength(1);
                controllerScope.dispose();
            } finally {
                globalThis.document = prevDoc;
                globalThis.window = prevWin;
                dom.window.close();
            }
        };

        await runOrder("manual-first");
        await runOrder("route-first");
    });

    it("stops manual 115 batch after 1 request when dispatched AUTH_REQUIRED JhsError has no details", async () => {
        const { default: manualManifest } = await import("../src/features/external-bridge/one115-manual-offline-manifest.js");
        const { JhsError } = await import("../src/core/jhs-error.js");
        const { PORT, SERVICE } = await import("../src/contracts/tokens.js");
        const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { url: "https://javdb.example/v/ssis-001" });
        const prevDoc = globalThis.document;
        const prevWin = globalThis.window;
        globalThis.document = dom.window.document;
        globalThis.window = dom.window;
        try {
            const $ = jqueryFactory(dom.window);
            const scope = new LifecycleScope("test:manual-auth-dispatched");
            const settingsState = { enable115Offline: true, offlineProviderMode: "115", enable115OfflineOrganize: false, needClosePage: "no" };
            const history = [];
            const notifications = { ok: vi.fn(), error: vi.fn(), info: vi.fn() };
            const submitWithIntegration = vi.fn(async (_id, _url, opts) => {
                opts?.onMutationDispatch?.();
                throw new JhsError("AUTH_REQUIRED", "115 未登录或登录态已失效，请登录 115 后重试", { source: "one115" });
            });
            const offlineApi = {
                getIntegrationHomeUrl: () => "https://115.com",
                getAccountIdentity: vi.fn(async () => ({ accountId: "acc-auth" })),
                checkAccount: vi.fn(async () => ({ authenticated: true, accountId: "acc-auth" })),
                listDirectory: vi.fn(async () => ({ items: [], total: 0, hasMore: false, nextOffset: 0, path: "/" })),
                submitWithIntegration,
            };
            const dialogEntries = new Map();
            let nextId = 1;
            const dialog = {
                open: vi.fn((opts) => {
                    const id = nextId++;
                    const layerEl = dom.window.document.createElement("div");
                    layerEl.className = "jhs-dialog";
                    const rootEl = opts.content?.[0] ?? opts.content;
                    if (rootEl) layerEl.append(rootEl);
                    dom.window.document.body.append(layerEl);
                    dialogEntries.set(id, { opts, layerEl });
                    opts.success?.(layerEl, id);
                    return id;
                }),
                close: vi.fn((id) => {
                    const entry = dialogEntries.get(id);
                    if (!entry) return;
                    dialogEntries.delete(id);
                    entry.layerEl.remove();
                    entry.opts.end?.();
                }),
            };
            const ui = { jquery: $, confirm: vi.fn(), closePage: vi.fn(async () => true), getDialogArea: () => [], getOwningLayerIndex: () => null };
            const controller = new UnifiedOfflineController({
                window: dom.window,
                document: dom.window.document,
                route: "detail",
                site: "javdb",
                hostAdapter: { site: "javdb", locateListItems: () => [], readMovieInfo: () => ({ carNum: "SSIS-001" }) },
                offline: offlineApi,
                dialog,
                state: { appendOfflineHistory: vi.fn(async (entry) => { history.push(entry); }), patch: vi.fn(async () => {}), getState: vi.fn(async () => ({})) },
                settings: { snapshot: () => ({ ...settingsState }) },
                styles: { register: vi.fn(() => () => {}) },
                events: { on: vi.fn(() => () => {}), emit: vi.fn() },
                pan123Credential: { getStoredToken: vi.fn(async () => "") },
                ui,
                notifications,
                diagnostics: { recordError: vi.fn() },
                scope,
            });
            controller.registerProviders();
            const activated = await manualManifest.activate({
                [PORT.style]: { register: vi.fn(() => () => {}) },
                [SERVICE.dialog]: dialog,
                [SERVICE.domUi]: ui,
                [SERVICE.notifications]: notifications,
                [SERVICE.settings]: { snapshot: () => ({ ...settingsState }) },
                [SERVICE.offline]: { api: offlineApi, folderPins: null, actorFolders: null },
            }, {
                scope,
                diagnostics: { recordError: vi.fn() },
                getCapability: (id) => (id === "external-bridge.offline" ? controller : null),
            });

            const batchPromise = activated.commands["offline.manual115"]({
                movieContext: null,
                initialText: [
                    "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    "magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                    "magnet:?xt=urn:btih:cccccccccccccccccccccccccccccccccccccccc",
                ].join("\n"),
                trigger: null,
            });
            await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledOnce());
            dom.window.document.querySelector(".jhs-115-mo__submit").click();
            await vi.waitFor(() => expect(dom.window.document.querySelector(".jhs-115-mo__status")?.textContent || "").toContain("中止 2"));
            expect(submitWithIntegration).toHaveBeenCalledTimes(1);
            expect(history).toHaveLength(1);
            expect(history[0]).toMatchObject({ status: "failed", submissionOutcome: "failed", errorCode: "AUTH_REQUIRED" });
            expect(notifications.info).not.toHaveBeenCalledWith(expect.stringContaining("提交结果待确认"));
            const bannerText = dom.window.document.querySelector(".jhs-115-mo__status")?.textContent || "";
            expect(bannerText).toContain("成功 0");
            expect(bannerText).toContain("跳过 0");
            expect(bannerText).toContain("失败 1");
            expect(bannerText).toContain("中止 2");
            dom.window.document.querySelector(".jhs-115-mo__cancel")?.click();
            await expect(batchPromise).resolves.toMatchObject({ succeeded: 0, skipped: 0, failed: 1, aborted: 2 });
            scope.dispose();
        } finally {
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
            dom.window.close();
        }
    });

    it("notifies once for root-invalid, pathUnverified, and filteredOut without leaking paths, safely ignores missing notifications, and keeps disabled gate", async () => {
        const { default: manualManifest } = await import("../src/features/external-bridge/one115-manual-offline-manifest.js");
        const { OneOneFiveActorFolderService } = await import("../src/services/one-one-five-actor-folder-service.js");
        const { PORT, SERVICE } = await import("../src/contracts/tokens.js");

        const runCase = async ({
            enableMatch = true,
            actorFolders,
            withNotifications = true,
            notificationsValue,
            actors = ["三上悠亜"],
        }) => {
            const dom = new JSDOM("<!doctype html><html><body></body></html>");
            const prevDoc = globalThis.document;
            const prevWin = globalThis.window;
            globalThis.document = dom.window.document;
            globalThis.window = dom.window;
            const scope = new LifecycleScope(`test:manual115-notice-${Math.random().toString(16).slice(2)}`);
            const notifications = notificationsValue !== undefined
                ? notificationsValue
                : (withNotifications ? { ok: vi.fn(), error: vi.fn(), info: vi.fn() } : undefined);
            const recordError = vi.fn();
            const diagnostics = { recordError };
            const dialogEntries = new Map();
            let nextId = 1;
            const dialog = {
                open: vi.fn((opts) => {
                    const id = nextId++;
                    const layerEl = dom.window.document.createElement("div");
                    layerEl.className = "jhs-dialog";
                    const rootEl = opts.content?.[0] ?? opts.content;
                    if (rootEl) layerEl.append(rootEl);
                    dom.window.document.body.append(layerEl);
                    dialogEntries.set(id, { opts, layerEl });
                    opts.success?.(layerEl, id);
                    return id;
                }),
                close: vi.fn((id) => {
                    const entry = dialogEntries.get(id);
                    if (!entry) return;
                    dialogEntries.delete(id);
                    entry.layerEl.remove();
                    entry.opts.end?.();
                }),
            };
            try {
                const $ = jqueryFactory(dom.window);
                const deps = {
                    [PORT.style]: { register: vi.fn(() => () => {}) },
                    [SERVICE.dialog]: dialog,
                    [SERVICE.domUi]: { jquery: $, getDialogArea: () => [] },
                    [SERVICE.settings]: {
                        snapshot: () => ({ enable115Offline: true, enable115ActorFolderMatch: enableMatch }),
                    },
                    [SERVICE.offline]: { api: {}, folderPins: null, actorFolders },
                };
                if (notifications !== undefined) deps[SERVICE.notifications] = notifications;
                const activated = await manualManifest.activate(deps, {
                    scope,
                    diagnostics,
                    getCapability: () => null,
                });
                const runPromise = activated.commands["offline.manual115"]({
                    movieContext: { actors },
                    initialText: "",
                    trigger: null,
                });
                await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledOnce());
                const dialogText = dom.window.document.querySelector(".jhs-dialog")?.textContent || "";
                const adoptRecText = dom.window.document.querySelector(".jhs-115-mo__adopt-rec")?.textContent || "";
                dom.window.document.querySelector(".jhs-115-mo__cancel")?.click();
                await runPromise;
                return { notifications, diagnostics, recordError, dialogText, adoptRecText };
            } finally {
                scope.dispose();
                globalThis.document = prevDoc;
                globalThis.window = prevWin;
                dom.window.close();
            }
        };

        // root-invalid
        {
            const res = await runCase({
                actorFolders: {
                    matchActors: vi.fn(async () => ({ status: "root-invalid", strong: false, matchedActor: "", candidates: [] })),
                },
            });
            expect(res.notifications.info).toHaveBeenCalledTimes(1);
            const msg = res.notifications.info.mock.calls[0][0];
            expect(msg).toContain("默认下载目录");
            expect(msg).toContain("设置 → 云盘 → 演员文件夹匹配");
        }

        // empty + pathUnverified
        {
            const res = await runCase({
                actorFolders: {
                    matchActors: vi.fn(async () => ({ status: "empty", strong: false, matchedActor: "", candidates: [], pathUnverified: true })),
                },
            });
            expect(res.notifications.info).toHaveBeenCalledTimes(1);
            const msg = res.notifications.info.mock.calls[0][0];
            expect(msg).toContain("未能核验");
            expect(msg).toContain("手动选择");
        }

        // combined pathUnverified + filteredOut fires exactly once and never leaks names/paths
        {
            const secretTitle = "三上悠亜-SSIS-001-C-私密标题";
            const secretPath = "/云下载/私密路径";
            const res = await runCase({
                actorFolders: {
                    matchActors: vi.fn(async () => ({
                        status: "empty",
                        strong: false,
                        matchedActor: "",
                        candidates: [],
                        pathUnverified: true,
                        filteredOut: {
                            selfOrExcluded: 1,
                            codeFolder: 1,
                            downloadFolder: 0,
                            unverified: 1,
                            total: 3,
                            sampleName: secretTitle,
                            samplePath: secretPath,
                        },
                    })),
                },
            });
            expect(res.notifications.info).toHaveBeenCalledTimes(1);
            const msg = res.notifications.info.mock.calls[0][0];
            expect(msg).toContain("未能核验");
            expect(msg).toContain("已自动拦截 3 条");
            expect(msg).not.toContain(secretTitle);
            expect(msg).not.toContain(secretPath);
        }

        // missing notifications service does not throw or record swallowed errors
        {
            const resPromise = runCase({
                withNotifications: false,
                actorFolders: {
                    matchActors: vi.fn(async () => ({ status: "root-invalid", strong: false, matchedActor: "", candidates: [] })),
                },
            });
            await expect(resPromise).resolves.toBeDefined();
            const res = await resPromise;
            expect(res.recordError).not.toHaveBeenCalled();
        }

        // missing notifications or missing .info still preserves matched actorRecommendation without recording errors
        for (const [label, opts] of [
            ["missing notifications on matched", { withNotifications: false }],
            ["notifications without info on matched", { notificationsValue: {} }],
        ]) {
            const resPromise = runCase({
                ...opts,
                actorFolders: {
                    matchActors: vi.fn(async () => ({
                        status: "matched",
                        strong: true,
                        matchedActor: "三上悠亜",
                        filteredOut: { total: 1 },
                        candidates: [{ folderId: "501", name: "三上悠亜", path: "/演员/三上悠亜" }],
                    })),
                },
            });
            await expect(resPromise, label).resolves.toBeDefined();
            const res = await resPromise;
            expect(res.recordError, label).not.toHaveBeenCalled();
            expect(res.adoptRecText, label).toContain("采纳推荐：三上悠亜");
        }

        // enable115ActorFolderMatch = false keeps offline actor matching disabled
        {
            const matchActors = vi.fn();
            const res = await runCase({
                enableMatch: false,
                actorFolders: { matchActors },
            });
            expect(matchActors).not.toHaveBeenCalled();
            expect(res.notifications.info).not.toHaveBeenCalled();
        }

        // real actor folder service filters out ${actor}-${code}${suffix}-${title} work folder
        {
            const workFolderName = "三上悠亜-SSIS-001-C-示例标题";
            const service = new OneOneFiveActorFolderService({
                offline: {
                    getAccountIdentity: vi.fn(async () => ({ accountId: "acc-1" })),
                    searchFolders: vi.fn(async () => ({
                        items: [{ folderId: "901", parentFolderId: "0", name: workFolderName }],
                        hasMore: false,
                    })),
                    ensureFolderPath: vi.fn(async () => ({ exists: false, folderId: "", path: "" })),
                    listDirectory: vi.fn(async (_id, cid) => ({
                        path: `/演员/${workFolderName}`,
                        breadcrumbs: [{ folderId: String(cid), name: workFolderName }],
                    })),
                },
            });
            const res = await runCase({ actorFolders: service });
            expect(res.dialogText).not.toContain(workFolderName);
            expect(res.notifications.info).toHaveBeenCalledTimes(1);
            const msg = res.notifications.info.mock.calls[0][0];
            expect(msg).toContain("已自动拦截 1 条");
            expect(msg).not.toContain(workFolderName);
        }

        // root-invalid + pathUnverified + filteredOut: dominant root-invalid notice, no stacked pathUnverified text
        {
            const res = await runCase({
                actorFolders: {
                    matchActors: vi.fn(async () => ({
                        status: "root-invalid",
                        strong: false,
                        matchedActor: "",
                        candidates: [],
                        pathUnverified: true,
                        filteredOut: { total: 2 },
                    })),
                },
            });
            expect(res.notifications.info).toHaveBeenCalledTimes(1);
            const msg = res.notifications.info.mock.calls[0][0];
            expect(msg).toContain("默认下载目录");
            expect(msg).toContain("已自动拦截 2 条");
            expect(msg).not.toContain("未能核验");
        }

        // filteredOut.total negative boundaries: must ignore non-positive / non-integer / non-number values
        const invalidTotals = [0, -1, Number.NaN, 0.5, 1.9, "3", "2.9", true, [3]];
        for (const total of invalidTotals) {
            const res = await runCase({
                actorFolders: {
                    matchActors: vi.fn(async () => ({
                        status: "empty",
                        strong: false,
                        matchedActor: "",
                        candidates: [],
                        filteredOut: { total },
                    })),
                },
            });
            expect(res.notifications.info, `total=${String(total)}`).not.toHaveBeenCalled();
        }
    });
});
