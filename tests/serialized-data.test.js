import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { isPlainObject } from "../src/core/serialized-data.js";

function getSameRealmArguments() {
    return arguments;
}

describe("isPlainObject", () => {
    it("accepts plain objects from the same realm, null prototype, and foreign realms", () => {
        const foreignObj = vm.runInNewContext("({ a: 1 })");
        const frozenForeignObj = Object.freeze(vm.runInNewContext("({ a: 1 })"));
        const proxiedForeignObj = new Proxy(foreignObj, {});

        expect(isPlainObject({})).toBe(true);
        expect(isPlainObject(Object.create(null))).toBe(true);
        expect(isPlainObject(Object.create(Object.prototype))).toBe(true);
        expect(isPlainObject(foreignObj)).toBe(true);
        expect(isPlainObject(frozenForeignObj)).toBe(true);
        expect(isPlainObject(proxiedForeignObj)).toBe(true);
    });

    it("rejects null and primitive values", () => {
        for (const value of [null, undefined, "text", 0, 42, true, false, Symbol("s"), 1n]) {
            expect(isPlainObject(value)).toBe(false);
        }
    });

    it("rejects built-in non-plain objects, class instances, and arguments objects", () => {
        class CustomBox {}

        const values = [
            [],
            vm.runInNewContext("[]"),
            new Date(),
            vm.runInNewContext("new Date()"),
            new Map(),
            new Set(),
            new RegExp("a"),
            new Error("x"),
            new CustomBox(),
            getSameRealmArguments(),
            vm.runInNewContext("(function () { return arguments; })()"),
        ];

        for (const value of values) {
            expect(isPlainObject(value)).toBe(false);
        }
    });

    it("rejects derived prototypes, forged null-prototype constructors, and DOM-like prototype chains", () => {
        const enumerableCtorProto = Object.create(null);
        enumerableCtorProto.constructor = Object;

        const nonEnumerableCtorOnlyProto = Object.create(null);
        Object.defineProperty(nonEnumerableCtorOnlyProto, "constructor", { value: Object });

        const domLikeNode = Object.create(Object.create({ nodeType: 1 }));

        expect(isPlainObject(Object.create({ a: 1 }))).toBe(false);
        expect(isPlainObject(Object.create(Object.create(null)))).toBe(false);
        expect(isPlainObject(Object.create(enumerableCtorProto))).toBe(false);
        expect(isPlainObject(Object.create(nonEnumerableCtorOnlyProto))).toBe(false);
        expect(isPlainObject(domLikeNode)).toBe(false);
    });

    it("rejects own and prototype Symbol.toStringTag without invoking getters or throwing", () => {
        const taggedPlain = Object.defineProperty({}, Symbol.toStringTag, { value: "Evil" });
        const taggedNullProto = Object.defineProperty(Object.create(null), Symbol.toStringTag, { value: "Evil" });

        let getterCalls = 0;
        const throwingOwnTag = {
            get [Symbol.toStringTag]() {
                getterCalls += 1;
                throw new Error("boom");
            },
        };

        let foreignGetterCalls = 0;
        const foreignGetterCtx = vm.createContext({
            inc: () => {
                foreignGetterCalls += 1;
            },
        });
        const foreignThrowingTag = vm.runInContext(
            '({ get [Symbol.toStringTag]() { inc(); throw new Error("boom"); } })',
            foreignGetterCtx
        );

        expect(isPlainObject(taggedPlain)).toBe(false);
        expect(isPlainObject(taggedNullProto)).toBe(false);
        expect(() => expect(isPlainObject(throwingOwnTag)).toBe(false)).not.toThrow();
        expect(getterCalls).toBe(0);
        expect(() => expect(isPlainObject(foreignThrowingTag)).toBe(false)).not.toThrow();
        expect(foreignGetterCalls).toBe(0);

        const hadOwnTag = Object.prototype.hasOwnProperty.call(Object.prototype, Symbol.toStringTag);
        const prevTagDesc = hadOwnTag
            ? Object.getOwnPropertyDescriptor(Object.prototype, Symbol.toStringTag)
            : undefined;
        let sameProtoStaticResult;
        let sameProtoGetterCalls = 0;
        let sameProtoGetterResult;
        let sameProtoGetterError;
        let sameProtoNonStringResult;
        try {
            Object.defineProperty(Object.prototype, Symbol.toStringTag, {
                value: "Polluted",
                configurable: true,
            });
            sameProtoStaticResult = isPlainObject({});

            Object.defineProperty(Object.prototype, Symbol.toStringTag, {
                get() {
                    sameProtoGetterCalls += 1;
                    throw new Error("proto-boom");
                },
                configurable: true,
            });
            try {
                sameProtoGetterResult = isPlainObject({});
            } catch (error) {
                sameProtoGetterError = error;
            }

            Object.defineProperty(Object.prototype, Symbol.toStringTag, {
                value: 123,
                configurable: true,
            });
            sameProtoNonStringResult = isPlainObject({});
        } finally {
            if (prevTagDesc) {
                Object.defineProperty(Object.prototype, Symbol.toStringTag, prevTagDesc);
            } else {
                delete Object.prototype[Symbol.toStringTag];
            }
        }
        expect(Object.getOwnPropertyDescriptor(Object.prototype, Symbol.toStringTag)).toEqual(prevTagDesc);
        expect(sameProtoStaticResult).toBe(false);
        expect(sameProtoGetterError).toBeUndefined();
        expect(sameProtoGetterResult).toBe(false);
        expect(sameProtoGetterCalls).toBe(0);
        expect(sameProtoNonStringResult).toBe(false);

        const foreignTaggedProtoObj = vm.runInNewContext(
            'Object.defineProperty(Object.prototype, Symbol.toStringTag, { value: "ForeignPolluted", configurable: true }); ({ a: 1 })'
        );
        expect(isPlainObject(foreignTaggedProtoObj)).toBe(false);

        let foreignProtoGetterCalls = 0;
        const foreignProtoGetterCtx = vm.createContext({
            inc: () => {
                foreignProtoGetterCalls += 1;
            },
        });
        const foreignProtoGetterObj = vm.runInContext(
            'Object.defineProperty(Object.prototype, Symbol.toStringTag, { get() { inc(); throw new Error("foreign-proto-boom"); }, configurable: true }); ({ a: 1 })',
            foreignProtoGetterCtx
        );
        expect(() => expect(isPlainObject(foreignProtoGetterObj)).toBe(false)).not.toThrow();
        expect(foreignProtoGetterCalls).toBe(0);

        const foreignNonStringTagProtoObj = vm.runInNewContext(
            'Object.defineProperty(Object.prototype, Symbol.toStringTag, { value: 123, configurable: true }); ({ a: 1 })'
        );
        expect(isPlainObject(foreignNonStringTagProtoObj)).toBe(false);
    });

    it("rejects throwing proxies and revoked proxies without throwing", () => {
        const throwingProtoProxy = new Proxy({}, {
            getPrototypeOf() {
                throw new Error("trap");
            },
        });
        const foreignThrowingDescProxy = vm.runInNewContext(
            'new Proxy({}, { getOwnPropertyDescriptor() { throw new Error("desc"); } })'
        );
        const revocableObject = Proxy.revocable({}, {});
        revocableObject.revoke();
        const revocableArray = Proxy.revocable([], {});
        revocableArray.revoke();

        expect(() => expect(isPlainObject(throwingProtoProxy)).toBe(false)).not.toThrow();
        expect(() => expect(isPlainObject(foreignThrowingDescProxy)).toBe(false)).not.toThrow();
        expect(() => expect(isPlainObject(revocableObject.proxy)).toBe(false)).not.toThrow();
        expect(() => expect(isPlainObject(revocableArray.proxy)).toBe(false)).not.toThrow();
    });
});
