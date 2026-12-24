import { describe, expect, it } from "vitest";
import { resolveIdentity } from "../../server/utils/integration/identity";

const azureAuth = {
    clientId: "sign-in-app",
    clientSecret: "client-secret",
    tenantId: "tenant",
    apiClientId: "backend-app",
    secret: "session-signing-key",
};

describe("resolveIdentity", () => {
    it("falls back to the sign-in's registration", () => {
        expect(resolveIdentity({ clientId: "" }, azureAuth)).toEqual({
            clientId: "sign-in-app",
            clientSecret: "client-secret",
            tenantId: "tenant",
            apiClientId: "backend-app",
        });
    });

    it("lets the integration's own values win, field by field", () => {
        const identity = resolveIdentity(
            { clientId: "other-app", tenantId: "other-tenant" },
            azureAuth,
        );
        expect(identity.clientId).toBe("other-app");
        expect(identity.tenantId).toBe("other-tenant");
        expect(identity.clientSecret).toBe("client-secret");
    });

    it("never takes the session signing key for the client secret", () => {
        const identity = resolveIdentity({}, { secret: "session-signing-key" });
        expect(identity.clientSecret).toBe("");
    });

    it("is empty without either source (no azure-auth layer)", () => {
        expect(resolveIdentity(undefined, undefined)).toEqual({
            clientId: "",
            clientSecret: "",
            tenantId: "",
            apiClientId: "",
        });
    });
});
