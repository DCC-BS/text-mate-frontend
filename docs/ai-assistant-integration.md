# AI assistant integration

TextMate can be used from an AI assistant such as Bebbi Bot (Open WebUI): the assistant calls
a tool, TextMate edits the text as the signed-in user, and the chat shows the result as a card
with **Kopieren** and **In TextMate öffnen**. The interface is plain MCP (Model Context Protocol,
Streamable HTTP) with MCP Apps for the card, so any host that speaks it works.

## Contract

|          |                                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Endpoint | `POST /api/integration/mcp` (stateless; `GET` returns 405)                                                                                  |
| Auth     | `Authorization: Bearer <user's Entra access token for this app>`                                                                            |
| Off when | `NUXT_INTEGRATION_ENABLED` is not `true` (404). In dummy mode (`DUMMY=true`) any bearer is accepted and no backend is called.               |
| Tools    | `rewrite_text`, `simplify_text`, `analyze_text`, `find_synonyms`, `rewrite_sentence`, `list_rule_documents`, `check_text_rules` (see below) |
| Card     | `ui://textmate/text-card` (`text/html;profile=mcp-app`, no network access)                                                                  |
| Result   | `structuredContent`: `result`, `action`, `action_label`, `app_url`; the text block repeats it as JSON                                       |

## Tools

| Tool                                            | What it does                                                                                                                                                                                                                            | Backend route                                                               | Card      |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------- |
| `rewrite_text(text, action, options?)`          | Edits a text, see the actions below                                                                                                                                                                                                     | `POST /quick-action`                                                        | text card |
| `simplify_text(text)`                           | Rewrites into Einfache Sprache and measures the readability before and after (`converged` is false when not every part reached the target; `rewrite_failures` and a `warning` say that a part could not be rewritten). Can take minutes | `POST /simplify` (JSON Lines, only the closing event is used)               | text card |
| `analyze_text(text)`                            | Readability: score and label (ZIX for German), band `easy`/`ok`/`hard`, CEFR level, language                                                                                                                                            | `POST /text-analysis`                                                       | none      |
| `find_synonyms(word, sentence)`                 | Synonyms of a word in its sentence                                                                                                                                                                                                      | `POST /word-synonym`                                                        | none      |
| `rewrite_sentence(sentence, surrounding_text?)` | Variants of one sentence                                                                                                                                                                                                                | `POST /sentence-rewrite`                                                    | none      |
| `list_rule_documents()`                         | The rule documents (style guides) the user may check against                                                                                                                                                                            | `GET /advisor/docs`                                                         | none      |
| `check_text_rules(text, documents?)`            | Violations of those rules with quote, rule, reason, proposal, document and page; up to 30. Without `documents` the first five allowed ones are used. Often takes half a minute or more                                                  | `POST /advisor/validate` (JSON Lines, batches are merged and de-duplicated) | none      |

Tools without a card return their data as structured content; the model words the answer. Every call goes to the
backend with the user's exchanged token, so rule documents and usage tracking see the same person as in the browser.
Text tools take up to 20 000 characters.

### Actions of `rewrite_text`

`action` is `proofread`, `summarize` (`options`: `sentence`, `three_sentence`, `paragraph`, `page`,
`management_summary`), `bullet_points`, `condense`, `formality` (`options`: `formal`, `informal`), `medium`
(`options`: `email`, `official_letter`, `presentation`, `report`; e-mails and letters are signed with the user's name),
`social_mediafy` (`options`: `bluesky`, `instagram`, `linkedin`), `character_speech` (`options`: `direct_speech`,
`indirect_speech`) or `custom` (`options` is the instruction). Wrong or missing options come back as a tool error that
names the fix, so the model can retry.

| Status | Meaning                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| 401    | No bearer token, or a token for another app, another tenant or an expired one (`WWW-Authenticate: Bearer`) |
| 404    | Integration not configured                                                                                 |
| 405    | Not `POST`                                                                                                 |

Problems after the token passed (consent missing, backend down) are tool errors in German, not HTTP
errors, so the assistant can tell the person.

## How the user's identity reaches the backend

```
Open WebUI ──(user's token, audience: this app)──▶ POST /api/integration/mcp
                                                    │ tools/call: on-behalf-of exchange with Entra
                                                    ▼
                                      token for the backend (scope user_impersonation)
                                                    │
                                                    ▼
                                        backend POST /quick-action  (same user as in the browser)
```

The endpoint accepts a token only if it names this app as audience, comes from the configured
tenant, has not expired and carries Entra's signature (checked against the tenant's published keys),
and answers 401 with a readable reason otherwise (503 if the keys cannot be fetched). Entra checks the
token once more when it is exchanged. The exchanged token is cached per user until a minute before it
expires. Tokens are never logged.

The endpoint, the token checks, the exchange and the card shell come from the `app-integration` layer
of DCC-BS/nuxt-layers; this app only holds the tool and its texts.

## Entra setup

Three app registrations take part: the **backend** (`AZURE_CLIENT_ID`), this **frontend**
(`NUXT_AZURE_AUTH_CLIENT_ID`) and the assistant's **login app** (Open WebUI's).

1. **Frontend app, expose an API.** Application ID URI `api://<frontend-client-id>`, a delegated
   scope `access_as_user`, and `accessTokenAcceptedVersion` = 2 in the manifest. Under
   _Authorized client applications_ add the login app's client ID with that scope (no consent prompt).
2. **Frontend app, backend permission.** It already holds `user_impersonation` of the backend app for
   the browser login; the exchange needs the same permission with **admin consent for the tenant**.
3. **Login app, permission.** Add the delegated `api://<frontend-client-id>/access_as_user`, grant admin consent.
4. **Assistant, login scope and tool server.** The login must request that scope (for Open WebUI
   `MICROSOFT_OAUTH_SCOPE="openid email profile api://<frontend-client-id>/access_as_user"`), and the
   tool server uses `auth_type: system_oauth`, which sends the login's access token on every call.
5. The backend needs no change.

A token has one audience: with this scope the assistant's login token is for TextMate. Open WebUI
reads only ID-token claims at login, so this works; with a second app behind the same login, use one
shared API registration instead of one per app.

## Settings

| Variable                         | Meaning                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `NUXT_INTEGRATION_ENABLED`       | `true` switches the endpoint on. The only variable a deployment with the sign-in set up needs.                        |
| `NUXT_INTEGRATION_CLIENT_ID`     | Optional: this frontend's app registration. Default: `NUXT_AZURE_AUTH_CLIENT_ID`.                                     |
| `NUXT_INTEGRATION_CLIENT_SECRET` | Optional: its client secret (sensitive). Default: `NUXT_AZURE_AUTH_CLIENT_SECRET`.                                    |
| `NUXT_INTEGRATION_TENANT_ID`     | Optional: directory ID. Default: `NUXT_AZURE_AUTH_TENANT_ID`.                                                         |
| `NUXT_INTEGRATION_API_CLIENT_ID` | Optional: the backend's app registration (audience of the exchanged token). Default: `NUXT_AZURE_AUTH_API_CLIENT_ID`. |
| `NUXT_INTEGRATION_API_SCOPE`     | Optional, default `user_impersonation`.                                                                               |
| `NUXT_INTEGRATION_APP_URL`       | Optional public URL for the open-in-TextMate link; default is the request's origin.                                   |
| `NUXT_INTEGRATION_AUTHORITY`     | Optional, tests only: replaces `https://login.microsoftonline.com`.                                                   |

The identity falls back to the `NUXT_AZURE_AUTH_*` values the login already uses, because the exchange runs as the same
app registration. Note that `NUXT_AZURE_AUTH_SECRET` is _not_ the client secret: it signs the session cookie, and the
client secret is `NUXT_AZURE_AUTH_CLIENT_SECRET`.

## Open link

The card opens `<app_url>/?text=<result>` (the result, so the person can go on editing it; omitted
when it is too long for a URL, then TextMate opens empty). The page fills the editor and removes the
query from the address bar. At most 10 000 characters are taken.

## Adding a tool

Register it in `server/utils/integration/server.ts` next to `rewrite_text`. The HTTP side, the
token handling and the card shell stay as they are. To adopt the integration in another app, extend
the `app-integration` layer and follow its README.

## Limits

- Text only; no file sharing yet.
- No streaming: the call returns when the backend has finished.
- Not offered: the fix step of the advisor (it edits an open document), and the file features (document conversion,
  audio transcription, photos), which need file sharing between the assistant and the app.
- Each tool adds its description to every chat message of a model that has the server switched on (roughly 200 to 400
  tokens per tool). Switch the server on per model, not for everyone, if that matters.
- A link with a text (the card's «In TextMate öffnen») reaches a user who is not signed in only up to the sign-in: the
  azure-auth layer does not keep the query across it, so the editor stays empty afterwards and the link has to be opened
  again. The fix belongs in that layer, not here: its sign-in middleware and page must pass the requested path on as
  `redirect` to `/api/auth/authorize`, and its callback must check that this target is a relative path before it redirects
  there (today it redirects to any `state` value it receives).
- The caller is trusted with the user's identity for as long as the exchange allows it; revoke access by removing the assistant's consent in Entra.

## Tests

`tests/integration/*.test.ts` (backend calls, JSON Lines, link) run with `bun run test`; the token checks and the
exchange are tested in the layer.
`tests/e2e/integration.spec.ts` covers the endpoint and the link in dummy mode against a build.
The exchange against a real tenant is checked by hand: see the assistant's repository.
