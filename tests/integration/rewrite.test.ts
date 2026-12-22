import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    checkArguments,
    RewriteFailedError,
    rewriteText,
} from "../../server/utils/integration/rewrite";

describe("checkArguments", () => {
    it("accepts plain actions and valid options", () => {
        expect(checkArguments({ action: "proofread", text: "x" })).toBeUndefined();
        expect(
            checkArguments({ action: "summarize", text: "x", options: "page" }),
        ).toBeUndefined();
        expect(
            checkArguments({ action: "formality", text: "x", options: "formal" }),
        ).toBeUndefined();
        expect(
            checkArguments({ action: "custom", text: "x", options: "freundlicher" }),
        ).toBeUndefined();
    });

    it("names what is missing or wrong", () => {
        expect(checkArguments({ action: "custom", text: "x" })).toMatch(/Anweisung/);
        expect(checkArguments({ action: "formality", text: "x" })).toMatch(
            /formal oder informal/,
        );
        expect(
            checkArguments({ action: "summarize", text: "x", options: "tiny" }),
        ).toMatch(/sentence, three_sentence/);
    });
});

describe("rewriteText", () => {
    const fetchMock = vi.fn();
    const context = { apiUrl: "http://backend:8000", token: "obo-token" };

    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal("fetch", fetchMock);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("posts the action with the user's token and returns the trimmed text", async () => {
        fetchMock.mockResolvedValue(new Response("  Korrigierter Text.\n"));

        const result = await rewriteText(
            { action: "proofread", text: "Falsh", options: " " },
            context,
        );

        expect(result).toBe("Korrigierter Text.");
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("http://backend:8000/quick-action");
        expect((init.headers as Record<string, string>).Authorization).toBe(
            "Bearer obo-token",
        );
        expect(JSON.parse(String(init.body))).toEqual({
            action: "proofread",
            text: "Falsh",
            options: "",
        });
    });

    it("turns refusals and failures into messages for the person", async () => {
        fetchMock.mockResolvedValueOnce(new Response("", { status: 401 }));
        await expect(
            rewriteText({ action: "proofread", text: "x" }, context),
        ).rejects.toThrow(/neu anmelden/);

        fetchMock.mockResolvedValueOnce(new Response("", { status: 500 }));
        await expect(
            rewriteText({ action: "proofread", text: "x" }, context),
        ).rejects.toBeInstanceOf(RewriteFailedError);

        fetchMock.mockResolvedValueOnce(new Response("  "));
        await expect(
            rewriteText({ action: "proofread", text: "x" }, context),
        ).rejects.toThrow(/kein Ergebnis/);
    });
});
