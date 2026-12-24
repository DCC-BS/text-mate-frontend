/** Longest text a link may prefill; a longer one is cut, as a URL is no place for a document. */
export const DEEP_LINK_MAX_TEXT_LENGTH = 10_000;

export type DeepLink = {
    text: string;
};

type Query = Record<string, unknown>;

/**
 * Reads `?text=…` (a link from another app or from an AI assistant that opens TextMate
 * with a text). Returns undefined when the query carries nothing usable.
 */
export function parseDeepLink(query: Query): DeepLink | undefined {
    const first = Array.isArray(query.text) ? query.text[0] : query.text;
    if (typeof first !== "string" || first.trim() === "") {
        return undefined;
    }
    return { text: first.slice(0, DEEP_LINK_MAX_TEXT_LENGTH) };
}
