<script setup lang="ts">
import { parseDeepLink } from "~/utils/deepLink";

// refs
const userText = ref("");

// composables
const router = useRouter();

// check if the query param clipboard is true
const clipboard = router.currentRoute.value.query.clipboard;

// a link from another app (e.g. an AI assistant) can bring a text: ?text=…
const deepLink = parseDeepLink(router.currentRoute.value.query);

// life cycle
onMounted(async () => {
    // Wait for next tick to ensure text editor is fully mounted
    await nextTick();

    if (deepLink) {
        userText.value = deepLink.text;
        // The text is in the editor now; keep it out of the address bar and the history.
        await router.replace({ query: {} });
        return;
    }

    if (clipboard && userText.value === "") {
        const text = await navigator.clipboard.readText();
        userText.value = text;
    }
});
</script>

<template>
    <div class="p-2 w-full h-full min-w-0">
        <div
            class="h-full w-full min-w-0 shadow-[2px_2px_1px_1px_#0000000D] ring-1 ring-default rounded-md flex flex-col overflow-hidden"
        >
            <WorkspaceContainer v-model="userText" />
        </div>
    </div>

    <div class="fixed bottom-16 left-0 right-0 z-30 px-4">
        <ProgressIndication />
    </div>
</template>
