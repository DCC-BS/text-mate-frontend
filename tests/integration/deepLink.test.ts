import { describe, expect, it } from "vitest";
import {
    DEEP_LINK_MAX_TEXT_LENGTH,
    parseDeepLink,
} from "../../app/utils/deepLink";

describe("parseDeepLink", () => {
    it("reads the text", () => {
        expect(parseDeepLink({ text: "Hallo Welt" })).toEqual({
            text: "Hallo Welt",
        });
        expect(parseDeepLink({ text: ["erster", "zweiter"] })).toEqual({
            text: "erster",
        });
    });

    it("returns undefined without a usable text", () => {
        expect(parseDeepLink({})).toBeUndefined();
        expect(parseDeepLink({ text: "  " })).toBeUndefined();
        expect(parseDeepLink({ text: 42 })).toBeUndefined();
        expect(parseDeepLink({ clipboard: "true" })).toBeUndefined();
    });

    it("cuts a text that is too long", () => {
        const link = parseDeepLink({ text: "a".repeat(DEEP_LINK_MAX_TEXT_LENGTH + 5) });
        expect(link?.text).toHaveLength(DEEP_LINK_MAX_TEXT_LENGTH);
    });
});
