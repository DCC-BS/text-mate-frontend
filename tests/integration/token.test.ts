import { describe, expect, it } from "vitest";
import {
    bearerOf,
    tokenFingerprint,
    tokenMismatch,
    unverifiedClaims,
} from "../../server/utils/integration/token";

function jwt(claims: object): string {
    const part = (value: object) =>
        Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${part({ alg: "RS256" })}.${part(claims)}.signature`;
}

const expected = { clientId: "frontend-id", tenantId: "tenant-id", now: 1000 };

describe("bearerOf", () => {
    it("takes the token of a Bearer header", () => {
        expect(bearerOf("Bearer abc.def")).toBe("abc.def");
        expect(bearerOf("bearer   abc")).toBe("abc");
    });

    it("returns undefined for anything else", () => {
        expect(bearerOf(undefined)).toBeUndefined();
        expect(bearerOf("")).toBeUndefined();
        expect(bearerOf("Basic abc")).toBeUndefined();
        expect(bearerOf("Bearer a b")).toBeUndefined();
    });
});

describe("unverifiedClaims", () => {
    it("reads the payload of a JWT", () => {
        expect(unverifiedClaims(jwt({ aud: "x" }))).toEqual({ aud: "x" });
    });

    it("returns undefined for a string that is no JWT", () => {
        expect(unverifiedClaims("not-a-jwt")).toBeUndefined();
        expect(unverifiedClaims("a.!!!.c")).toBeUndefined();
        expect(unverifiedClaims(`a.${Buffer.from("42").toString("base64url")}.c`)).toBeUndefined();
    });
});

describe("tokenMismatch", () => {
    const good = { aud: "frontend-id", tid: "tenant-id", exp: 2000 };

    it("accepts a token for this app, tenant and time", () => {
        expect(tokenMismatch(jwt(good), expected)).toBeUndefined();
        expect(
            tokenMismatch(jwt({ ...good, aud: "api://frontend-id" }), expected),
        ).toBeUndefined();
    });

    it("rejects another audience, tenant, an expired or a broken token", () => {
        expect(tokenMismatch(jwt({ ...good, aud: "other" }), expected)).toMatch(
            /andere Anwendung/,
        );
        expect(tokenMismatch(jwt({ ...good, tid: "other" }), expected)).toMatch(
            /anderen Verzeichnis/,
        );
        expect(tokenMismatch(jwt({ ...good, exp: 999 }), expected)).toMatch(
            /abgelaufen/,
        );
        expect(tokenMismatch("nope", expected)).toMatch(/kein gültiges/);
    });

    it("skips the tenant check when none is configured", () => {
        expect(
            tokenMismatch(jwt({ ...good, tid: "other" }), {
                ...expected,
                tenantId: "",
            }),
        ).toBeUndefined();
    });
});

describe("tokenFingerprint", () => {
    it("is stable and does not contain the token", () => {
        expect(tokenFingerprint("secret")).toBe(tokenFingerprint("secret"));
        expect(tokenFingerprint("secret")).not.toContain("secret");
    });
});
