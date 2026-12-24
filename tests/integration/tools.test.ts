import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackendError } from "../../server/utils/integration/backend";
import {
    analyzeText,
    checkTextRules,
    findSynonyms,
    listRuleDocuments,
    rewriteSentence,
    simplifyText,
} from "../../server/utils/integration/tools";

const fetchMock = vi.fn();
const context = { apiUrl: "http://backend:8000", token: "obo-token" };

function lines(...events: unknown[]): Response {
    return new Response(`${events.map((e) => JSON.stringify(e)).join("\n")}\n`);
}

function json(body: unknown): Response {
    return new Response(JSON.stringify(body));
}

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe("simplifyText", () => {
    it("returns the closing event of the stream and sends the user's token", async () => {
        fetchMock.mockResolvedValue(
            lines(
                { event: "start", language: "de" },
                { event: "progress", attempt: 1 },
                {
                    event: "done",
                    text: " Einfacher Text. ",
                    language: "de",
                    score_label: "ZIX",
                    score_before: 1,
                    score_after: 6.5,
                    cefr_after: "A2",
                    converged: true,
                    rewrite_failures: 0,
                },
            ),
        );

        const result = await simplifyText("Komplizierter Text.", context);

        expect(result).toEqual({
            text: "Einfacher Text.",
            converged: true,
            language: "de",
            scoreLabel: "ZIX",
            scoreBefore: 1,
            scoreAfter: 6.5,
            cefrAfter: "A2",
            rewriteFailures: 0,
        });
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("http://backend:8000/simplify");
        expect((init.headers as Record<string, string>).Authorization).toBe(
            "Bearer obo-token",
        );
        expect(JSON.parse(String(init.body))).toEqual({ text: "Komplizierter Text." });
    });

    it("reports a text that did not reach the target", async () => {
        fetchMock.mockResolvedValue(
            lines({ event: "done", text: "Fast einfach.", converged: false }),
        );
        expect((await simplifyText("x", context)).converged).toBe(false);
    });

    it("does not present a failed run, which returns the original, as a result", async () => {
        fetchMock.mockResolvedValue(
            lines({ event: "done", text: "Original", rewrite_failures: 1 }),
        );
        await expect(simplifyText("Original", context)).rejects.toThrow(
            /nicht in Einfache Sprache/,
        );
    });

    it("keeps the count of parts that could not be rewritten when the text still changed", async () => {
        fetchMock.mockResolvedValue(
            lines({ event: "done", text: "Teils einfach.", rewrite_failures: 2 }),
        );
        const result = await simplifyText("Original", context);
        expect(result.text).toBe("Teils einfach.");
        expect(result.rewriteFailures).toBe(2);
    });

    it("fails on a cut-off answer instead of returning what came before it", async () => {
        fetchMock.mockResolvedValue(
            new Response('{"event":"progress"}\n{"event":"done","tex'),
        );
        await expect(simplifyText("x", context)).rejects.toThrow(/unvollständig/);
    });

    it("fails when the stream ends without a done event", async () => {
        fetchMock.mockResolvedValue(lines({ event: "start" }, { event: "progress" }));
        await expect(simplifyText("x", context)).rejects.toBeInstanceOf(BackendError);
    });
});

describe("small tools", () => {
    it("reads the readability fields", async () => {
        fetchMock.mockResolvedValue(
            json({ zix_score: 4, cefr_level: "B1", language: "de", score: 4, score_label: "ZIX", band: "ok" }),
        );
        expect(await analyzeText("x", context)).toEqual({
            language: "de",
            score: 4,
            score_label: "ZIX",
            band: "ok",
            cefr_level: "B1",
        });
        expect(fetchMock.mock.calls[0]?.[0]).toBe("http://backend:8000/text-analysis");
    });

    it("sends the sentence as the context of a synonym lookup", async () => {
        fetchMock.mockResolvedValue(json({ synonyms: ["Haus", 3, "Gebäude"] }));
        expect(await findSynonyms("Bau", "Der Bau steht.", context)).toEqual(["Haus", "Gebäude"]);
        expect(JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))).toEqual({
            word: "Bau",
            context: "Der Bau steht.",
        });
    });

    it("returns the variants of a sentence", async () => {
        fetchMock.mockResolvedValue(json({ sentence: "A.", options: ["B.", "C."] }));
        expect(await rewriteSentence("A.", "Text. A.", context)).toEqual(["B.", "C."]);
    });

    it("turns a refusal into a message", async () => {
        fetchMock.mockResolvedValue(new Response("", { status: 403 }));
        await expect(analyzeText("x", context)).rejects.toThrow(/neu anmelden/);
    });
});

describe("rule documents", () => {
    const violation = (rule: string, source: string, file = "leitfaden.pdf") => ({
        rule_name: rule,
        source,
        reason: "weil",
        proposal: `besser (${file})`,
        file_name: file,
        collection: `sammlung-${file}`,
        page_number: 4,
    });

    it("lists the documents", async () => {
        fetchMock.mockResolvedValue(json([{ id: "a", title: "A", description: "Leitfaden A", files: [] }]));
        expect(await listRuleDocuments(context)).toEqual([
            { id: "a", title: "A", description: "Leitfaden A" },
        ]);
        expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe("GET");
    });

    it("collects the violations of all batches once, with progress", async () => {
        fetchMock.mockResolvedValue(
            lines(
                { violations: [violation("R1", "x")], checked: 1, total: 3 },
                { violations: [violation("R1", "x"), violation("R2", "y")], checked: 3, total: 3 },
            ),
        );

        const check = await checkTextRules("Text", ["a"], context);

        expect(check.violations.map((v) => v.rule)).toEqual(["R1", "R2"]);
        expect(check.violations[0]).toEqual({
            rule: "R1",
            quote: "x",
            reason: "weil",
            proposal: "besser (leitfaden.pdf)",
            document: "leitfaden.pdf",
            page: 4,
        });
        expect([check.rules_checked, check.rules_total]).toEqual([3, 3]);
        expect(JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))).toEqual({
            text: "Text",
            docs: ["a"],
        });
    });

    it("keeps the same rule and quote from two documents", async () => {
        fetchMock.mockResolvedValue(
            lines({
                violations: [
                    violation("R1", "x", "a.pdf"),
                    violation("R1", "x", "b.pdf"),
                ],
                checked: 2,
                total: 2,
            }),
        );
        const check = await checkTextRules("Text", ["a", "b"], context);
        expect(check.violations.map((v) => [v.document, v.proposal])).toEqual([
            ["a.pdf", "besser (a.pdf)"],
            ["b.pdf", "besser (b.pdf)"],
        ]);
    });

    it("does not merge violations whose fields only look alike once joined", async () => {
        fetchMock.mockResolvedValue(
            lines({
                violations: [violation("R|x", "y"), violation("R", "x|y")],
                checked: 1,
                total: 1,
            }),
        );
        const check = await checkTextRules("Text", ["a"], context);
        expect(check.violations).toHaveLength(2);
    });

    it("takes the first documents when none are named", async () => {
        fetchMock
            .mockResolvedValueOnce(
                json(Array.from({ length: 7 }, (_, i) => ({ id: `d${i}`, title: "", description: "" }))),
            )
            .mockResolvedValueOnce(lines({ violations: [], checked: 0, total: 0 }));

        const check = await checkTextRules("Text", undefined, context);

        expect(check.documents).toEqual(["d0", "d1", "d2", "d3", "d4"]);
    });

    it("says so when the person may use no document", async () => {
        fetchMock.mockResolvedValueOnce(json([]));
        await expect(checkTextRules("Text", undefined, context)).rejects.toThrow(/Regelwerke/);
    });
});
