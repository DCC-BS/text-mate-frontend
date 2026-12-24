import { identityOf } from "../../utils/integration/identity";
import { createIntegrationServer } from "../../utils/integration/server";

/**
 * MCP endpoint through which an AI assistant such as Open WebUI uses TextMate on behalf of
 * the signed-in user (layer app-integration). The caller sends the user's Entra access token
 * (audience: this app's registration); a tool call exchanges it for one the backend accepts
 * (OBO), so the backend sees the same user as in the browser.
 *
 * Off (404) until `NUXT_INTEGRATION_ENABLED=true`, or in dummy mode, where any bearer is
 * accepted and no backend is called. The app registration is the one of the sign-in
 * (`NUXT_AZURE_AUTH_*`) unless `NUXT_INTEGRATION_*` names another.
 */
export default defineMcpEndpoint({
    enabled: (event) =>
        Boolean(useRuntimeConfig(event).public.useDummyData) ||
        Boolean(integrationSettings(event).enabled),
    async authenticate(event) {
        const settings = integrationSettings(event);
        const identity = identityOf(event);
        if (useRuntimeConfig(event).public.useDummyData) {
            const token = bearerOf(getHeader(event, "authorization"));
            if (!token) {
                setResponseHeader(event, "WWW-Authenticate", "Bearer");
                throw createError({
                    statusCode: 401,
                    statusMessage: "Unauthorized",
                });
            }
            return { token, clientId: "dummy", scopes: [] };
        }
        return await requireEntraToken(event, {
            clientId: identity.clientId,
            tenantId: identity.tenantId,
            authority: settings.authority,
        });
    },
    createServer(event) {
        const config = useRuntimeConfig(event);
        const dummy = Boolean(config.public.useDummyData);
        return createIntegrationServer({
            appUrl: appUrlOf(event),
            async backend(extra) {
                if (dummy) {
                    return undefined;
                }
                const token = await exchangeOnBehalfOf(
                    extra.token ?? "",
                    { ...oboConfigOf(event, "TextMate"), ...identityOf(event) },
                    { signal: extra.signal },
                );
                return {
                    apiUrl: String(config.apiUrl),
                    token,
                    signal: extra.signal,
                };
            },
        });
    },
});
