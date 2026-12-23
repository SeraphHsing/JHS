import { describe, expect, it } from "vitest";
import { redactSensitiveXmlTags } from "../src/core/one-one-five-diagnostic-redact.js";

describe("redactSensitiveXmlTags", () => {
    it("redacts all five sensitive XML tags case-insensitively with canonical names", () => {
        const input = [
            "<Error>",
            "<Code>SignatureDoesNotMatch</Code>",
            "<StringToSign>STS_SECRET</StringToSign>",
            "<signatureprovided>SIG_SECRET</SIGNATUREPROVIDED>",
            "<ossAccessKeyId>OSS_KEY_SECRET</OSSAccessKeyID>",
            "<awsaccesskeyid>AWS_KEY_SECRET</AwsAccessKeyId>",
            "<mEsSaGe>MSG_SECRET</MeSsAgE>",
            "<RequestId>REQ-123</RequestId>",
            "</Error>",
        ].join("");

        expect(redactSensitiveXmlTags(input)).toBe(
            [
                "<Error>",
                "<Code>SignatureDoesNotMatch</Code>",
                "<StringToSign>[REDACTED]</StringToSign>",
                "<SignatureProvided>[REDACTED]</SignatureProvided>",
                "<OSSAccessKeyId>[REDACTED]</OSSAccessKeyId>",
                "<AWSAccessKeyId>[REDACTED]</AWSAccessKeyId>",
                "<Message>[REDACTED]</Message>",
                "<RequestId>REQ-123</RequestId>",
                "</Error>",
            ].join(""),
        );
    });

    it("ignores '>' and '/' inside quoted attribute values", () => {
        const doubleQuoted = '<Message note="a>b/>c" kind="raw">SECRET_BODY</Message><Code>Denied</Code>';
        expect(redactSensitiveXmlTags(doubleQuoted)).toBe(
            "<Message>[REDACTED]</Message><Code>Denied</Code>",
        );

        const singleQuoted = "<StringToSign attr='x>y'>SECRET_STS</StringToSign><HostId>oss</HostId>";
        expect(redactSensitiveXmlTags(singleQuoted)).toBe(
            "<StringToSign>[REDACTED]</StringToSign><HostId>oss</HostId>",
        );

        const slashInAttr = '<OSSAccessKeyId id="k/1">SECRET_KEY</OSSAccessKeyId><Ok>1</Ok>';
        expect(redactSensitiveXmlTags(slashInAttr)).toBe(
            "<OSSAccessKeyId>[REDACTED]</OSSAccessKeyId><Ok>1</Ok>",
        );
    });

    it("redacts self-closing sensitive tags with and without attributes", () => {
        const input = [
            "<Error>",
            "<OSSAccessKeyId/>",
            '<ossaccesskeyid id="SECRET_ATTR" />',
            "<AWSAccessKeyId key='a>b'/>",
            "<Message />",
            "<Code>AccessDenied</Code>",
            "</Error>",
        ].join("");

        expect(redactSensitiveXmlTags(input)).toBe(
            [
                "<Error>",
                "<OSSAccessKeyId>[REDACTED]</OSSAccessKeyId>",
                "<OSSAccessKeyId>[REDACTED]</OSSAccessKeyId>",
                "<AWSAccessKeyId>[REDACTED]</AWSAccessKeyId>",
                "<Message>[REDACTED]</Message>",
                "<Code>AccessDenied</Code>",
                "</Error>",
            ].join(""),
        );
    });

    it("redacts unclosed opening and body tags without leaking trailing content", () => {
        expect(redactSensitiveXmlTags("<Code>Denied</Code><Message>UNCLOSED_SECRET")).toBe(
            "<Code>Denied</Code><Message>[REDACTED]</Message>",
        );
        expect(redactSensitiveXmlTags('<Code>Denied</Code><OSSAccessKeyId id="LEAKED_ATTR')).toBe(
            "<Code>Denied</Code><OSSAccessKeyId>[REDACTED]</OSSAccessKeyId>",
        );
        expect(redactSensitiveXmlTags("<SignatureProvided>SIG_LEAK</signatureprovided_other>TAIL")).toBe(
            "<SignatureProvided>[REDACTED]</SignatureProvided>",
        );
    });

    it("matches closing tags with trailing whitespace inside the tag", () => {
        const input = "<Message>SECRET_BODY</message  ><Code>Keep</Code>";
        expect(redactSensitiveXmlTags(input)).toBe("<Message>[REDACTED]</Message><Code>Keep</Code>");
    });

    it("preserves neighboring non-target tags with exact tag-name boundaries", () => {
        const input = [
            "<Error>",
            "<StringToSignBytes>4745540a</StringToSignBytes>",
            "<MessageId>msg-001</MessageId>",
            "<Message.Detail>keep</Message.Detail>",
            "<OSSAccessKeyIdExtra>keep</OSSAccessKeyIdExtra>",
            "<AWSAccessKeyId_v2>keep</AWSAccessKeyId_v2>",
            "</Error>",
        ].join("");

        expect(redactSensitiveXmlTags(input)).toBe(input);
    });

    it("returns empty string for non-string or empty inputs and passes plain text through", () => {
        expect(redactSensitiveXmlTags("")).toBe("");
        expect(redactSensitiveXmlTags(null)).toBe("");
        expect(redactSensitiveXmlTags(undefined)).toBe("");
        expect(redactSensitiveXmlTags(12345)).toBe("");
        expect(redactSensitiveXmlTags({ message: "SECRET" })).toBe("");
        expect(redactSensitiveXmlTags("plain text without tags")).toBe("plain text without tags");
    });

    it("redacts nested same-name tags without leaking outer content", () => {
        expect(
            redactSensitiveXmlTags("<Message>outer<Message>inner</Message>SECRET_OUTER</Message><Code>OK</Code>"),
        ).toBe("<Message>[REDACTED]</Message><Code>OK</Code>");

        expect(
            redactSensitiveXmlTags("<Message>outer<Message/>SECRET_OUTER</Message><Code>OK</Code>"),
        ).toBe("<Message>[REDACTED]</Message><Code>OK</Code>");

        expect(
            redactSensitiveXmlTags("<message>a<MESSAGE>b</Message>SECRET</message><Code>OK</Code>"),
        ).toBe("<Message>[REDACTED]</Message><Code>OK</Code>");

        expect(
            redactSensitiveXmlTags("<Message>outer<Message>inner</Message>SECRET"),
        ).toBe("<Message>[REDACTED]</Message>");
    });

    it("does not treat backslash as escaping quotes in XML attributes", () => {
        expect(redactSensitiveXmlTags('<Message a="x\\"/>SECRET')).toBe(
            "<Message>[REDACTED]</Message>SECRET",
        );
        expect(redactSensitiveXmlTags('<Message a="x\\"/><Code>OK</Code>')).toBe(
            "<Message>[REDACTED]</Message><Code>OK</Code>",
        );
    });

    it("ignores fake closing tags inside comments, CDATA, and inner tag attributes", () => {
        expect(
            redactSensitiveXmlTags("<Message><!-- </Message> -->SECRET</Message><Code>OK</Code>"),
        ).toBe("<Message>[REDACTED]</Message><Code>OK</Code>");

        expect(
            redactSensitiveXmlTags("<Message><![CDATA[</Message>]]>SECRET</Message><Code>OK</Code>"),
        ).toBe("<Message>[REDACTED]</Message><Code>OK</Code>");

        expect(
            redactSensitiveXmlTags('<Message><x a="</Message>"/>SECRET</Message><Code>OK</Code>'),
        ).toBe("<Message>[REDACTED]</Message><Code>OK</Code>");

        expect(
            redactSensitiveXmlTags("<Message><!-- unclosed comment </Message>SECRET"),
        ).toBe("<Message>[REDACTED]</Message>");
        expect(
            redactSensitiveXmlTags("<Message><![CDATA[ unclosed cdata </Message>SECRET"),
        ).toBe("<Message>[REDACTED]</Message>");
    });

    it("runs in linear time on 20,000 repeated constructs", () => {
        const repeatedTags = '<OSSAccessKeyId id="x>y">SECRET</OSSAccessKeyId>'.repeat(20_000);
        const repeatedPrefix = "<Message>SECRET" + "</messageX>".repeat(20_000);
        const repeatedNested = "<Message>".repeat(20_000) + "SECRET" + "</Message>".repeat(19_999);
        const repeatedLexical = "<Message>" + '<!-- </Message> --><x a="</Message>"/>'.repeat(10_000) + "</Message><Code>OK</Code>";

        const start = performance.now();
        const outTags = redactSensitiveXmlTags(repeatedTags);
        const outPrefix = redactSensitiveXmlTags(repeatedPrefix);
        const outNested = redactSensitiveXmlTags(repeatedNested);
        const outLexical = redactSensitiveXmlTags(repeatedLexical);
        const elapsedMs = performance.now() - start;

        expect(elapsedMs).toBeLessThan(500);
        expect(outTags).not.toContain("SECRET");
        expect(outTags.startsWith("<OSSAccessKeyId>[REDACTED]</OSSAccessKeyId>")).toBe(true);
        expect(outPrefix).toBe("<Message>[REDACTED]</Message>");
        expect(outNested).toBe("<Message>[REDACTED]</Message>");
        expect(outLexical).toBe("<Message>[REDACTED]</Message><Code>OK</Code>");
    });
});
