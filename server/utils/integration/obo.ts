import { tokenFingerprint } from "./token";

export type OboConfig = {
    clientId: string;
    clientSecret: string;
    tenantId: string;
    /** App registration of the backend: the token that comes back is meant for it. */
    apiClientId: string;
    apiScope: string;
    /** Token service base URL, `https://login.microsoftonline.com` unless a test replaces it. */
    authority: string;
};

/** The exchange failed in a way the caller can act on (`reason`), or Entra was unreachable. */
export class OboError extends Error {
    constructor(
        message: string,
        readonly reason: "consent" | "rejected" | "unavailable",
    ) {
        super(message);
        this.name = "OboError";
    }
}

type CacheEntry = { token: string; expiresAt: number };

const CACHE_LIMIT = 200;
/** A token is replaced this long before it expires, so a call never starts with a dying one. */
const EXPIRY_MARGIN_MS = 60_000;
const cache = new Map<string, CacheEntry>();

/** For tests. */
export function clearOboCache(): void {
    cache.clear();
}

type TokenResponse = {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
};

/**
 * Exchanges the caller's access token (audience: this frontend) for one the backend
 * accepts, on behalf of the same user (OAuth 2.0 OBO, jwt-bearer grant). Entra checks
 * the assertion, so a forged or foreign token fails here. Results are cached per
 * assertion until shortly before they expire: one chat message makes a few calls.
 */
export async function exchangeOnBehalfOf(
    assertion: string,
    config: OboConfig,
    options: { now?: number; signal?: AbortSignal } = {},
): Promise<string> {
    const now = options.now ?? Date.now();
    const key = `${tokenFingerprint(assertion)}:${config.apiClientId}`;
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now) {
        return hit.token;
    }

    const url = `${config.authority.replace(/\/+$/, "")}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        client_id: config.clientId,
        client_secret: config.clientSecret,
        assertion,
        scope: `api://${config.apiClientId}/${config.apiScope}`,
        requested_token_use: "on_behalf_of",
    });

    let response: Response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body,
            signal: options.signal,
        });
    } catch {
        throw new OboError(
            "Die Anmeldung ist nicht erreichbar.",
            "unavailable",
        );
    }

    const data = (await response.json().catch(() => ({}))) as TokenResponse;
    if (!response.ok || !data.access_token) {
        // consent_required / interaction_required: an admin has to consent, or the user
        // has to sign in again (MFA, conditional access). Retrying will not help.
        const needsUser =
            data.error === "invalid_grant" ||
            data.error === "interaction_required" ||
            data.error === "consent_required";
        if (response.status >= 500) {
            throw new OboError(
                "Die Anmeldung ist nicht erreichbar.",
                "unavailable",
            );
        }
        throw new OboError(
            needsUser
                ? "TextMate darf in Ihrem Namen nicht zugreifen: Bitte neu anmelden oder die Zustimmung durch die Administration erteilen lassen."
                : "Die Anmeldung wurde abgelehnt.",
            needsUser ? "consent" : "rejected",
        );
    }

    const lifetimeMs = (data.expires_in ?? 300) * 1000;
    if (cache.size >= CACHE_LIMIT) {
        // Oldest first: a Map iterates in insertion order.
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) {
            cache.delete(oldest);
        }
    }
    cache.set(key, {
        token: data.access_token,
        expiresAt: now + lifetimeMs - EXPIRY_MARGIN_MS,
    });
    return data.access_token;
}
