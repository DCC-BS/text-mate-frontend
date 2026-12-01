<script setup lang="ts">
/**
 * Mic button for speech-to-text, ported from bs-translator-frontend.
 * Records with @dcc-bs/audio-recorder.bs.js and streams the transcription.
 */
const props = defineProps<{
    /** Disables the button, e.g. while the editor is locked by a workspace action. */
    disabled?: boolean;
    /** True while a lock overlay covers the editor (file conversion, streaming). */
    locked?: boolean;
}>();

const emit = defineEmits<(e: "transcribed", text: string) => void>();

const logger = useLogger();
const { t } = useI18n();
const toast = useToast();

/** True while the recording is being transcribed */
const isProcessing = ref(false);
const { audioVisualization, initializeVisualization, cleanupVisualization } =
    useAudioVisualization();
const transcribeAbortController = ref<AbortController>();

const { transcribe, error: transcribeError } = useTranscribe();

const {
    startRecording: startAudioRecording,
    stopRecording: stopAudioRecording,
    isRecording: isAudioRecording,
    isStarting,
    isProcessing: isAudioProcessing,
    error: recorderError,
} = useAudioRecording({
    logger: (msg) => logger.debug("[AudioRecording]", msg),
    onRecordingStarted: (stream: MediaStream) => {
        initializeVisualization(stream);
    },
    onRecordingStopped: async (audioBlob: Blob) => {
        try {
            cleanupVisualization();
            isProcessing.value = true;
            await handleTranscription(audioBlob);
        } catch (e) {
            logger.error(String(e));
        }
    },
});

/**
 * True while starting the recorder or encoding/transcribing after stop.
 * Deliberately excludes `isRecording`: the button must stay clickable so the
 * recording can be stopped.
 */
const isPending = computed(
    () => isStarting.value || isAudioProcessing.value || isProcessing.value,
);

/**
 * The recorder only exposes English error strings; map them to our messages.
 */
function micErrorMessage(message: string): string {
    if (/denied|permission/i.test(message)) {
        return t("toolbar.micErrors.permissionDenied");
    }
    if (/no microphone|not found|not compatible/i.test(message)) {
        return t("toolbar.micErrors.noMicrophone");
    }
    return t("toolbar.micErrors.generic");
}

const iconName = computed(() => {
    return isPending.value
        ? "i-lucide-loader-2"
        : isAudioRecording.value
          ? "i-lucide-square"
          : "i-lucide-mic";
});

/** Touch-friendly sizing, shared with the other toolbar buttons. */
const touchButtonUi = computed(() => ({
    leadingIcon: isPending.value
        ? "size-6 md:size-5 animate-spin"
        : "size-6 md:size-5",
}));
const touchButtonClass = "size-11 justify-center md:size-8";

async function handleTranscription(blob: Blob): Promise<void> {
    transcribeAbortController.value?.abort();
    transcribeAbortController.value = new AbortController();
    transcribeError.value = undefined;

    let transcribedText = "";

    try {
        for await (const chunk of transcribe(
            blob,
            transcribeAbortController.value?.signal,
        )) {
            transcribedText += chunk;

            if (transcribeAbortController.value?.signal.aborted) {
                break;
            }
        }
    } catch (error: unknown) {
        if (
            typeof error === "object" &&
            error !== null &&
            "name" in error &&
            error.name === "AbortError"
        ) {
            logger.info("Transcription aborted by user");
        } else {
            logger.error("Transcription error:", String(error));
        }
    } finally {
        isProcessing.value = false;
    }

    // The stream failed (the composable already showed an error toast): do not
    // insert a partial transcript that looks complete.
    if (!transcribeError.value && transcribedText.trim()) {
        emit("transcribed", transcribedText);
    }
}

async function toggleRecording(): Promise<void> {
    if (isPending.value) {
        return;
    }

    if (isAudioRecording.value) {
        await stopRecording();
    } else {
        await startRecording();
    }
}

async function startRecording(): Promise<void> {
    await startAudioRecording();

    // startRecording reports failures through the error ref, not by throwing.
    if (recorderError.value) {
        cleanupVisualization();
        toast.add({
            title: micErrorMessage(recorderError.value),
            color: "error",
            icon: "i-lucide-circle-alert",
        });
    }
}

async function stopRecording(): Promise<void> {
    try {
        await stopAudioRecording();
    } catch (e) {
        // the recorder has already released the microphone and reset its state
        logger.error(e, "Failed to stop recording");
        cleanupVisualization();
        toast.add({
            title: t("toolbar.micErrors.stopFailed"),
            color: "error",
            icon: "i-lucide-circle-alert",
        });
    }
}

onUnmounted(() => {
    cleanupVisualization();
    transcribeAbortController.value?.abort();
});

// A lock overlay (file conversion, quick-action streaming) covers the whole
// editor including the toolbar, so the stop button becomes unreachable while
// the microphone keeps running. Stop for every state in which the recorder is
// engaged with the lock held: active recording, and a still-pending start
// (stopRecording cancels it via the recorder's startCancelled flag). Watching
// the recorder state as well as the lock closes the race where the lock flips
// first and recording engages afterwards.
watch(
    [() => props.locked, isAudioRecording, isStarting],
    ([locked, recording, starting]) => {
        if (locked && (recording || starting)) {
            void stopRecording();
        }
    },
);
</script>

<template>
    <UPopover
        :open="isAudioRecording"
        :dismissible="false"
        :ui="{ content: 'ring-0 shadow-none bg-transparent' }"
    >
        <template #content>
            <div
                v-if="isAudioRecording"
                class="flex flex-col justify-center items-center max-w-[80vw]"
            >
                <div
                    class="flex items-center gap-[2px] w-64 h-10 px-3 rounded-full bg-primary-100"
                >
                    <div
                        v-for="(value, index) in audioVisualization"
                        :key="index"
                        :style="{ height: `${Math.max(value * 0.36, 2)}px` }"
                        class="grow min-w-0 bg-primary rounded-full transition-[height] duration-100"
                    />
                </div>
            </div>
            <div
                v-else-if="isProcessing || isAudioProcessing"
                class="flex items-center justify-center w-64 h-10 px-4 rounded-full bg-[var(--ui-bg-elevated)]"
            >
                <UIcon
                    name="i-lucide-loader-2"
                    class="w-5 h-5 animate-spin text-muted"
                />
            </div>
        </template>
        <UTooltip :text="t('toolbar.speechToText')" :delay-duration="0">
            <UButton
                :icon="iconName"
                variant="link"
                :color="isAudioRecording ? 'error' : 'neutral'"
                :ui="touchButtonUi"
                :class="touchButtonClass"
                :disabled="
                    isPending ||
                    (props.disabled && !isAudioRecording) ||
                    props.locked
                "
                data-testid="speechToTextButton"
                @click="toggleRecording"
            />
        </UTooltip>
    </UPopover>
</template>
