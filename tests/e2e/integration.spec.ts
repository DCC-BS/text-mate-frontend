import { expect, test } from "@playwright/test";

/**
 * The e2e server runs in dummy mode: the endpoint takes any bearer token and no backend or
 * Entra is involved. The token exchange itself is covered by the unit tests.
 */
const MCP_PATH = "/api/integration/mcp";
const CARD_URI = "ui://textmate/text-card";

const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: "Bearer any-token",
};

let nextId = 0;
function rpc(method: string, params?: object) {
    return { jsonrpc: "2.0", id: ++nextId, method, params };
}

test.describe("MCP endpoint for AI assistants", () => {
    test("rejects a call without a bearer token", async ({ request }) => {
        const response = await request.post(MCP_PATH, {
            headers: { ...headers, Authorization: "" },
            data: rpc("tools/list"),
        });
        expect(response.status()).toBe(401);
        expect(response.headers()["www-authenticate"]).toBe("Bearer");
    });

    test("is stateless: GET is not allowed", async ({ request }) => {
        const response = await request.get(MCP_PATH, { headers });
        expect(response.status()).toBe(405);
    });

    test("lists the tools, the text tools with the result card", async ({
        request,
    }) => {
        const response = await request.post(MCP_PATH, {
            headers,
            data: rpc("tools/list"),
        });
        expect(response.status()).toBe(200);
        const { result } = await response.json();

        const names = result.tools.map((t: { name: string }) => t.name);
        expect(names).toEqual([
            "rewrite_text",
            "simplify_text",
            "analyze_text",
            "find_synonyms",
            "rewrite_sentence",
            "list_rule_documents",
            "check_text_rules",
        ]);
        const tool = result.tools[0];
        expect(tool.inputSchema.required).toEqual(["text", "action"]);
        expect(tool.inputSchema.properties.action.enum).toEqual(
            expect.arrayContaining(["proofread", "medium", "social_mediafy"]),
        );
        // The host finds the card through this key (MCP Apps); only tools with a text result have one.
        const cards = Object.fromEntries(
            result.tools.map(
                (t: { name: string; _meta?: { ui: { resourceUri: string } } }) => [
                    t.name,
                    t._meta?.ui.resourceUri,
                ],
            ),
        );
        expect(cards).toMatchObject({
            rewrite_text: CARD_URI,
            simplify_text: CARD_URI,
            analyze_text: undefined,
            check_text_rules: undefined,
        });
    });

    test("answers every tool in dummy mode", async ({ request }) => {
        const calls: [string, object][] = [
            ["simplify_text", { text: "Ein komplizierter Satz." }],
            ["analyze_text", { text: "Ein Satz." }],
            ["find_synonyms", { word: "Bau", sentence: "Der Bau steht." }],
            ["rewrite_sentence", { sentence: "Ein Satz." }],
            ["list_rule_documents", {}],
            ["check_text_rules", { text: "Ein Satz." }],
            ["rewrite_text", { text: "Hallo", action: "medium", options: "email" }],
        ];
        for (const [name, args] of calls) {
            const response = await request.post(MCP_PATH, {
                headers,
                data: rpc("tools/call", { name, arguments: args }),
            });
            const { result } = await response.json();
            expect(result.isError, name).toBeFalsy();
            expect(JSON.parse(result.content[0].text), name).toEqual(
                result.structuredContent,
            );
        }
    });

    test("simplify returns the text with the measured readability", async ({
        request,
    }) => {
        const response = await request.post(MCP_PATH, {
            headers,
            data: rpc("tools/call", {
                name: "simplify_text",
                arguments: { text: "Ein komplizierter Satz." },
            }),
        });
        const { result } = await response.json();
        expect(result.structuredContent).toMatchObject({
            result: "[Dummy] simplify: Ein komplizierter Satz.",
            action_label: "In Einfache Sprache",
            converged: true,
            cefr_after: "A2",
        });
    });

    test("returns one structured result that the text block repeats", async ({
        request,
    }) => {
        const response = await request.post(MCP_PATH, {
            headers,
            data: rpc("tools/call", {
                name: "rewrite_text",
                arguments: { text: "Das ist ein Tesst.", action: "proofread" },
            }),
        });
        const { result } = await response.json();

        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({
            result: "[Dummy] proofread: Das ist ein Tesst.",
            action: "proofread",
            action_label: "Korrigiert",
        });
        expect(result.structuredContent.app_url).toMatch(/^https?:\/\//);
        expect(JSON.parse(result.content[0].text)).toEqual(
            result.structuredContent,
        );
    });

    test("tells the model what is missing for custom and formality", async ({
        request,
    }) => {
        for (const [action, hint] of [
            ["custom", /Anweisung/],
            ["formality", /formal, informal/],
            ["medium", /email, official_letter/],
        ] as const) {
            const response = await request.post(MCP_PATH, {
                headers,
                data: rpc("tools/call", {
                    name: "rewrite_text",
                    arguments: { text: "Hallo", action },
                }),
            });
            const { result } = await response.json();
            expect(result.isError).toBe(true);
            expect(result.content[0].text).toMatch(hint);
        }
    });

    test("serves the result card as an MCP App without network access", async ({
        request,
    }) => {
        const response = await request.post(MCP_PATH, {
            headers,
            data: rpc("resources/read", { uri: CARD_URI }),
        });
        const { result } = await response.json();
        const [content] = result.contents;

        expect(content.mimeType).toBe("text/html;profile=mcp-app");
        expect(content.text).toContain("ui/initialize");
        expect(content.text).toContain("In TextMate öffnen");
        expect(content._meta.ui.csp).toEqual({});
        expect(content.text).not.toMatch(/https?:\/\//);
    });
});

test.describe("link with a text (the card's «In TextMate öffnen»)", () => {
    test("opens the editor with the text and clears the address bar", async ({
        page,
    }) => {
        await page.goto(`/?text=${encodeURIComponent("Ein Text aus dem Chat.")}`);

        await expect(page.locator(".tiptap")).toContainText(
            "Ein Text aus dem Chat.",
        );
        await expect(page).toHaveURL(/\/$/);
    });

    test("a link without a text leaves the editor empty", async ({ page }) => {
        await page.goto("/");
        await expect(page.locator(".tiptap")).toBeVisible();
        await expect(page.locator(".tiptap")).toHaveText("");
    });
});
