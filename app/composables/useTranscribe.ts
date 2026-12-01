import { apiStreamFetch, isApiError } from "@dcc-bs/communication.bs.js";

/**
 * Composable for handling audio transcription via the streaming API.
 */
export function useTranscribe() {
    const logger = useLogger();
    const { t } = useI18n();
    const toast = useToast();
    const error = ref<string>();

    /**
     * Transcribes an audio blob to text using the streaming response.
     * @param blob Audio blob to transcribe
     * @param signal Abort signal to cancel the transcription
     * @yields Transcribed text chunks
     */
    async function* transcribe(
        blob: Blob,
        signal?: AbortSignal,
    ): AsyncGenerator<string> {
        const formData = new FormData();
        formData.append("audio_file", blob, "audio.webm");
        // TextMate does not select a language; the backend auto-detects it.
        formData.append("language", "auto");

        const response = await apiStreamFetch("/api/transcribe-audio", {
            method: "POST",
            body: formData,
            signal,
        });

        if (isApiError(response)) {
            error.value = response.message;
            toast.add({
                title: t("errors.transcribe_error"),
                description: response.message,
                color: "error",
                icon: "i-lucide-circle-alert",
            });
            return;
        }

        const reader = response.getReader();
        const decoder = new TextDecoder();

        try {
            while (true) {
                const { done, value } = await reader.read();

                if (done) {
                    break;
                }

                const chunk = decoder.decode(value, { stream: true });
                if (chunk) {
                    yield chunk;
                }
            }
        } catch (err: unknown) {
            // Aborted by the caller: stop silently.
            if (signal?.aborted) return;

            error.value = String(err);
            logger.error({ err }, "Transcription error:");
            toast.add({
                title: t("errors.transcribe_error"),
                color: "error",
                icon: "i-lucide-circle-alert",
            });
        } finally {
            reader.releaseLock();
        }
    }

    return {
        transcribe,
        error,
    };
}
