<script lang="ts" setup>
import { createDocument } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/vue-3";
import { EditorContent } from "@tiptap/vue-3";
import { Cmds, type ToggleLockEditorCommand } from "~/assets/models/commands";
import type { EditorSelection } from "~/composables/useBaseEditor";
import { isImageFile } from "~/composables/useFileConvert";
import { useTextFileUpload } from "~/composables/useFileUpload";
import CameraCapture from "./CameraCapture.vue";
import EditorTextClear from "./TextClear.vue";
import EditorTextToolbar from "./TextToolbar.vue";

/**
 * File types accepted by the upload picker. Document formats plus the image
 * formats the backend converter (docling) can OCR.
 */
const ACCEPTED_FILE_TYPES =
    ".txt,.doc,.docx,.pdf,.md,.html,.rtf,.ppt,.pptx,.xls,.xlsx,.csv,.png,.jpg,.jpeg,.webp,.gif,.bmp";

/** Key of the image-paste ProseMirror plugin. */
const imagePastePluginKey = new PluginKey("textmateImagePaste");

/** Whether the image-paste plugin is registered on the current editor. */
let isImagePasteRegistered = false;

interface Props {
    /** Tiptap editor instance, created and owned by the variant wrapper. */
    editor?: Editor;
    /** Plain-text interchange, used for the toolbar (copy/download/wordcount). */
    text: string;
    /** Character-count limit, shown in the toolbar. */
    limit: number;
    /** Current selection, forwarded to the bubble slot. */
    selection?: EditorSelection | null;
    /** When true, mutating toolbar actions (undo/redo/upload) are disabled. */
    readonly?: boolean;
    /** Optional `data-tour` hook for the onboarding tour. */
    tour?: string;
}

const props = withDefaults(defineProps<Props>(), {
    selection: null,
    readonly: false,
    tour: "editor",
});

const { t } = useI18n();

// Outer wrapper element, exposed to the bubble slot for positioning/queries.
const container = ref<HTMLElement | null>(null);

// File upload — shared by both editors. The converted text is pushed straight
// into the variant-owned editor.
const {
    dropZoneRef,
    fileInputRef,
    lockEditor,
    isOverDropZone,
    isConverting,
    triggerFileUpload,
    onFileSelect,
    processFile,
} = useTextFileUpload({
    onFileConverted: (htmlContent: string) => {
        props.editor?.commands.setContent(htmlContent);
    },
    characterLimit: {
        max: () => props.limit,
        count: countEditorCharacters,
    },
});

// Camera capture dialog: a captured (and accepted) photo enters the same
// conversion pipeline as an uploaded file.
const isCameraOpen = ref(false);

function onPhotoCaptured(file: File): void {
    processFile(file);
}

// Dictated (speech-to-text) text is inserted at the cursor position. It goes
// in as a literal text node: transcripts must not be parsed as HTML and must
// not trigger input rules (e.g. "# " turning into a heading). The editor's
// character-count extension rejects insertions past its limit.
function onTranscribed(text: string): void {
    const editor = props.editor;
    if (!editor) {
        return;
    }
    editor
        .chain()
        .focus()
        .insertContent([{ type: "text", text }], {
            applyInputRules: false,
            applyPasteRules: false,
        })
        .run();
}

// Pasting an image file (e.g. a screenshot) must not insert it as media but
// convert it to text like any other upload.
function registerImagePasteHandler(editor: Editor | undefined): void {
    if (!editor || isImagePasteRegistered) {
        return;
    }
    editor.registerPlugin(
        new Plugin({
            key: imagePastePluginKey,
            props: {
                handlePaste: (_view, event) => {
                    const image = Array.from(
                        event.clipboardData?.files ?? [],
                    ).find(isImageFile);
                    if (!image) {
                        return false;
                    }
                    event.preventDefault();
                    processFile(image);
                    return true;
                },
            },
        }),
    );
    isImagePasteRegistered = true;
}

watch(
    () => props.editor,
    (editor) => {
        registerImagePasteHandler(editor);
    },
    { immediate: true },
);

onBeforeUnmount(() => {
    if (isImagePasteRegistered) {
        props.editor?.unregisterPlugin(imagePastePluginKey);
        isImagePasteRegistered = false;
    }
});

/**
 * Counts the characters of HTML content exactly as the editor's
 * CharacterCount limit will (parsed with the editor schema, so hard breaks
 * and whitespace normalisation are taken into account).
 * @param htmlContent Converted HTML content
 * @returns Number of characters the editor would count
 */
function countEditorCharacters(htmlContent: string): number {
    const editor = props.editor;
    if (!editor) {
        return htmlContent.length;
    }
    const doc = createDocument(htmlContent, editor.schema);
    return editor.storage.characterCount.characters({ node: doc });
}

// Quick-action streaming locks the editor surface via this command.
const { onCommand } = useCommandBus();
onCommand<ToggleLockEditorCommand>(
    Cmds.ToggleLockEditorCommand,
    async (command) => {
        lockEditor.value = command.locked;
    },
);

// `editor.storage` is not reactive, so `text` — which the editor rewrites on
// every document change — is what invalidates these. Without it the counts lag
// a document behind.
const characters = computed(() => {
    void props.text;
    return props.editor?.storage.characterCount?.characters() ?? 0;
});
const words = computed(() => {
    void props.text;
    return props.editor?.storage.characterCount?.words() ?? 0;
});
</script>

<template>
    <div class="w-full h-full">
        <ClientOnly>
            <div
                v-if="editor"
                ref="container"
                class="w-full h-full flex flex-col gap-2 p-2 @container relative"
                :data-tour="tour"
            >
                <!-- Clear text button (top-right) -->
                <div class="z-5"><EditorTextClear /></div>

                <!-- Lock overlay (quick-action streaming / file conversion) -->
                <div
                    v-if="lockEditor"
                    class="absolute top-0 left-0 right-0 bottom-0 z-10"
                />

                <!-- Variant-supplied bubble menu -->
                <slot
                    name="bubble"
                    :editor="editor"
                    :container="container"
                    :selection="selection ?? null"
                    :lock-editor="lockEditor"
                />

                <!-- Editor area + drop target -->
                <div
                    ref="dropZoneRef"
                    class="w-full flex-1 min-h-0 overflow-y-auto overflow-x-hidden relative"
                >
                    <!-- Drop zone overlay -->
                    <div
                        v-if="isOverDropZone"
                        class="absolute inset-0 bg-gray-100/80 dark:bg-gray-800/80 border-2 border-dashed border-primary-500 rounded-lg flex flex-col items-center justify-center z-10 transition-all duration-200 backdrop-blur-sm"
                    >
                        <div class="text-5xl text-primary-500 mb-2">
                            <div class="i-lucide-file-down animate-bounce" />
                        </div>
                        <span
                            class="text-lg font-medium text-primary-600 dark:text-primary-400"
                        >
                            {{ t("upload.dropFileToConvert") }}
                        </span>
                        <span class="text-sm text-gray-500 dark:text-gray-400">
                            {{ t("upload.supportedFormats") }}
                        </span>
                    </div>

                    <!-- Loading overlay -->
                    <div
                        v-if="isConverting"
                        class="absolute inset-0 bg-gray-50/90 dark:bg-gray-900/90 rounded-lg flex flex-col items-center justify-center z-10"
                    >
                        <div class="text-4xl text-primary-500 mb-4">
                            <UIcon
                                name="i-lucide-loader-circle"
                                class="animate-spin-slow"
                            />
                        </div>
                        <span class="text-gray-600 dark:text-gray-300">
                            {{ t("upload.convertingFile") }}
                        </span>
                    </div>

                    <!-- Editor content -->
                    <EditorContent
                        :editor="editor"
                        spellcheck="false"
                        class="w-full h-full"
                    />
                </div>

                <!-- Toolbar + wordcount (in flow, so its wrapped height on
                     narrow screens is reserved and never covers editor text) -->
                <div class="shrink-0">
                    <EditorTextToolbar
                        :text="text"
                        :characters="characters"
                        :words="words"
                        :limit="limit"
                        :readonly="readonly"
                        :locked="lockEditor"
                        @upload-file="triggerFileUpload"
                        @capture-photo="isCameraOpen = true"
                        @transcribed="onTranscribed"
                    />
                </div>

                <input
                    type="file"
                    ref="fileInputRef"
                    class="hidden"
                    @change="onFileSelect"
                    :accept="ACCEPTED_FILE_TYPES"
                >

                <!-- Camera capture dialog (photo → OCR via /api/convert) -->
                <CameraCapture
                    v-model:open="isCameraOpen"
                    @captured="onPhotoCaptured"
                />
            </div>

            <template #fallback>
                <div class="flex items-center justify-center h-full text-muted">
                    <UIcon
                        name="i-lucide-loader-circle"
                        class="animate-spin text-2xl"
                    />
                </div>
            </template>
        </ClientOnly>
    </div>
</template>

<style lang="css">
@reference "../../assets/css/main.css";

/* Character count warning */
.character-count--warning {
    @apply text-red-500;
}

/* Responsive design */
@media screen and (max-height: 600px) {
    .data.bs-banner {
        @apply hidden;
    }
}

/* Animations */
.fade-in {
    opacity: 0;
    animation: fadeIn 2s ease-in forwards;
}

@keyframes fadeIn {
    from {
        opacity: 0;
    }

    to {
        opacity: 1;
    }
}

.animate-spin-slow {
    animation: spin 2s linear infinite;
}

@keyframes spin {
    from {
        transform: rotate(0deg);
    }

    to {
        transform: rotate(360deg);
    }
}
</style>
