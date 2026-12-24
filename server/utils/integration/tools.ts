import {
    type BackendContext,
    BackendError,
    backendJson,
    callBackend,
    readJsonLines,
} from "./backend";

/** Longest text one call handles; longer documents belong in the app itself. */
export const MAX_TEXT_LENGTH = 20_000;

// ── simplify (Einfache Sprache) ────────────────────────────────────────────

export type SimplifyResult = {
    text: string;
    /** True when every part reached the target readability. */
    converged: boolean;
    language: string | null;
    scoreLabel: string | null;
    scoreBefore: number | null;
    scoreAfter: number | null;
    cefrAfter: string | null;
    /** Parts the backend could not rewrite; the text is then only partly simplified. */
    rewriteFailures: number;
};

const asNumber = (value: unknown): number | null =>
    typeof value === "number" ? value : null;
const asString = (value: unknown): string | null =>
    typeof value === "string" ? value : null;

/**
 * Runs the simplification loop and returns its final result. The backend streams progress
 * events for a loop that can take minutes; only the closing `done` event matters here.
 */
export async function simplifyText(
    text: string,
    context: BackendContext,
): Promise<SimplifyResult> {
    const response = await callBackend("/simplify", { text }, context);
    const done = (await readJsonLines(response)).findLast(
        (event) => event.event === "done",
    );
    if (!done || typeof done.text !== "string") {
        throw new BackendError(
            "TextMate hat den Text nicht vereinfacht. Bitte später erneut versuchen.",
        );
    }
    // A broken run sends the original back, marked as failed: do not present that as a result.
    if (
        Number(done.rewrite_failures ?? 0) > 0 &&
        done.text.trim() === text.trim()
    ) {
        throw new BackendError(
            "Der Text konnte nicht in Einfache Sprache gebracht werden. Bitte später erneut versuchen.",
        );
    }
    return {
        text: done.text.trim(),
        converged: done.converged !== false,
        language: asString(done.language),
        scoreLabel: asString(done.score_label),
        scoreBefore: asNumber(done.score_before),
        scoreAfter: asNumber(done.score_after),
        cefrAfter: asString(done.cefr_after),
        rewriteFailures: Number(done.rewrite_failures ?? 0) || 0,
    };
}

export function dummySimplify(text: string): SimplifyResult {
    return {
        text: `[Dummy] simplify: ${text}`,
        converged: true,
        language: "de",
        scoreLabel: "ZIX",
        scoreBefore: 2,
        scoreAfter: 7,
        cefrAfter: "A2",
        rewriteFailures: 0,
    };
}

// ── readability ────────────────────────────────────────────────────────────

export type TextAnalysis = {
    language: string | null;
    score: number | null;
    score_label: string | null;
    band: string | null;
    cefr_level: string | null;
};

export async function analyzeText(
    text: string,
    context: BackendContext,
): Promise<TextAnalysis> {
    const result = await backendJson<Record<string, unknown>>(
        "/text-analysis",
        { text },
        context,
    );
    return {
        language: asString(result.language),
        score: asNumber(result.score),
        score_label: asString(result.score_label),
        band: asString(result.band),
        cefr_level: asString(result.cefr_level),
    };
}

export function dummyAnalyze(): TextAnalysis {
    return {
        language: "de",
        score: 3.2,
        score_label: "ZIX",
        band: "ok",
        cefr_level: "B1",
    };
}

// ── words and sentences ────────────────────────────────────────────────────

export async function findSynonyms(
    word: string,
    sentence: string,
    context: BackendContext,
): Promise<string[]> {
    const result = await backendJson<{ synonyms?: unknown }>(
        "/word-synonym",
        { word, context: sentence },
        context,
    );
    return Array.isArray(result.synonyms)
        ? result.synonyms.filter((s): s is string => typeof s === "string")
        : [];
}

export async function rewriteSentence(
    sentence: string,
    surrounding: string,
    context: BackendContext,
): Promise<string[]> {
    const result = await backendJson<{ options?: unknown }>(
        "/sentence-rewrite",
        { sentence, context: surrounding },
        context,
    );
    return Array.isArray(result.options)
        ? result.options.filter((s): s is string => typeof s === "string")
        : [];
}

// ── advisor (rule documents) ───────────────────────────────────────────────

export type RuleDocument = {
    id: string;
    title: string;
    description: string;
};

export type RuleViolation = {
    rule: string;
    quote: string;
    reason: string;
    proposal: string;
    document: string;
    page: number | null;
};

export type RuleCheck = {
    documents: string[];
    violations: RuleViolation[];
    rules_checked: number;
    rules_total: number;
};

/** The most violations one call returns: the model and the person read all of them. */
export const MAX_VIOLATIONS = 30;
/** The backend checks at most this many documents per call. */
export const MAX_RULE_DOCUMENTS = 5;

export async function listRuleDocuments(
    context: BackendContext,
): Promise<RuleDocument[]> {
    const docs = await backendJson<Record<string, unknown>[]>(
        "/advisor/docs",
        undefined,
        context,
    );
    return docs.map((doc) => ({
        id: String(doc.id ?? ""),
        title: String(doc.title ?? ""),
        description: String(doc.description ?? ""),
    }));
}

/**
 * Checks a text against rule documents (style guides) and returns the violations, each with the
 * quoted passage, the rule, why it is a violation and a proposal. Without `documents`, the first
 * documents the user may use are taken.
 */
export async function checkTextRules(
    text: string,
    documents: string[] | undefined,
    context: BackendContext,
): Promise<RuleCheck> {
    let docs = documents?.length ? documents : undefined;
    if (!docs) {
        docs = (await listRuleDocuments(context))
            .map((doc) => doc.id)
            .slice(0, MAX_RULE_DOCUMENTS);
    }
    if (docs.length === 0) {
        throw new BackendError(
            "Für diese Person sind keine Regelwerke freigegeben.",
        );
    }

    const response = await callBackend(
        "/advisor/validate",
        { text, docs },
        context,
    );
    const seen = new Set<string>();
    const violations: RuleViolation[] = [];
    let checked = 0;
    let total = 0;
    for (const batch of await readJsonLines(response)) {
        checked = Math.max(checked, Number(batch.checked ?? 0));
        total = Math.max(total, Number(batch.total ?? 0));
        for (const v of (batch.violations as Record<string, unknown>[]) ?? []) {
            // Two documents may name the same rule and quote with different proposals: keep both.
            // Serialised, so a "|" inside a field cannot make two different violations look alike.
            const key = JSON.stringify([
                v.collection,
                v.file_name,
                v.rule_name,
                v.source,
            ]);
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            violations.push({
                rule: String(v.rule_name ?? ""),
                quote: String(v.source ?? ""),
                reason: String(v.reason ?? ""),
                proposal: String(v.proposal ?? ""),
                document: String(v.file_name ?? ""),
                page: asNumber(v.page_number),
            });
        }
    }
    return {
        documents: docs,
        violations: violations.slice(0, MAX_VIOLATIONS),
        rules_checked: checked,
        rules_total: total,
    };
}

export function dummyRuleDocuments(): RuleDocument[] {
    return [
        {
            id: "dummy",
            title: "Dummy-Leitfaden",
            description: "Nur im Dummy-Modus",
        },
    ];
}

export function dummyRuleCheck(): RuleCheck {
    return {
        documents: ["dummy"],
        violations: [
            {
                rule: "Dummy-Regel",
                quote: "Beispiel",
                reason: "Nur im Dummy-Modus",
                proposal: "Beispiel (besser)",
                document: "dummy.pdf",
                page: 1,
            },
        ],
        rules_checked: 1,
        rules_total: 1,
    };
}
