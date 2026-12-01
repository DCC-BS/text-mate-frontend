/**
 * POST handler for audio transcription.
 * Accepts an audio file via form data and forwards it to the backend,
 * returning the transcription as a text stream.
 */
export default apiHandler
    .withMethod("POST")
    .withBodyProvider<FormData>(async (event) => {
        const inputFormData = await readFormData(event);
        const audioFile = inputFormData.get("audio_file");

        if (!(audioFile instanceof Blob)) {
            throw createError({
                statusCode: 400,
                statusMessage: "Audio file is required",
            });
        }

        const formData = new FormData();
        formData.append("audio_file", audioFile, "audio.webm");
        // TextMate does not select a language; the backend auto-detects it.
        formData.append("language", "auto");
        return formData;
    })
    .withFetcher<Response>(async ({ url, method, body, headers, event }) => {
        const forwardHeaders = new Headers(headers);
        // Deleting Content-Type lets fetch set the multipart boundary itself.
        forwardHeaders.delete("Content-Type");

        let signal: AbortSignal | undefined;

        try {
            signal = getAbortSignal(event);

            const response = await fetch(url, {
                method: method,
                body: body,
                headers: forwardHeaders,
                signal,
            });

            if (!response.ok) {
                const message = await response.text();
                throw createError({
                    statusCode: response.status,
                    statusMessage:
                        message.slice(0, 200) || "Transcription failed",
                });
            }

            return response;
        } catch (error) {
            if (signal?.aborted) {
                return new Response(null, { status: 499 });
            }
            throw error;
        }
    })
    .withDummyFetcher(dummyAudioFetcher)
    .build("/transcription/audio");

/**
 * Dummy fetcher streaming a fixed transcription word by word, used when
 * dummy mode is enabled (`DUMMY=true`).
 */
function dummyAudioFetcher(): Response {
    const dummyText =
        "This is a dummy audio transcription response that returns one word at a time to demonstrate the streaming transcription in this Nuxt application.";

    const words = dummyText.split(" ");

    const stream = new ReadableStream({
        async start(controller) {
            try {
                for (let i = 0; i < words.length; i++) {
                    const word = words[i];
                    const isLastWord = i === words.length - 1;

                    controller.enqueue(new TextEncoder().encode(word));

                    if (!isLastWord) {
                        controller.enqueue(new TextEncoder().encode(" "));
                    }

                    const { promise, resolve } = Promise.withResolvers<void>();
                    setTimeout(resolve, 100);
                    await promise;
                }

                controller.close();
            } catch (error) {
                controller.error(error);
            }
        },
    });

    return new Response(stream, {
        headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Transfer-Encoding": "chunked",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
        },
    });
}
