import { type BackendContext, BackendError, callBackend } from "./backend";

type ActionSpec = {
    label: string;
    options?: readonly string[];
    /** True when the action cannot run without one of `options`. */
    optionRequired?: boolean;
};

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
        optionRequired: true,
    },
    medium: {
        label: "Als Medium aufbereitet",
        options: ["email", "official_letter", "presentation", "report"],
        optionRequired: true,
    },
    social_mediafy: {
        label: "Als Social-Media-Beitrag",
        options: ["bluesky", "instagram", "linkedin"],
        optionRequired: true,
    },
    character_speech: {
        label: "In Rede umgewandelt",
        options: ["direct_speech", "indirect_speech"],
        optionRequired: true,
    },
    custom: { label: "Nach Vorgabe überarbeitet" },
} as const satisfies Record<string, ActionSpec>;

export type RewriteAction = keyof typeof REWRITE_ACTIONS;

export const REWRITE_ACTION_NAMES = Object.keys(REWRITE_ACTIONS) as [
    RewriteAction,
    ...RewriteAction[],
];

export type RewriteArguments = {
    action: RewriteAction;
    text: string;
    /** summarize: length; formality, medium, social_mediafy, character_speech: a value of the list; custom: the instruction. */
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
    if (spec.optionRequired && !args.options?.trim()) {
        return `Für «${args.action}» fehlt «options». Mögliche Werte: ${spec.options?.join(", ")}.`;
    }
    return undefined;
}

/** Runs one quick action on the backend with the user's token and returns the whole result. */
export async function rewriteText(
    args: RewriteArguments,
    context: BackendContext,
): Promise<string> {
    const response = await callBackend(
        "/quick-action",
        {
            action: args.action,
            text: args.text,
            options: args.options?.trim() ?? "",
        },
        context,
    );
    const result = (await response.text()).trim();
    if (!result) {
        throw new BackendError(
            "TextMate hat kein Ergebnis geliefert. Bitte später erneut versuchen.",
        );
    }
    return result;
}

/** Stand-in result of dummy mode (CI and local development, no backend). */
export function dummyRewrite(args: RewriteArguments): string {
    return `[Dummy] ${args.action}: ${args.text}`;
}
