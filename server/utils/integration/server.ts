import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BackendContext } from "./backend";
import { BackendError } from "./backend";
import {
    checkArguments,
    dummyRewrite,
    REWRITE_ACTION_NAMES,
    REWRITE_ACTIONS,
    rewriteText,
} from "./rewrite";
import {
    analyzeText,
    checkTextRules,
    dummyAnalyze,
    dummyRuleCheck,
    dummyRuleDocuments,
    dummySimplify,
    findSynonyms,
    listRuleDocuments,
    MAX_RULE_DOCUMENTS,
    MAX_TEXT_LENGTH,
    rewriteSentence,
    simplifyText,
} from "./tools";

export { MAX_TEXT_LENGTH };

export type IntegrationContext = {
    /** Public URL of this app, used for the "open in TextMate" link. */
    appUrl: string;
    /**
     * The backend to call as the caller (the user behind the request's token), or undefined in
     * dummy mode, where the tools answer with stand-ins. Throws OboError when the token cannot be
     * exchanged, with a message for the person.
     */
    backend: (extra: {
        token: string | undefined;
        signal: AbortSignal;
    }) => Promise<BackendContext | undefined>;
};

const REWRITE_DESCRIPTION = [
    "Bearbeitet einen Text mit TextMate der Verwaltung Basel-Stadt (Datenschutz: die Texte bleiben in der kantonalen Infrastruktur).",
    "Nutze das Werkzeug immer, wenn die Person einen Text korrigieren, zusammenfassen, kürzen, als Stichpunkte, in der Formalität oder für ein Medium anpassen lassen will, statt selbst zu schreiben.",
    "Aktionen: proofread (Rechtschreibung, Grammatik, Zeichensetzung), summarize (options: sentence, three_sentence, paragraph, page, management_summary; ohne options eine knappe Zusammenfassung), bullet_points, condense (kürzen), formality (options: formal oder informal), medium (options: email, official_letter, presentation, report; schreibt den Text im Stil dieses Mediums, E-Mails und Briefe mit dem Namen der Person), social_mediafy (options: bluesky, instagram, linkedin), character_speech (options: direct_speech oder indirect_speech), custom (options enthält die Anweisung der Person).",
    "Für «Einfache Sprache» gibt es simplify_text.",
    "Das Ergebnis zeigt die App der Person als Karte mit Kopieren-Knopf an: Gib den Text danach nicht noch einmal vollständig aus, sondern bestätige kurz oder biete eine Anpassung an.",
    "Übersetzen gehört nicht hierher: dafür gibt es den BS Übersetzer.",
].join(" ");

const SIMPLIFY_DESCRIPTION = [
    "Schreibt einen Text mit TextMate in Einfache Sprache um (Verwaltung Basel-Stadt) und misst die Verständlichkeit vorher und nachher.",
    "Nutze das Werkzeug, wenn die Person einen Text einfacher, leichter verständlich oder in Einfacher Sprache haben will. Es kann bei langen Texten mehrere Minuten dauern: Kündige das kurz an.",
    "Das Ergebnis zeigt die App als Karte an: Gib den Text danach nicht noch einmal vollständig aus. Nenne dafür kurz die Verständlichkeit (score_before, score_after, cefr_after), und weise darauf hin, wenn converged false ist: Dann sind nicht alle Stellen einfach genug geworden.",
].join(" ");

const ANALYZE_DESCRIPTION =
    "Misst, wie verständlich ein Text ist (TextMate): Verständlichkeits-Wert (ZIX für Deutsch), Stufe (easy, ok, hard) und, wo es das gibt, das Sprachniveau (CEFR, z. B. B1). Nutze es, wenn die Person wissen will, wie lesbar oder verständlich ein Text ist. Der Text wird dabei nicht verändert.";

const SYNONYM_DESCRIPTION =
    "Findet Synonyme für ein Wort in seinem Satz (TextMate), in der Sprache des Wortes. Nutze es, wenn die Person ein anderes Wort für ein Wort sucht. Gib den ganzen Satz mit, damit die Bedeutung stimmt.";

const SENTENCE_DESCRIPTION =
    "Schlägt andere Formulierungen für einen einzelnen Satz vor (TextMate). Nutze es, wenn die Person einen Satz anders formulieren will, und gib den Text um den Satz als Kontext mit. Das Werkzeug liefert mehrere Varianten: Zeige sie der Person zur Auswahl.";

const RULE_DOCS_DESCRIPTION =
    "Listet die Regelwerke (Leitfäden, Schreibregeln), gegen die TextMate einen Text prüfen kann. Nutze es vor check_text_rules, wenn die Person ein bestimmtes Regelwerk meint oder fragt, was es gibt.";

const RULE_CHECK_DESCRIPTION = [
    "Prüft einen Text mit TextMate gegen Regelwerke der Verwaltung (z. B. Schreibleitfäden) und liefert die Verstösse mit Zitat, Regel, Begründung und Vorschlag.",
    `Nutze es, wenn die Person einen Text auf Regeln, Stil oder Vorgaben prüfen lassen will. Ohne documents werden die ersten freigegebenen Regelwerke verwendet (höchstens ${MAX_RULE_DOCUMENTS}). Die Prüfung dauert oft eine halbe Minute oder länger.`,
    "Fasse die Verstösse für die Person zusammen und nenne Regelwerk und Seite. Der Text wird nicht verändert; für eine Korrektur gibt es rewrite_text.",
].join(" ");

const text = (describe: string) =>
    z.string().min(1).max(MAX_TEXT_LENGTH).describe(describe);

/**
 * One MCP server per request (the endpoint is stateless): TextMate's tools and the card the
 * text tools point at. Add a tool by registering it here; the HTTP side stays as is.
 */
export function createIntegrationServer(
    context: IntegrationContext,
): McpServer {
    const server = new McpServer(
        { name: "textmate", version: "1.1.0" },
        {
            instructions:
                "TextMate: korrigiert, kürzt, vereinfacht und fasst Texte zusammen, prüft Texte gegen Regelwerke, für die Verwaltung des Kantons Basel-Stadt.",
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

    /** Runs a tool body and turns failures into a tool error with a message for the person. */
    async function guarded<T>(work: () => Promise<T>) {
        try {
            return await work();
        } catch (error) {
            if (error instanceof BackendError || error instanceof OboError) {
                return toolError(error.message);
            }
            return toolError(
                "TextMate ist gerade nicht erreichbar. Bitte später erneut versuchen.",
            );
        }
    }

    const readOnly = { readOnlyHint: true, openWorldHint: false } as const;

    server.registerTool(
        "rewrite_text",
        {
            title: "Text bearbeiten",
            description: REWRITE_DESCRIPTION,
            inputSchema: {
                text: text(
                    "Der Text, der bearbeitet werden soll, unverändert.",
                ),
                action: z
                    .enum(REWRITE_ACTION_NAMES)
                    .describe("Was mit dem Text geschehen soll."),
                options: z
                    .string()
                    .optional()
                    .describe(
                        "Je nach Aktion: Länge (summarize), formal oder informal (formality), Medium (medium), Plattform (social_mediafy), Rede (character_speech), die Anweisung (custom).",
                    ),
            },
            annotations: readOnly,
            _meta: { ui: { resourceUri } },
        },
        async (args, extra) => {
            const problem = checkArguments(args);
            if (problem) {
                return toolError(problem);
            }
            return await guarded(async () => {
                const backend = await context.backend({
                    token: extra.authInfo?.token,
                    signal: extra.signal,
                });
                const result = backend
                    ? await rewriteText(args, backend)
                    : dummyRewrite(args);
                return toolResult({
                    result,
                    action: args.action,
                    action_label: REWRITE_ACTIONS[args.action].label,
                    app_url: context.appUrl,
                });
            });
        },
    );

    server.registerTool(
        "simplify_text",
        {
            title: "In Einfache Sprache umschreiben",
            description: SIMPLIFY_DESCRIPTION,
            inputSchema: {
                text: text(
                    "Der Text, der in Einfache Sprache gebracht werden soll, unverändert.",
                ),
            },
            annotations: readOnly,
            _meta: { ui: { resourceUri } },
        },
        async (args, extra) =>
            await guarded(async () => {
                const backend = await context.backend({
                    token: extra.authInfo?.token,
                    signal: extra.signal,
                });
                const simplified = backend
                    ? await simplifyText(args.text, backend)
                    : dummySimplify(args.text);
                return toolResult({
                    result: simplified.text,
                    action: "simplify",
                    action_label: simplified.converged
                        ? "In Einfache Sprache"
                        : "In Einfache Sprache (nicht überall erreicht)",
                    converged: simplified.converged,
                    language: simplified.language,
                    score_label: simplified.scoreLabel,
                    score_before: simplified.scoreBefore,
                    score_after: simplified.scoreAfter,
                    cefr_after: simplified.cefrAfter,
                    app_url: context.appUrl,
                });
            }),
    );

    server.registerTool(
        "analyze_text",
        {
            title: "Verständlichkeit messen",
            description: ANALYZE_DESCRIPTION,
            inputSchema: {
                text: text("Der Text, dessen Verständlichkeit gemessen wird."),
            },
            annotations: readOnly,
        },
        async (args, extra) =>
            await guarded(async () => {
                const backend = await context.backend({
                    token: extra.authInfo?.token,
                    signal: extra.signal,
                });
                return toolResult({
                    ...(backend
                        ? await analyzeText(args.text, backend)
                        : dummyAnalyze()),
                });
            }),
    );

    server.registerTool(
        "find_synonyms",
        {
            title: "Synonyme finden",
            description: SYNONYM_DESCRIPTION,
            inputSchema: {
                word: z.string().min(1).max(100).describe("Das Wort."),
                sentence: z
                    .string()
                    .min(1)
                    .max(2000)
                    .describe("Der ganze Satz, in dem das Wort steht."),
            },
            annotations: readOnly,
        },
        async (args, extra) =>
            await guarded(async () => {
                const backend = await context.backend({
                    token: extra.authInfo?.token,
                    signal: extra.signal,
                });
                const synonyms = backend
                    ? await findSynonyms(args.word, args.sentence, backend)
                    : ["[Dummy]"];
                return toolResult({ word: args.word, synonyms });
            }),
    );

    server.registerTool(
        "rewrite_sentence",
        {
            title: "Satz umformulieren",
            description: SENTENCE_DESCRIPTION,
            inputSchema: {
                sentence: z
                    .string()
                    .min(1)
                    .max(2000)
                    .describe("Der Satz, der umformuliert werden soll."),
                surrounding_text: z
                    .string()
                    .max(MAX_TEXT_LENGTH)
                    .optional()
                    .describe(
                        "Der Text um den Satz, damit die Varianten dazu passen. Weglassen, wenn es nur den Satz gibt.",
                    ),
            },
            annotations: readOnly,
        },
        async (args, extra) =>
            await guarded(async () => {
                const backend = await context.backend({
                    token: extra.authInfo?.token,
                    signal: extra.signal,
                });
                const options = backend
                    ? await rewriteSentence(
                          args.sentence,
                          args.surrounding_text ?? args.sentence,
                          backend,
                      )
                    : ["[Dummy]"];
                return toolResult({ sentence: args.sentence, options });
            }),
    );

    server.registerTool(
        "list_rule_documents",
        {
            title: "Regelwerke auflisten",
            description: RULE_DOCS_DESCRIPTION,
            inputSchema: {},
            annotations: readOnly,
        },
        async (_args, extra) =>
            await guarded(async () => {
                const backend = await context.backend({
                    token: extra.authInfo?.token,
                    signal: extra.signal,
                });
                const documents = backend
                    ? await listRuleDocuments(backend)
                    : dummyRuleDocuments();
                return toolResult({ documents });
            }),
    );

    server.registerTool(
        "check_text_rules",
        {
            title: "Text gegen Regelwerke prüfen",
            description: RULE_CHECK_DESCRIPTION,
            inputSchema: {
                text: text("Der Text, der geprüft werden soll."),
                documents: z
                    .array(z.string())
                    .max(MAX_RULE_DOCUMENTS)
                    .optional()
                    .describe(
                        "Ids der Regelwerke aus list_rule_documents. Weglassen, um die ersten freigegebenen zu verwenden.",
                    ),
            },
            annotations: readOnly,
        },
        async (args, extra) =>
            await guarded(async () => {
                const backend = await context.backend({
                    token: extra.authInfo?.token,
                    signal: extra.signal,
                });
                const check = backend
                    ? await checkTextRules(args.text, args.documents, backend)
                    : dummyRuleCheck();
                return toolResult({ ...check });
            }),
    );

    return server;
}
