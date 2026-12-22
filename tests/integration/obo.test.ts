import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    clearOboCache,
    exchangeOnBehalfOf,
    OboError,
    type OboConfig,
} from "../../server/utils/integration/obo";

const config: OboConfig = {
    clientId: "frontend-id",
    clientSecret: "s3cret",
    tenantId: "tenant-id",
    apiClientId: "backend-id",
    apiScope: "user_impersonation",
    authority: "https://login.example.test/",
};

function respond(status: number, body: object) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

const fetchMock = vi.fn();

beforeEach(() => {
    clearOboCache();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("exchangeOnBehalfOf", () => {
    it("posts the jwt-bearer grant for the backend scope", async () => {
        fetchMock.mockImplementation(async () => respond(200, { access_token: "backend-token", expires_in: 3600 }));

        const token = await exchangeOnBehalfOf("user-token", config);

        expect(token).toBe("backend-token");
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(
            "https://login.example.test/tenant-id/oauth2/v2.0/token",
        );
        const body = new URLSearchParams(String(init.body));
        expect(Object.fromEntries(body)).toEqual({
            grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            client_id: "frontend-id",
            client_secret: "s3cret",
            assertion: "user-token",
            scope: "api://backend-id/user_impersonation",
            requested_token_use: "on_behalf_of",
        });
    });

    it("serves a repeated exchange from the cache until it nears expiry", async () => {
        fetchMock.mockImplementation(async () => respond(200, { access_token: "backend-token", expires_in: 3600 }));
        await exchangeOnBehalfOf("user-token", config, { now: 0 });
        await exchangeOnBehalfOf("user-token", config, { now: 3_000_000 });
        expect(fetchMock).toHaveBeenCalledTimes(1);

        await exchangeOnBehalfOf("user-token", config, { now: 3_600_000 });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("keeps users apart: another assertion is another exchange", async () => {
        fetchMock.mockImplementation(async () => respond(200, { access_token: "t", expires_in: 3600 }));
        await exchangeOnBehalfOf("user-a", config);
        await exchangeOnBehalfOf("user-b", config);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("explains a missing consent or sign-in without leaking Entra's text", async () => {
        fetchMock.mockResolvedValue(
            respond(400, {
                error: "invalid_grant",
                error_description: "AADSTS65001: consent for tenant xyz",
            }),
        );
        const error = await exchangeOnBehalfOf("user-token", config).catch(
            (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(OboError);
        expect((error as OboError).reason).toBe("consent");
        expect((error as OboError).message).not.toMatch(/AADSTS|xyz/);
    });

    it("treats any other 4xx as rejected, 5xx and network errors as unavailable", async () => {
        fetchMock.mockResolvedValueOnce(
            respond(401, { error: "invalid_client" }),
        );
        await expect(exchangeOnBehalfOf("a", config)).rejects.toMatchObject({
            reason: "rejected",
        });

        fetchMock.mockResolvedValueOnce(respond(503, {}));
        await expect(exchangeOnBehalfOf("b", config)).rejects.toMatchObject({
            reason: "unavailable",
        });

        fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
        await expect(exchangeOnBehalfOf("c", config)).rejects.toMatchObject({
            reason: "unavailable",
        });
    });

    it("does not cache a failure", async () => {
        fetchMock.mockResolvedValueOnce(respond(503, {}));
        await expect(exchangeOnBehalfOf("a", config)).rejects.toBeInstanceOf(
            OboError,
        );
        fetchMock.mockResolvedValueOnce(
            respond(200, { access_token: "ok", expires_in: 3600 }),
        );
        await expect(exchangeOnBehalfOf("a", config)).resolves.toBe("ok");
    });
});
