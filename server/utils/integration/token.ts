import { createHash } from "node:crypto";

export type Claims = {
    aud?: string;
    tid?: string;
    exp?: number;
};

/** The bearer token of an `Authorization` header, or undefined. */
export function bearerOf(
    authorization: string | null | undefined,
): string | undefined {
    const match = /^Bearer\s+(\S+)$/i.exec((authorization ?? "").trim());
    return match?.[1];
}

/**
 * The claims of a JWT, read WITHOUT checking the signature. Only for failing fast
 * with a clear message: Entra checks the token for real when it is exchanged, and
 * nothing is trusted because of what this returns.
 */
export function unverifiedClaims(token: string): Claims | undefined {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) {
        return undefined;
    }
    try {
        const claims: unknown = JSON.parse(
            Buffer.from(parts[1], "base64url").toString("utf8"),
        );
        return typeof claims === "object" && claims !== null
            ? (claims as Claims)
            : undefined;
    } catch {
        return undefined;
    }
}

export type TokenExpectation = {
    clientId: string;
    tenantId: string;
    /** Seconds since the epoch; a parameter so tests need no fake clock. */
    now?: number;
};

/** Why the token is not meant for this app, in a form for a log or an error; undefined when it fits. */
export function tokenMismatch(
    token: string,
    expected: TokenExpectation,
): string | undefined {
    const claims = unverifiedClaims(token);
    if (!claims) {
        return "kein gültiges Token";
    }
    const audiences = [expected.clientId, `api://${expected.clientId}`];
    if (!claims.aud || !audiences.includes(claims.aud)) {
        return "das Token ist für eine andere Anwendung ausgestellt";
    }
    if (expected.tenantId && claims.tid !== expected.tenantId) {
        return "das Token stammt aus einem anderen Verzeichnis";
    }
    const now = expected.now ?? Math.floor(Date.now() / 1000);
    if (typeof claims.exp === "number" && claims.exp <= now) {
        return "das Token ist abgelaufen";
    }
    return undefined;
}

/** Cache key for a token: the token itself never sits in a map key or a log line. */
export function tokenFingerprint(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}
