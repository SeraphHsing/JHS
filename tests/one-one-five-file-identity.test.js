import { describe, expect, it } from "vitest";
import {
    build115MatchKeywords,
    build115SearchVariants,
    preview115Rename,
} from "../src/core/one-one-five-file-identity.js";

describe("115 match keywords convergence", () => {
    it("returns a single bare numeric keyword for >= 6 digit FC2 codes", () => {
        expect(build115MatchKeywords("FC2-5019077")).toEqual(["5019077"]);
        expect(build115MatchKeywords("FC2-PPV-5019077")).toEqual(["5019077"]);
        expect(build115MatchKeywords("fc2ppv123456")).toEqual(["123456"]);
    });

    it("keeps FC2 fallback variants for < 6 digit FC2 codes", () => {
        expect(build115MatchKeywords("FC2-12345")).toEqual(["FC2-12345", "FC2-PPV-12345", "12345"]);
        expect(build115MatchKeywords("FC2-PPV-999")).toEqual(["FC2-999", "FC2-PPV-999", "999"]);
    });

    it("drops < 6 digit bare numeric tail fallbacks for non-FC2 codes while keeping MGS and 6-digit aliases", () => {
        expect(build115MatchKeywords("SSIS-402")).toEqual(["SSIS-402", "SSIS402"]);
        expect(build115MatchKeywords("SSIS-1234")).toEqual(["SSIS-1234", "SSIS1234"]);
        expect(build115MatchKeywords("T28-123")).toEqual(["T28-123", "T28123"]);
        expect(build115MatchKeywords("ABC-12345")).toEqual(["ABC-12345", "ABC12345"]);
        expect(build115MatchKeywords("ABC-000123")).toEqual(["ABC-000123", "ABC000123"]);
        expect(build115MatchKeywords("ABP-123456")).toEqual(["ABP-123456", "ABP123456", "123456"]);
        expect(build115MatchKeywords("LUXU-1234")).toEqual(["LUXU-1234", "LUXU1234", "259LUXU-1234"]);
        expect(build115MatchKeywords("259LUXU-1234")).toEqual(["259LUXU-1234", "259LUXU1234", "LUXU-1234"]);
        expect(build115MatchKeywords("HEYZO-123456")).toEqual(["HEYZO-123456", "HEYZO123456", "123456"]);
        expect(build115MatchKeywords("123456-789")).toEqual(["123456-789", "123456789"]);
        expect(build115MatchKeywords("010123-001-1PON")).toEqual([
            "010123-001-1PON",
            "0101230011PON",
            "010123-001",
            "1PON-010123-001",
            "010123-001-1PONDO",
            "1PONDO-010123-001",
        ]);
        expect(build115MatchKeywords("")).toEqual([]);
        expect(build115MatchKeywords(null)).toEqual([]);
    });

    it("preserves legacy build115SearchVariants contract", () => {
        expect(build115SearchVariants("SSIS-1234")).toEqual(["SSIS-1234", "SSIS1234", "1234"]);
        expect(build115SearchVariants("FC2-1234567")).toEqual(["FC2-1234567", "FC21234567", "FC2-PPV-1234567", "1234567"]);
    });
});

describe("preview115Rename disc and suffix preservation", () => {
    it("preserves disc suffixes for numeric-prefix and FC2 codes as well as legacy examples", () => {
        expect(preview115Rename("FC2-5019077-CD2-C.mp4", "FC2-5019077")).toBe("FC2-5019077-CD2-C.mp4");
        expect(preview115Rename("FC2-PPV-5019077-CD2.mp4", "FC2-5019077")).toBe("FC2-5019077-CD2.mp4");
        expect(preview115Rename("259LUXU-1234-2.mp4", "LUXU-1234")).toBe("LUXU-1234-2.mp4");
        expect(preview115Rename("259LUXU-1234-2.mp4", "259LUXU-1234")).toBe("259LUXU-1234-2.mp4");
        expect(preview115Rename("T28-123-CD1.mp4", "T28-123")).toBe("T28-123-CD1.mp4");
        expect(preview115Rename("mdvr00317-3-4K-C.mp4", "MDVR-317")).toBe("MDVR-317-3-4K-C.mp4");
        expect(preview115Rename("START657-CD2.mkv", "START-657")).toBe("START-657-CD2.mkv");
    });

    it("preserves compact attached UC/C tags and bracketed/underscored/localized suffix tokens without duplication", () => {
        expect(preview115Rename("SSIS402UC.mp4", "SSIS-402")).toBe("SSIS-402-UC.mp4");
        expect(preview115Rename("PPPD510c.mp4", "PPPD-510")).toBe("PPPD-510-C.mp4");
        expect(preview115Rename("PPPD510c_1.mp4", "PPPD-510")).toBe("PPPD-510-1-C.mp4");
        expect(preview115Rename("ABC-123 [4K].mp4", "ABC-123")).toBe("ABC-123-4K.mp4");
        expect(preview115Rename("ABC-123_4K.mp4", "ABC-123")).toBe("ABC-123-4K.mp4");
        expect(preview115Rename("ABC-123.2160P.mp4", "ABC-123")).toBe("ABC-123-2160P.mp4");
        expect(preview115Rename("ABC-123 [LTX].mp4", "ABC-123")).toBe("ABC-123-LTX.mp4");
        expect(preview115Rename("ABC-123 [中字].mp4", "ABC-123")).toBe("ABC-123-中字.mp4");
        expect(preview115Rename("ABC-123 中文.mp4", "ABC-123")).toBe("ABC-123-中文.mp4");
        expect(preview115Rename("ABC-123_破解.mp4", "ABC-123")).toBe("ABC-123-破解.mp4");
        expect(preview115Rename("ABC-123-4K中字.mp4", "ABC-123")).toBe("ABC-123-4K-中字.mp4");
        expect(preview115Rename("ABC-123-4K破解.mp4", "ABC-123")).toBe("ABC-123-4K-破解.mp4");
        expect(preview115Rename("ABC-123【UC】(LTX).mp4", "ABC-123")).toBe("ABC-123-UC-LTX.mp4");
        expect(preview115Rename("ABC-123-4K [4K]-4k.mp4", "ABC-123")).toBe("ABC-123-4K.mp4");
        expect(preview115Rename("SSIS402UC-UC.mp4", "SSIS-402")).toBe("SSIS-402-UC.mp4");
        expect(preview115Rename("SSIS-402-UHD.mp4", "SSIS-402")).toBe("SSIS-402-UHD.mp4");
        expect(preview115Rename("SSIS402FHD.mp4", "SSIS-402")).toBe("SSIS-402.mp4");
        expect(preview115Rename("SSIS402HD.mp4", "SSIS-402")).toBe("SSIS-402.mp4");
        expect(preview115Rename("FAYS-019[4K].mp4", "FAYS-019")).toBe("FAYS-019-4K.mp4");
        expect(preview115Rename("FAYS-019_4K_2160P_LTX_中字_破解.mp4", "FAYS-019")).toBe("FAYS-019-4K-2160P-LTX-中字-破解.mp4");
        expect(preview115Rename("ABC-123-H.265-h265-3840x2160-3840*2160.mp4", "ABC-123")).toBe("ABC-123-H265-3840X2160.mp4");
        expect(preview115Rename("ABC-123-4K-C-CD2.mp4", "ABC-123")).toBe("ABC-123-CD2-4K-C.mp4");
    });

    it("preserves separated CU/CH suffix tags like compact equivalents", () => {
        expect(preview115Rename("SSIS-402-CU.mp4", "SSIS-402")).toBe("SSIS-402-UC.mp4");
        expect(preview115Rename("SSIS-402 [CU].mp4", "SSIS-402")).toBe("SSIS-402-UC.mp4");
        expect(preview115Rename("SSIS-402-CH.mp4", "SSIS-402")).toBe("SSIS-402-C.mp4");
        expect(preview115Rename("SSIS-402 [CH].mp4", "SSIS-402")).toBe("SSIS-402-C.mp4");
        expect(preview115Rename("SSIS-402-UC-CU.mp4", "SSIS-402")).toBe("SSIS-402-UC.mp4");
    });

    it("does not misparse U from compact UHD suffix as uncensored U tag", () => {
        expect(preview115Rename("SSIS402UHD.mp4", "SSIS-402")).toBe("SSIS-402-UHD.mp4");
        expect(preview115Rename("SSIS402UHDUC.mp4", "SSIS-402")).toBe("SSIS-402-UHD-UC.mp4");
        expect(preview115Rename("SSIS402UHD-C.mp4", "SSIS-402")).toBe("SSIS-402-UHD-C.mp4");
        expect(preview115Rename("SSIS402FHDUC.mp4", "SSIS-402")).toBe("SSIS-402-UC.mp4");
        expect(preview115Rename("SSIS402UHDU.mp4", "SSIS-402")).toBe("SSIS-402-UHD-U.mp4");
    });

    it("strips promo domain watermarks before extracting suffix tags and keeps existing template rules", () => {
        expect(preview115Rename("4k.me@FAYS-019.mp4", "FAYS-019")).toBe("FAYS-019.mp4");
        expect(preview115Rename("x1080x.com@FC2-5019077.mp4", "FC2-5019077")).toBe("FC2-5019077.mp4");
        expect(preview115Rename("x1080x.com@FC2-5019077-CD2-C.mp4", "FC2-5019077")).toBe("FC2-5019077-CD2-C.mp4");
        expect(preview115Rename("[www.4k.cc]FAYS-019.mp4", "FAYS-019")).toBe("FAYS-019.mp4");
        expect(preview115Rename("4k688.com@FAYS-019-4K.mp4", "FAYS-019")).toBe("FAYS-019-4K.mp4");
        expect(preview115Rename("old-4K-U.mkv", "abc-1")).toBe("ABC-1-4K-U.mkv");
        expect(preview115Rename("SSIS-402-CD2", "SSIS-402")).toBe("SSIS-402-CD2");
        expect(preview115Rename("SSIS-402-4K-C", "SSIS-402")).toBe("SSIS-402-4K-C");
        expect(preview115Rename("  ssis-402  [4k] (uc) .mp4", "SSIS-402")).toBe("SSIS-402-4K-UC.mp4");
        expect(preview115Rename("SSIS-402.mp4", "ssis-402", { uppercase: false })).toBe("ssis-402.mp4");
        expect(preview115Rename("start00657-3-4K-C.mp4", "START-657", {
            template: "${code}/${title}${suffix}",
            title: "START-657 Browser Fixture",
        })).toBe("START-657START-657 Browser Fixture-3-4K-C.mp4");
        expect(preview115Rename("SSIS-402-4K.mp4", "SSIS-402", {
            template: "${code}-${title}[${actors}]${suffix}",
            title: "",
            actors: "ActorA",
        })).toBe("SSIS-402-[ActorA]-4K.mp4");
        expect(preview115Rename("FC2-5019077-CD2-C.mp4", "FC2-5019077", { keepSuffix: false })).toBe("FC2-5019077-CD2.mp4");
    });
});
