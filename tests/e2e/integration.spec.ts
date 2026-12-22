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

    test("lists rewrite_text with the result card", async ({ request }) => {
        const response = await request.post(MCP_PATH, {
            headers,
            data: rpc("tools/list"),
        });
        expect(response.status()).toBe(200);
        const { result } = await response.json();

        expect(result.tools).toHaveLength(1);
        const [tool] = result.tools;
        expect(tool.name).toBe("rewrite_text");
        expect(tool.inputSchema.required).toEqual(["text", "action"]);
        expect(tool.inputSchema.properties.action.enum).toContain("proofread");
        // The host finds the card through this key (MCP Apps).
        expect(tool._meta.ui.resourceUri).toBe(CARD_URI);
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
            ["formality", /formal oder informal/],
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
