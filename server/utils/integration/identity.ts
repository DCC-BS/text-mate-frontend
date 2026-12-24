/**
 * The Entra identity of this app for the MCP endpoint: the integration's own settings
 * (`NUXT_INTEGRATION_*`) when given, else the ones the sign-in already uses (`NUXT_AZURE_AUTH_*`
 * of the azure-auth layer). The on-behalf-of exchange runs as the same app registration as the
 * sign-in, so a deployment normally sets nothing extra.
 *
 * `azureAuth.secret` is not the client secret: it signs the session cookie.
 */
export type AppIdentity = {
    clientId: string;
    clientSecret: string;
    tenantId: string;
    apiClientId: string;
};

type Source = Partial<Record<keyof AppIdentity, unknown>> | undefined;

export function resolveIdentity(
    integration: Source,
    azureAuth: Source,
): AppIdentity {
    const pick = (key: keyof AppIdentity): string => {
        const own = integration?.[key];
        if (typeof own === "string" && own !== "") {
            return own;
        }
        const shared = azureAuth?.[key];
        return typeof shared === "string" ? shared : "";
    };
    return {
        clientId: pick("clientId"),
        clientSecret: pick("clientSecret"),
        tenantId: pick("tenantId"),
        apiClientId: pick("apiClientId"),
    };
}

/** Reads both config blocks of the request's runtime config (azure-auth is absent without that layer). */
export function identityOf(event: Parameters<typeof useRuntimeConfig>[0]) {
    const config = useRuntimeConfig(event) as {
        integration?: Source;
        azureAuth?: Source;
    };
    return resolveIdentity(config.integration, config.azureAuth);
}
