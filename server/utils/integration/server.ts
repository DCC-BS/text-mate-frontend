import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { OboError } from "./obo";
import {
    checkArguments,
    REWRITE_ACTION_NAMES,
    REWRITE_ACTIONS,
    type RewriteArguments,
    RewriteFailedError,
} from "./rewrite";
import { MCP_APP_MIME_TYPE, TEXT_CARD_HTML, TEXT_CARD_URI } from "./textCard";

/** Longest text one call edits; longer documents belong in the app itself. */
export const MAX_TEXT_LENGTH = 20_000;

export type IntegrationContext = {
    /** Public URL of this app, used for the "open in TextMate" link. */
    appUrl: string;
    /**
     * Runs one action for the caller (the user behind the request's token) and returns
     * the resulting text. Throws OboError or RewriteFailedError with a message for the person.
     */
    rewrite: (
        args: RewriteArguments,
        extra: { token: string | undefined; signal: AbortSignal },
    ) => Promise<string>;
};

const REWRITE_DESCRIPTION = [
    "Bearbeitet einen Text mit TextMate der Verwaltung Basel-Stadt (Datenschutz: die Texte bleiben in der kantonalen Infrastruktur).",
    "Nutze das Werkzeug immer, wenn die Person einen Text korrigieren, zusammenfassen, kürzen, als Stichpunkte oder in der Formalität anpassen lassen will, statt selbst zu schreiben.",
    "Aktionen: proofread (Rechtschreibung, Grammatik, Zeichensetzung), summarize (options: sentence, three_sentence, paragraph, page, management_summary; ohne options eine knappe Zusammenfassung), bullet_points, condense (kürzen), formality (options: formal oder informal), custom (options enthält die Anweisung der Person).",
    "Das Ergebnis zeigt die App der Person als Karte mit Kopieren-Knopf an: Gib den Text danach nicht noch einmal vollständig aus, sondern bestätige kurz oder biete eine Anpassung an.",
    "Übersetzen gehört nicht hierher: dafür gibt es den BS Übersetzer.",
].join(" ");

/**
 * One MCP server per request (the endpoint is stateless): the tool and the result card
 * it points at. Add a tool by registering it here; the HTTP side stays as is.
 */
export function createIntegrationServer(
    context: IntegrationContext,
): McpServer {
    const server = new McpServer(
        { name: "textmate", version: "1.0.0" },
        {
            instructions:
                "TextMate: korrigiert, kürzt und fasst Texte zusammen, für die Verwaltung des Kantons Basel-Stadt.",
        },
    );

    server.registerResource(
        "text-card",
        TEXT_CARD_URI,
        {
            title: "Bearbeiteter Text",
            description: "Karte mit dem bearbeiteten Text",
            mimeType: MCP_APP_MIME_TYPE,
        },
        async (uri) => ({
            contents: [
                {
                    uri: uri.href,
                    mimeType: MCP_APP_MIME_TYPE,
                    text: TEXT_CARD_HTML,
                    // No network access at all: the card needs none.
                    _meta: { ui: { csp: {}, prefersBorder: false } },
                },
            ],
        }),
    );

    server.registerTool(
        "rewrite_text",
        {
            title: "Text bearbeiten",
            description: REWRITE_DESCRIPTION,
            inputSchema: {
                text: z
                    .string()
                    .min(1)
                    .max(MAX_TEXT_LENGTH)
                    .describe(
                        "Der Text, der bearbeitet werden soll, unverändert.",
                    ),
                action: z
                    .enum(REWRITE_ACTION_NAMES)
                    .describe("Was mit dem Text geschehen soll."),
                options: z
                    .string()
                    .optional()
                    .describe(
                        "Je nach Aktion: Länge (summarize), formal oder informal (formality), die Anweisung (custom).",
                    ),
            },
            annotations: { readOnlyHint: true, openWorldHint: false },
            _meta: { ui: { resourceUri: TEXT_CARD_URI } },
        },
        async (args, extra) => {
            const problem = checkArguments(args);
            if (problem) {
                return toolError(problem);
            }
            try {
                const result = await context.rewrite(args, {
                    token: extra.authInfo?.token,
                    signal: extra.signal,
                });
                const payload = {
                    result,
                    action: args.action,
                    action_label: REWRITE_ACTIONS[args.action].label,
                    app_url: context.appUrl,
                };
                // The text block repeats the structured content: Open WebUI then shows
                // the model one copy instead of two.
                return {
                    content: [{ type: "text", text: JSON.stringify(payload) }],
                    structuredContent: payload,
                };
            } catch (error) {
                if (
                    error instanceof RewriteFailedError ||
                    error instanceof OboError
                ) {
                    return toolError(error.message);
                }
                return toolError(
                    "TextMate ist gerade nicht erreichbar. Bitte später erneut versuchen.",
                );
            }
        },
    );

    return server;
}

function toolError(message: string) {
    return {
        isError: true as const,
        content: [{ type: "text" as const, text: message }],
    };
}
