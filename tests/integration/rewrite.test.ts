import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackendError } from "../../server/utils/integration/backend";
import {
    checkArguments,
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

    it("knows the options of medium, social media and speech", () => {
        for (const [action, options] of [
            ["medium", "email"],
            ["social_mediafy", "linkedin"],
            ["character_speech", "direct_speech"],
        ] as const) {
            expect(checkArguments({ action, text: "x", options })).toBeUndefined();
            expect(checkArguments({ action, text: "x" })).toMatch(/fehlt «options»/);
            expect(checkArguments({ action, text: "x", options: "nope" })).toMatch(
                /Mögliche Werte/,
            );
        }
    });

    it("names what is missing or wrong", () => {
        expect(checkArguments({ action: "custom", text: "x" })).toMatch(/Anweisung/);
        expect(checkArguments({ action: "formality", text: "x" })).toMatch(
            /formal, informal/,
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
        ).rejects.toBeInstanceOf(BackendError);

        fetchMock.mockResolvedValueOnce(new Response("  "));
        await expect(
            rewriteText({ action: "proofread", text: "x" }, context),
        ).rejects.toThrow(/kein Ergebnis/);
    });
});
