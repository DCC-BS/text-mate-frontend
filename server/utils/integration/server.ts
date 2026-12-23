import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
    checkArguments,
    REWRITE_ACTION_NAMES,
    REWRITE_ACTIONS,
    type RewriteArguments,
    RewriteFailedError,
} from "./rewrite";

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

    const resourceUri = registerResultCard(server, {
        name: "text-card",
        uri: "ui://textmate/text-card",
        title: "Bearbeiteter Text",
        description: "Karte mit dem bearbeiteten Text",
        appName: "TextMate",
        resultField: "result",
        waiting: "Text wird bearbeitet …",
        failed: "Die Bearbeitung ist fehlgeschlagen.",
        cancelled: "Die Bearbeitung wurde abgebrochen.",
        sourceLabel: "Originaltext",
        openLabel: "In TextMate öffnen",
        headlineScript:
            'function headline(data) { return data.action_label || ""; }',
        deepLink: { text: "result" },
    });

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
            _meta: { ui: { resourceUri } },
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
                return toolResult({
                    result,
                    action: args.action,
                    action_label: REWRITE_ACTIONS[args.action].label,
                    app_url: context.appUrl,
                });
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
