import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
    exchangeOnBehalfOf,
    type OboConfig,
} from "../../utils/integration/obo";
import { dummyRewrite, rewriteText } from "../../utils/integration/rewrite";
import { createIntegrationServer } from "../../utils/integration/server";
import { bearerOf, tokenMismatch } from "../../utils/integration/token";

/**
 * MCP endpoint (Streamable HTTP, stateless) through which an AI assistant such as Open
 * WebUI uses TextMate on behalf of the signed-in user. The caller sends the user's Entra
 * access token (audience: this app's registration); a tool call exchanges it for one the
 * backend accepts (OBO), so the backend sees the same user as in the browser.
 *
 * Off (404) until `NUXT_INTEGRATION_CLIENT_ID` is set, or in dummy mode, where any bearer
 * is accepted and no backend is called.
 */
export default defineEventHandler(async (event) => {
    const config = useRuntimeConfig(event);
    const settings = config.integration;
    const dummy = Boolean(config.public.useDummyData);

    if (!dummy && !settings.clientId) {
        throw createError({ statusCode: 404, statusMessage: "Not Found" });
    }

    const token = bearerOf(getHeader(event, "authorization"));
    if (!token) {
        setResponseHeader(event, "WWW-Authenticate", "Bearer");
        throw createError({ statusCode: 401, statusMessage: "Unauthorized" });
    }
    // A fast, readable "wrong token"; the signature is checked by Entra at the exchange.
    if (!dummy) {
        const mismatch = tokenMismatch(token, {
            clientId: settings.clientId,
            tenantId: settings.tenantId,
        });
        if (mismatch) {
            setResponseHeader(
                event,
                "WWW-Authenticate",
                'Bearer error="invalid_token"',
            );
            throw createError({
                statusCode: 401,
                statusMessage: "Unauthorized",
                message: mismatch,
            });
        }
    }

    // Stateless: there is no session to resume or to close.
    if (event.method !== "POST") {
        setResponseHeader(event, "Allow", "POST");
        throw createError({
            statusCode: 405,
            statusMessage: "Method Not Allowed",
        });
    }

    const oboConfig: OboConfig = {
        clientId: settings.clientId,
        clientSecret: settings.clientSecret,
        tenantId: settings.tenantId,
        apiClientId: settings.apiClientId,
        apiScope: settings.apiScope || "user_impersonation",
        authority: settings.authority || "https://login.microsoftonline.com",
    };

    const server = createIntegrationServer({
        appUrl: settings.appUrl || getRequestURL(event).origin,
        async rewrite(args, extra) {
            if (dummy) {
                return dummyRewrite(args);
            }
            const backendToken = await exchangeOnBehalfOf(
                extra.token ?? token,
                oboConfig,
                { signal: extra.signal },
            );
            return await rewriteText(args, {
                apiUrl: String(config.apiUrl),
                token: backendToken,
                signal: extra.signal,
            });
        },
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
    });
    await server.connect(transport);

    try {
        return await transport.handleRequest(toWebRequest(event), {
            authInfo: { token, clientId: settings.clientId, scopes: [] },
        });
    } finally {
        // handleRequest resolves with the whole JSON response: nothing streams past here.
        await transport.close();
        await server.close();
    }
});
