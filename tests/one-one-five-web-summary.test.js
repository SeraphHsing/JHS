import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import jqueryFactory from "jquery";
import { bindClick } from "../src/features/settings/settings-form-actions.js";
import {
    MAX_ONE115_SUMMARY_AVATARS,
    MAX_ONE115_SUMMARY_MOVIES,
    ONE115_PUBLIC_META_CACHE_KEY,
    ONE115_WEB_SUMMARY_KEY,
    ONE115_WEB_SUMMARY_VERSION,
    One115WebSummaryService,
} from "../src/services/one-one-five-web-summary-service.js";
import {
    ONE115_SMART_ACTOR_PREFS_KEY,
    ONE115_WEB_SETTINGS_KEY,
} from "../src/services/one-one-five-web-settings-bridge.js";

function createMemoryGmStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
        store,
        getValue: vi.fn((key, fallback) => (store.has(key) ? structuredClone(store.get(key)) : fallback)),
        setValue: vi.fn((key, value) => {
            store.set(key, structuredClone(value));
        }),
        removeValue: vi.fn((key) => {
            store.delete(key);
        }),
        removeLocal: vi.fn(),
    };
}

describe("One115WebSummaryService", () => {
    it("exports exact ADR-015 GM key names and capacity limits", () => {
        expect(ONE115_WEB_SUMMARY_KEY).toBe("jhs_one15_web_summary_v1");
        expect(ONE115_PUBLIC_META_CACHE_KEY).toBe("jhs_one15_public_meta_cache_v1");
        expect(ONE115_WEB_SUMMARY_VERSION).toBe(1);
        expect(MAX_ONE115_SUMMARY_AVATARS).toBe(2000);
        expect(MAX_ONE115_SUMMARY_MOVIES).toBe(3000);
    });

    it("stores only whitelisted sanitized avatar and movie fields", () => {
        const storage = createMemoryGmStorage();
        const service = new One115WebSummaryService({ storage, now: () => 1000 });

        const actorRes = service.upsertActors({
            "  三上悠亚  ": {
                url: "https://cdn.example.com/a.jpg",
                updatedAt: 900,
                fileId: "123",
                pickCode: "secret-pc",
                folderId: "999",
                cookie: "UID=abc",
            },
        });
        const movieRes = service.upsertMovies([
            {
                code: " ssis-001 ",
                title: "Sample",
                titleZh: "示例",
                coverUrl: "https://cdn.example.com/c.jpg",
                actors: ["三上悠亚", "", "三上悠亚"],
                date: "2024-01-01",
                director: "Dir",
                duration: 120,
                tags: ["TagA", "TagA", ""],
                fileId: "456",
                videoId: "789",
                pickCode: "secret",
                folderId: "321",
                path: "/网盘/秘密",
                streamUrl: "https://vod.example.com/play",
                cookie: "token=xyz",
                updatedAt: 950,
            },
        ]);

        expect(actorRes.ok).toBe(true);
        expect(movieRes.ok).toBe(true);
        const stored = storage.store.get(ONE115_WEB_SUMMARY_KEY);
        expect(stored.version).toBe(1);
        expect(stored.avatars["三上悠亚"]).toEqual({ url: "https://cdn.example.com/a.jpg", updatedAt: 900 });
        expect(stored.movies["SSIS-001"]).toEqual({
            code: "SSIS-001",
            title: "Sample",
            titleZh: "示例",
            coverUrl: "https://cdn.example.com/c.jpg",
            actors: ["三上悠亚"],
            date: "2024-01-01",
            director: "Dir",
            duration: 120,
            tags: ["TagA"],
            updatedAt: 950,
        });
        expect(service.getAvatar("三上悠亚")?.url).toBe("https://cdn.example.com/a.jpg");
        expect(service.getMovie("ssis-001")?.code).toBe("SSIS-001");
        const serialized = JSON.stringify(stored);
        for (const forbidden of ["fileId", "videoId", "pickCode", "folderId", "cookie", "streamUrl", "/网盘/秘密"]) {
            expect(serialized).not.toContain(forbidden);
        }
    });

    it("evicts oldest avatars past 2000 and oldest movies past 3000 by updatedAt", () => {
        const storage = createMemoryGmStorage();
        const service = new One115WebSummaryService({ storage, now: () => 5000 });

        const avatars = {};
        for (let i = 1; i <= 2005; i += 1) {
            avatars[`actor-${i}`] = { url: `https://cdn.example.com/${i}.jpg`, updatedAt: i };
        }
        const movies = {};
        for (let i = 1; i <= 3005; i += 1) {
            const code = `ABC-${String(i).padStart(4, "0")}`;
            movies[code] = { code, title: `Movie ${i}`, updatedAt: i };
        }

        const res = service.rebuild({ avatars, movies });
        expect(res.ok).toBe(true);
        const summary = service.read();
        expect(Object.keys(summary.avatars)).toHaveLength(2000);
        expect(Object.keys(summary.movies)).toHaveLength(3000);
        expect(service.getAvatar("actor-1")).toBeNull();
        expect(service.getAvatar("actor-5")).toBeNull();
        expect(service.getAvatar("actor-6")).not.toBeNull();
        expect(service.getMovie("ABC-0001")).toBeNull();
        expect(service.getMovie("ABC-0005")).toBeNull();
        expect(service.getMovie("ABC-0006")).not.toBeNull();
    });

    it.each([
        ["higher version", { version: 2, avatars: { A: { url: "https://a", updatedAt: 1 } }, movies: {} }],
        ["missing version", { avatars: { A: { url: "https://a", updatedAt: 1 } }, movies: {} }],
        ["non-integer version", { version: 1.5, avatars: {}, movies: {} }],
        ["array root", []],
        ["primitive root", "corrupt"],
        ["invalid json string", "{not-json"],
    ])("fails closed for reads and writes on %s", (_label, payload) => {
        const storage = createMemoryGmStorage({ [ONE115_WEB_SUMMARY_KEY]: payload });
        const service = new One115WebSummaryService({ storage, now: () => 2000 });

        const view = service.read();
        expect(service.readonlyLocked).toBe(true);
        expect(view.readonlyLocked).toBe(true);
        expect(view.avatars).toEqual({});
        expect(view.movies).toEqual({});
        expect(service.getAvatar("A")).toBeNull();

        expect(service.upsertActors({ B: { url: "https://b.jpg", updatedAt: 10 } })).toEqual({ ok: false, reason: "readonly-locked" });
        expect(service.upsertMovies({ "X-1": { code: "X-1", title: "T", updatedAt: 10 } })).toEqual({ ok: false, reason: "readonly-locked" });
        expect(service.rebuild({ avatars: {}, movies: {} })).toEqual({ ok: false, reason: "readonly-locked" });
        expect(storage.setValue).not.toHaveBeenCalled();
        expect(storage.store.get(ONE115_WEB_SUMMARY_KEY)).toEqual(payload);
    });

    it("reads and updates cross-realm summary objects without locking", () => {
        const serialized = new Map();
        const storage = {
            getValue: vi.fn((key, fallback) => {
                if (!serialized.has(key)) return fallback;
                return vm.runInNewContext(`(${serialized.get(key)})`);
            }),
            setValue: vi.fn((key, value) => {
                serialized.set(key, JSON.stringify(value));
            }),
            removeValue: vi.fn((key) => { serialized.delete(key); }),
        };
        const service = new One115WebSummaryService({ storage, now: () => 2000 });
        const foreignAvatars = vm.runInNewContext('({ Alice: { url: "https://img.example/a.jpg", updatedAt: 10 } })');
        const foreignMovies = vm.runInNewContext('({ "ABC-1": { code: "ABC-1", title: "Demo", updatedAt: 20 } })');

        expect(service.upsertActors(foreignAvatars)).toEqual({ ok: true, count: 1, avatars: 1, movies: 0 });
        expect(service.readonlyLocked).toBe(false);
        expect(service.upsertMovies(foreignMovies)).toEqual({ ok: true, count: 1, avatars: 1, movies: 1 });
        expect(service.readonlyLocked).toBe(false);
        expect(service.getAvatar("Alice")?.url).toBe("https://img.example/a.jpg");
        expect(service.getMovie("ABC-1")?.title).toBe("Demo");
        expect(service.read().readonlyLocked).toBeFalsy();
    });

    it("clears summary key via storage.removeValue and unlocks writes", () => {
        const storage = createMemoryGmStorage({ [ONE115_WEB_SUMMARY_KEY]: { version: 2 } });
        const service = new One115WebSummaryService({ storage, now: () => 3000 });

        expect(service.read().readonlyLocked).toBe(true);
        service.clear();
        expect(storage.removeValue).toHaveBeenCalledWith(ONE115_WEB_SUMMARY_KEY);
        expect(service.readonlyLocked).toBe(false);
        expect(service.upsertActors({ A: { url: "https://a.jpg", updatedAt: 100 } }).ok).toBe(true);
    });

    it("clears summary and public meta cache on #clean-all via removeValue without touching settings or prefs", async () => {
        const dom = new JSDOM('<main><button id="clean-all"></button></main>');
        const $ = jqueryFactory(dom.window);
        const storage = createMemoryGmStorage({
            [ONE115_WEB_SUMMARY_KEY]: { version: 1, avatars: {}, movies: {} },
            [ONE115_PUBLIC_META_CACHE_KEY]: { version: 1, items: {} },
            [ONE115_WEB_SETTINGS_KEY]: { version: 1, epoch: 1, seq: 2 },
            [ONE115_SMART_ACTOR_PREFS_KEY]: { version: 1, rules: {} },
        });
        const clearActressProfileBackfillAttempts = vi.fn();
        const services = {
            storage,
            state: { clearActressProfileBackfillAttempts },
            cache: { clearNamespace: vi.fn(), clearAll: vi.fn(), clearThirdPartyCache: vi.fn() },
            translation: { clearCache: vi.fn() },
        };
        bindClick({
            jquery: $,
            document: dom.window.document,
            _settingPanels: {},
            getFormDependencies: () => ({}),
            getRuntimeService: (name) => services[name],
            cacheItems: [],
            notifications: { ok: vi.fn() },
        }, $("main"));

        $("#clean-all").trigger("click");
        await vi.waitFor(() => expect(clearActressProfileBackfillAttempts).toHaveBeenCalledOnce());

        expect(storage.removeValue).toHaveBeenCalledWith(ONE115_WEB_SUMMARY_KEY);
        expect(storage.removeValue).toHaveBeenCalledWith(ONE115_PUBLIC_META_CACHE_KEY);
        expect(storage.store.has(ONE115_WEB_SUMMARY_KEY)).toBe(false);
        expect(storage.store.has(ONE115_PUBLIC_META_CACHE_KEY)).toBe(false);
        expect(storage.store.has(ONE115_WEB_SETTINGS_KEY)).toBe(true);
        expect(storage.store.has(ONE115_SMART_ACTOR_PREFS_KEY)).toBe(true);
        dom.window.close();
    });
});
