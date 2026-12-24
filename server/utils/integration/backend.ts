/** Client id the backend logs usage under: the integration has no browser to take one from. */
const INTEGRATION_CLIENT_ID = "mcp-integration";

/** The backend refused or failed; `message` is German and meant for the person. */
export class BackendError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "BackendError";
    }
}

/** Where and as whom to call the backend: the URL and the user's exchanged token. */
export type BackendContext = {
    apiUrl: string;
    token: string;
    signal?: AbortSignal;
};

/** POSTs JSON (or GETs without a body) to the backend as the user and maps failures to German messages. */
export async function callBackend(
    path: string,
    body: unknown,
    context: BackendContext,
): Promise<Response> {
    const response = await fetch(`${context.apiUrl}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
            ...(body === undefined
                ? {}
                : { "Content-Type": "application/json" }),
            Authorization: `Bearer ${context.token}`,
            "X-Client-Id": INTEGRATION_CLIENT_ID,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: context.signal,
    });
    if (response.status === 401 || response.status === 403) {
        throw new BackendError(
            "TextMate hat den Zugriff abgelehnt. Bitte neu anmelden.",
        );
    }
    if (!response.ok) {
        throw new BackendError(
            "TextMate konnte die Anfrage nicht bearbeiten. Bitte später erneut versuchen.",
        );
    }
    return response;
}

/** JSON answer of a backend route; anything else is a failure. */
export async function backendJson<T>(
    path: string,
    body: unknown,
    context: BackendContext,
): Promise<T> {
    const response = await callBackend(path, body, context);
    try {
        return (await response.json()) as T;
    } catch {
        throw new BackendError(
            "TextMate hat eine unlesbare Antwort geliefert. Bitte später erneut versuchen.",
        );
    }
}

/** The events of a JSON Lines answer (`application/x-ndjson`), in order. A line that is not JSON is an error: the answer was cut off, and a partial result must not pass as a whole one. */
export async function readJsonLines(
    response: Response,
): Promise<Record<string, unknown>[]> {
    const events: Record<string, unknown>[] = [];
    for (const line of (await response.text()).split("\n")) {
        if (!line.trim()) {
            continue;
        }
        try {
            const event: unknown = JSON.parse(line);
            if (typeof event === "object" && event !== null) {
                events.push(event as Record<string, unknown>);
            }
        } catch {
            throw new BackendError(
                "TextMate hat eine unvollständige Antwort geliefert. Bitte später erneut versuchen.",
            );
        }
    }
    return events;
}
