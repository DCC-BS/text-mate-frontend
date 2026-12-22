type ActionSpec = { label: string; options?: readonly string[] };

/** What the integration offers, with the label the card shows and what `options` may be. */
export const REWRITE_ACTIONS = {
    proofread: { label: "Korrigiert" },
    summarize: {
        label: "Zusammengefasst",
        options: [
            "sentence",
            "three_sentence",
            "paragraph",
            "page",
            "management_summary",
        ],
    },
    bullet_points: { label: "Als Stichpunkte" },
    condense: { label: "Gekürzt" },
    formality: {
        label: "Formalität angepasst",
        options: ["formal", "informal"],
    },
    custom: { label: "Nach Vorgabe überarbeitet" },
} as const satisfies Record<string, ActionSpec>;

export type RewriteAction = keyof typeof REWRITE_ACTIONS;

export const REWRITE_ACTION_NAMES = Object.keys(REWRITE_ACTIONS) as [
    RewriteAction,
    ...RewriteAction[],
];

/** Client id the backend logs usage under: the integration has no browser to take one from. */
const INTEGRATION_CLIENT_ID = "mcp-integration";

/** The backend refused or failed; `message` is German and meant for the person. */
export class RewriteFailedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "RewriteFailedError";
    }
}

export type RewriteArguments = {
    action: RewriteAction;
    text: string;
    /** summarize: length; formality: formal | informal; custom: the instruction. */
    options?: string;
};

/**
 * The problem with the arguments in German, or undefined when they are fine. Checked
 * before the call so a model that picked a wrong option gets a message it can act on.
 */
export function checkArguments(args: RewriteArguments): string | undefined {
    const spec: ActionSpec = REWRITE_ACTIONS[args.action];
    if (args.action === "custom" && !args.options?.trim()) {
        return "Für «custom» fehlt die Anweisung in «options», z. B. «in einem freundlicheren Ton».";
    }
    if (
        spec.options &&
        args.options &&
        !spec.options.includes(args.options.trim())
    ) {
        return `«${args.options}» passt nicht zu «${args.action}». Mögliche Werte: ${spec.options.join(", ")}.`;
    }
    if (args.action === "formality" && !args.options) {
        return "Für «formality» fehlt «options»: formal oder informal.";
    }
    return undefined;
}

/** Runs one quick action on the backend with the user's token and returns the whole result. */
export async function rewriteText(
    args: RewriteArguments,
    context: { apiUrl: string; token: string; signal?: AbortSignal },
): Promise<string> {
    const response = await fetch(`${context.apiUrl}/quick-action`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${context.token}`,
            "X-Client-Id": INTEGRATION_CLIENT_ID,
        },
        body: JSON.stringify({
            action: args.action,
            text: args.text,
            options: args.options?.trim() ?? "",
        }),
        signal: context.signal,
    });

    if (response.status === 401 || response.status === 403) {
        throw new RewriteFailedError(
            "TextMate hat den Zugriff abgelehnt. Bitte neu anmelden.",
        );
    }
    if (!response.ok) {
        throw new RewriteFailedError(
            "TextMate konnte den Text nicht bearbeiten. Bitte später erneut versuchen.",
        );
    }

    const result = (await response.text()).trim();
    if (!result) {
        throw new RewriteFailedError(
            "TextMate hat kein Ergebnis geliefert. Bitte später erneut versuchen.",
        );
    }
    return result;
}

/** Stand-in result of dummy mode (CI and local development, no backend). */
export function dummyRewrite(args: RewriteArguments): string {
    return `[Dummy] ${args.action}: ${args.text}`;
}
