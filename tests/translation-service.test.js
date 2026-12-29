import { describe, expect, it, vi } from "vitest";
import { TranslationService } from "../src/services/translation-service.js";
import { LifecycleScope } from "../src/core/lifecycle-scope.js";
import { createGoogleTranslateAdapter } from "../src/integrations/google-translate/manifest.js";

describe("translation service", () => {
    it("resolves the declared translation capability", async () => {
        const translate = vi.fn(async () => "译文");
        const integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        const service = new TranslationService(integrations);
        await expect(service.translate("原題")).resolves.toBe("译文");
        expect(translate).toHaveBeenCalledWith("原題", { sourceLanguage: "ja", targetLanguage: "zh-CN", scope:expect.any(LifecycleScope), beforeSend:expect.any(Function) });
    });

    it("reuses persistent results across service instances and isolates language pairs", async () => {
        const records = new Map(), storage = {
            get: vi.fn(async key => records.get(key)),
            set: vi.fn(async (key, value) => records.set(key, value)),
            remove: vi.fn(async key => records.delete(key)),
            keys: vi.fn(async () => [...records.keys()]),
        };
        const translate = vi.fn(async (_text, options) => `${options.targetLanguage}译文`);
        const integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        const first = new TranslationService(integrations, storage);
        await expect(first.translate("原題")).resolves.toBe("zh-CN译文");
        await first.persistNow();
        await expect(new TranslationService(integrations, storage).translate("原題")).resolves.toBe("zh-CN译文");
        await expect(new TranslationService(integrations, storage).translate("原題", { targetLanguage: "en" })).resolves.toBe("en译文");
        expect(translate).toHaveBeenCalledTimes(2);
    });

    it("refreshes expired persistent results", async () => {
        const storage = { get: vi.fn(async key => key === "translation_cache_v2" ? { entries: { "translation:v1:ja:zh-CN:原題": { value: "旧译文", expiresAt: Date.now() - 1 } } } : null), set: vi.fn(), remove: vi.fn(), keys: vi.fn(async () => []) };
        const translate = vi.fn(async () => "新译文"), integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        await expect(new TranslationService(integrations, storage).translate("原題")).resolves.toBe("新译文");
        expect(translate).toHaveBeenCalledOnce();
    });

    it("returns the translation without waiting for persistent cache writes", async () => {
        vi.useFakeTimers();
        let releaseWrite;
        const storage = {
            get: vi.fn(async () => null), remove: vi.fn(),
            keys: vi.fn(async () => []),
            set: vi.fn(() => new Promise(resolve => { releaseWrite = resolve; })),
        };
        const translate = vi.fn(async () => "即时译文"), integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        const service = new TranslationService(integrations, storage);
        try {
            await expect(service.translate("原題")).resolves.toBe("即时译文");
            await expect(service.translate("原題")).resolves.toBe("即时译文");
            expect(storage.get).toHaveBeenCalledOnce();
            expect(translate).toHaveBeenCalledOnce();
            expect(storage.set).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(300);
            expect(storage.set).toHaveBeenCalledOnce();
            releaseWrite();
        } finally { vi.useRealTimers(); }
    });

    it("reuses the legacy car-number cache without a network or IndexedDB read", async () => {
        const storage = {
            getLocal: vi.fn(() => JSON.stringify({ "ABC-123": "旧缓存译文" })),
            get: vi.fn(), set: vi.fn(), remove: vi.fn(),
        };
        const translate = vi.fn(), integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        await expect(new TranslationService(integrations, storage).translate("原題", { cacheAlias: "ABC-123" })).resolves.toBe("旧缓存译文");
        expect(storage.get).not.toHaveBeenCalled();
        expect(translate).not.toHaveBeenCalled();
    });

    it("hydrates once for concurrent list translations and deduplicates identical requests", async () => {
        const storage = { get: vi.fn(async () => null), set: vi.fn(), remove: vi.fn(), keys: vi.fn(async () => []) };
        let release;
        const translate = vi.fn(() => new Promise(resolve => { release = resolve; }));
        const integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        const service = new TranslationService(integrations, storage);
        const requests = Array.from({ length: 20 }, () => service.translate("同一标题"));
        await vi.waitFor(() => expect(translate).toHaveBeenCalledOnce());
        release("合并译文");
        await expect(Promise.all(requests)).resolves.toEqual(Array(20).fill("合并译文"));
        expect(storage.get).toHaveBeenCalledOnce();
    });

    it("migrates v1 entries and clears every translation cache namespace", async () => {
        const records = new Map([
            ["translation:v1:ja:zh-CN:旧标题", { value: "旧译文", expiresAt: Date.now() + 60_000 }],
            ["translation_cache_v2", { version: 2, entries: { "translation:v1:ja:zh-CN:新标题": { value: "新译文", expiresAt: Date.now() + 60_000, lastUsed: Date.now() } } }],
        ]), removeLocal = vi.fn(), storage = {
            get: vi.fn(async key => records.get(key)), set: vi.fn(async (key, value) => records.set(key, value)), remove: vi.fn(async key => records.delete(key)),
            keys: vi.fn(async () => [...records.keys()]), getLocal: vi.fn(() => JSON.stringify({ ABC: "旧本地缓存" })), removeLocal,
        };
        const integrations = { list: vi.fn(() => []), getAdapter: vi.fn() }, service = new TranslationService(integrations, storage);
        await expect(service.translate("旧标题")).resolves.toBe("旧译文");
        expect(records.has("translation:v1:ja:zh-CN:旧标题")).toBe(false);
        await service.clearCache();
        expect(records.has("translation_cache_v2")).toBe(false);
        expect(service.memoryCache.size).toBe(0);
        expect(removeLocal).toHaveBeenCalledWith("jhs_translate");
    });

    it("prunes expired entries before least-recently-used overflow", () => {
        const service = new TranslationService({ list: vi.fn(), getAdapter: vi.fn() });
        const now = Date.now();
        service.memoryCache.set("expired", { value: "x", expiresAt: now - 1, lastUsed: 0 });
        for (let index = 0; index < 1_001; index += 1) service.memoryCache.set(`key-${index}`, { value: String(index), expiresAt: now + 60_000, lastUsed: index });
        expect(service.prune()).toBe(true);
        expect(service.memoryCache.size).toBe(1_000);
        expect(service.memoryCache.has("expired")).toBe(false);
        expect(service.memoryCache.has("key-0")).toBe(false);
    });
});

describe("translation service peekCached", () => {
    it("reads memory, persistent v2/v1, and legacy alias caches without calling providers or writing persistence", async () => {
        const records = new Map([
            ["translation:v1:ja:zh-CN:旧版键", { value: "旧版缓存译文", expiresAt: Date.now() + 60_000 }],
            ["translation_cache_v2", { version: 2, entries: { "translation:v1:ja:zh-CN:新版键": { value: "新版缓存译文", expiresAt: Date.now() + 60_000, lastUsed: Date.now() } } }],
        ]);
        const storage = {
            get: vi.fn(async key => records.get(key)),
            set: vi.fn(async (key, value) => records.set(key, value)),
            remove: vi.fn(async key => records.delete(key)),
            keys: vi.fn(async () => [...records.keys()]),
            getLocal: vi.fn(() => JSON.stringify({ "ABC-123": "本地旧缓存译文" })),
        };
        const translate = vi.fn(async () => "不应触发网络请求");
        const integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        const service = new TranslationService(integrations, storage);

        await expect(service.peekCached("任意原文", { cacheAlias: "ABC-123" })).resolves.toBe("本地旧缓存译文");
        expect(storage.set).not.toHaveBeenCalled();

        await expect(service.peekCached("旧版键")).resolves.toBe("旧版缓存译文");
        await expect(service.peekCached("新版键")).resolves.toBe("新版缓存译文");

        await expect(service.translate("内存键")).resolves.toBe("不应触发网络请求");
        expect(translate).toHaveBeenCalledTimes(1);
        await expect(service.peekCached("内存键")).resolves.toBe("不应触发网络请求");
        expect(translate).toHaveBeenCalledTimes(1);
    });

    it("returns null on cache miss, empty text, or expired entries without invoking providers or caching misses", async () => {
        const storage = {
            get: vi.fn(async key => key === "translation_cache_v2"
                ? { version: 2, entries: { "translation:v1:ja:zh-CN:已过期": { value: "过期译文", expiresAt: Date.now() - 10 } } }
                : null),
            set: vi.fn(),
            remove: vi.fn(),
            keys: vi.fn(async () => []),
        };
        const translate = vi.fn(async () => "网络译文");
        const integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        const service = new TranslationService(integrations, storage);

        await expect(service.peekCached("")).resolves.toBeNull();
        await expect(service.peekCached("   ")).resolves.toBeNull();
        await expect(service.peekCached("未命中原文")).resolves.toBeNull();
        await expect(service.peekCached("已过期")).resolves.toBeNull();

        expect(translate).not.toHaveBeenCalled();
        expect(integrations.getAdapter).not.toHaveBeenCalled();
        expect(service.memoryCache.size).toBe(0);
    });

    it("returns null safely without throwing or calling providers when scope is disposed", async () => {
        const storage = {
            get: vi.fn(async () => ({ version: 2, entries: { "translation:v1:ja:zh-CN:原題": { value: "译文", expiresAt: Date.now() + 60_000 } } })),
            set: vi.fn(),
            remove: vi.fn(),
            keys: vi.fn(async () => []),
        };
        const translate = vi.fn();
        const integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate })) };
        const service = new TranslationService(integrations, storage);

        const disposedScope = new LifecycleScope("disposed-scope");
        disposedScope.dispose();
        await expect(service.peekCached("原題", { scope: disposedScope })).resolves.toBeNull();

        const abortingScope = new LifecycleScope("aborting-scope");
        let releaseGet;
        storage.get.mockImplementationOnce(() => new Promise(resolve => { releaseGet = resolve; }));
        const pending = service.peekCached("原題", { scope: abortingScope });
        await vi.waitFor(() => expect(releaseGet).toBeTypeOf("function"));
        abortingScope.dispose();
        releaseGet({ version: 2, entries: { "translation:v1:ja:zh-CN:原題": { value: "译文", expiresAt: Date.now() + 60_000 } } });
        await expect(pending).resolves.toBeNull();
        expect(translate).not.toHaveBeenCalled();
    });

    it("supports v3 configured cache keys, rejects stale profile/legacy matches, and never sends when disabled/disposed/errored", async () => {
        const records = new Map();
        const storage = {
            get: vi.fn(async key => records.get(key)),
            set: vi.fn(async (key, value) => records.set(key, structuredClone(value))),
            remove: vi.fn(async key => records.delete(key)),
            keys: vi.fn(async () => [...records.keys()]),
            getLocal: vi.fn(() => JSON.stringify({ "ABC-123": "Google 旧本地缓存" })),
        };
        let activeConfig = {
            schema: 1,
            profiles: [{
                id: "custom-1",
                name: "Custom 1",
                type: "custom-chat",
                endpoint: "https://custom.example/v1/chat",
                model: "model-a",
                apiKey: "secret-a",
                enabled: true,
            }],
            primary: "custom-1",
            fallbacks: [],
        };
        const credential = new EventTarget();
        credential.readEntry = vi.fn(async () => ({ value: JSON.stringify(activeConfig), revision: "rev-1" }));
        const translateDetailed = vi.fn(async () => ({ text: "自定义 v3 译文", usage: {} }));
        const translate = vi.fn();
        const integrations = {
            list: vi.fn(() => [{ id: "google-translate" }]),
            getAdapter: vi.fn(id => id === "google-translate" ? { translate } : { translateDetailed }),
        };
        const service = new TranslationService(integrations, storage, { credential });

        await expect(service.translate("原題", { cacheAlias: "ABC-123" })).resolves.toBe("自定义 v3 译文");
        await service.persistNow();
        expect(translateDetailed).toHaveBeenCalledTimes(1);
        expect(translate).not.toHaveBeenCalled();

        const peerService = new TranslationService(integrations, storage, { credential });
        const lastUsedBefore = [...peerService.memoryCache.values()][0]?.lastUsed;
        await expect(peerService.peekCached("原題", { cacheAlias: "ABC-123" })).resolves.toBe("自定义 v3 译文");
        await expect(peerService.peekCached("未命中但有别名", { cacheAlias: "ABC-123" })).resolves.toBeNull();
        expect(translateDetailed).toHaveBeenCalledTimes(1);
        expect(translate).not.toHaveBeenCalled();
        expect(peerService.queue).toHaveLength(0);
        expect(peerService.inflight.size).toBe(0);

        const memEntry = [...service.memoryCache.values()][0];
        const prevLastUsed = memEntry.lastUsed;
        await expect(service.peekCached("原題")).resolves.toBe("自定义 v3 译文");
        expect(memEntry.lastUsed).toBe(prevLastUsed);
        expect(lastUsedBefore).toBeUndefined();

        activeConfig = {
            ...activeConfig,
            profiles: [{ ...activeConfig.profiles[0], model: "model-b" }],
        };
        await peerService.reloadConfiguration();
        await expect(peerService.peekCached("原題", { cacheAlias: "ABC-123" })).resolves.toBeNull();
        expect(translateDetailed).toHaveBeenCalledTimes(1);

        service.setEnabled(false);
        await expect(service.peekCached("原題")).resolves.toBeNull();
        service.setEnabled(true);

        credential.readEntry.mockResolvedValueOnce({ value: JSON.stringify({ schema: 99, profiles: [] }), revision: "bad" });
        await expect(peerService.reloadConfiguration()).rejects.toMatchObject({ code: "UNSUPPORTED" });
        await expect(peerService.peekCached("原題")).resolves.toBeNull();

        service.dispose();
        await expect(service.peekCached("原題")).resolves.toBeNull();
        expect(translateDetailed).toHaveBeenCalledTimes(1);
        expect(translate).not.toHaveBeenCalled();
    });
});

describe("translation service googleOnly transport isolation", () => {
    it("uses gm-xhr without nativeTimeout when googleOnly is enabled", async () => {
        const request = vi.fn(async () => ({ data: { translation: "译文" } }));
        const adapter = createGoogleTranslateAdapter({ request });
        const translateSpy = vi.fn((...args) => adapter.translate(...args));
        const integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate: translateSpy })) };
        const storage = { listenValue: vi.fn(() => "handle"), unlistenValue: vi.fn(), get: vi.fn(async () => null), keys: vi.fn(async () => []), set: vi.fn(async () => {}) };
        const credential = {
            readVersioned: vi.fn(async () => ({ value: '{"schema":1,"profiles":[{"apiKey":"secret"}]}', revision: "r1" })),
            readEntry: vi.fn(async () => ({ value: '{"schema":1,"profiles":[{"apiKey":"secret"}]}', revision: "r1" })),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        };
        const service = new TranslationService(integrations, storage, { credential, googleOnly: true });

        await expect(service.translate("原題")).resolves.toBe("译文");
        expect(translateSpy).toHaveBeenCalledWith("原題", expect.objectContaining({
            sourceLanguage: "ja",
            targetLanguage: "zh-CN",
            transport: "gm-xhr",
        }));
        const httpPayload = request.mock.calls[0][0];
        expect(httpPayload.transport).toBe("gm-xhr");
        expect(Object.hasOwn(httpPayload, "nativeTimeout")).toBe(false);
        expect(storage.listenValue).not.toHaveBeenCalled();
        expect(credential.readVersioned).not.toHaveBeenCalled();
        expect(credential.readEntry).not.toHaveBeenCalled();
        expect(credential.addEventListener).not.toHaveBeenCalled();
        service.dispose();
    });

    it("keeps native-fetch with nativeTimeout 1500 for default non-googleOnly path", async () => {
        const request = vi.fn(async () => ({ data: { translation: "译文" } }));
        const adapter = createGoogleTranslateAdapter({ request });
        const translateSpy = vi.fn((...args) => adapter.translate(...args));
        const integrations = { list: vi.fn(() => [{ id: "google-translate" }]), getAdapter: vi.fn(() => ({ translate: translateSpy })) };
        const service = new TranslationService(integrations);

        await expect(service.translate("原題")).resolves.toBe("译文");
        expect(Object.hasOwn(translateSpy.mock.calls[0][1], "transport")).toBe(false);
        const httpPayload = request.mock.calls[0][0];
        expect(httpPayload.transport).toBe("native-fetch");
        expect(httpPayload.nativeTimeout).toBe(1_500);
        service.dispose();
    });
});
