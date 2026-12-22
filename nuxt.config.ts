import { fileURLToPath } from "node:url";
import { varlockVitePlugin } from "@varlock/vite-integration";

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
    compatibilityDate: "2024-11-01",
    devtools: { enabled: true },
    extends: [
        ["github:DCC-BS/nuxt-layers/auth"],
        ["github:DCC-BS/nuxt-layers/backend_communication"],
        ["github:DCC-BS/nuxt-layers/health_check"],
        ["github:DCC-BS/nuxt-layers/logger"],
        ["github:DCC-BS/nuxt-layers/pino-logger"],
        ["github:DCC-BS/nuxt-layers/dcc-app-config"],
        process.env.USE_FEEDBACK === "true"
            ? ["github:DCC-BS/nuxt-layers/feedback-control", { install: true }]
            : undefined,
    ],
    routeRules: {
        "/api/ping": {
            cors: true,
            headers: {
                "Cache-Control": "no-store",
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET",
                "Access-Control-Allow-Headers":
                    "Origin, Content-Type, Accept, Authorization, X-Requested-With",
                "Access-Control-Allow-Credentials": "true",
            },
        },
    },
    alias: {
        "#shared": fileURLToPath(new URL("./shared", import.meta.url)),
    },
    app: {
        head: {
            titleTemplate: "TextMate",
            htmlAttrs: {
                lang: "de",
            },
            link: [
                { rel: "icon", type: "image/x-icon", href: "/favicon.ico" },
                { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
                {
                    rel: "icon",
                    type: "image/png",
                    sizes: "32x32",
                    href: "/favicon-32x32.png",
                },
                {
                    rel: "icon",
                    type: "image/png",
                    sizes: "16x16",
                    href: "/favicon-16x16.png",
                },
                {
                    rel: "apple-touch-icon",
                    sizes: "180x180",
                    href: "/apple-touch-icon.png",
                },
                { rel: "manifest", href: "/manifest.json" },
            ],
            meta: [
                { charset: "utf-8" },
                {
                    name: "viewport",
                    content: "width=device-width, initial-scale=1",
                },
                {
                    name: "apple-mobile-web-app-title",
                    content: "TextMate",
                },
                {
                    name: "application-name",
                    content: "TextMate",
                },
            ],
        },
    },
    ui: {
        colorMode: false, // Disable color mode as it is not used
    },
    icon: {
        serverBundle: "local",
        clientBundle: {
            scan: {
                globInclude: ["**/*.{vue,jsx,tsx,ts,js,md,mdc,mdx}"],
            },
        },
    },
    modules: [
        "@nuxt/ui",
        "@nuxtjs/i18n",
        "@dcc-bs/common-ui.bs.js",
        "@dcc-bs/event-system.bs.js",
        "@dcc-bs/dependency-injection.bs.js",
        "@dcc-bs/audio-recorder.bs.js",
        "nuxt-viewport",
        "@pinia/nuxt",
    ],
    typescript: {
        typeCheck: true,
        strict: true,
    },
    css: ["~/assets/css/main.css"],
    build: {
        transpile: ["vaul-vue", "reka-ui"],
    },
    vite: {
        server: {
            // Allow any host (e.g. Tailscale hostnames) when developing; only
            // affects the dev server, never production
            allowedHosts: true,
        },
        resolve: {
            dedupe: [
                "vue",
                "@vue/runtime-core",
                "@vue/runtime-dom",
                "@vue/server-renderer",
                "@vue/reactivity",
                "@vue/shared",
                "reka-ui",
                "@vueuse/core",
            ],
        },
        plugins: [varlockVitePlugin({ ssrInjectMode: "auto-load" })],
        build: {
            sourcemap: process.env.NODE_ENV !== "production",
            cssMinify: "lightningcss",
            chunkSizeWarningLimit: 800,
            rollupOptions: {
                output: {
                    // Use manual chunks to improve chunking
                    manualChunks: (id) => {
                        if (
                            ["vue", "vue-router"].some((pkg) =>
                                id.includes(`/node_modules/${pkg}/`),
                            )
                        )
                            return "vue-vendor";
                        if (
                            [
                                "@tiptap/vue-3",
                                "@tiptap/starter-kit",
                                "@tiptap/extension-bubble-menu",
                                "@tiptap/extension-character-count",
                            ].some((pkg) =>
                                id.includes(`/node_modules/${pkg}/`),
                            )
                        )
                            return "tiptap-vendor";
                        if (id.includes("/node_modules/vue-pdf-embed/"))
                            return "pdf-vendor";
                    },
                },
            },
        },
        optimizeDeps: {
            include: [
                "pino", // CJS
                "cookiejs", // CJS/UMD (nuxt-viewport dep) - needs interop for default export
                "vue-pdf-embed",
                "motion-v",
                "@tiptap/vue-3",
                "@tiptap/extension-bold",
                "@tiptap/extension-bullet-list",
                "@tiptap/extension-character-count",
                "@tiptap/extension-document",
                "@tiptap/extension-hard-break",
                "@tiptap/extension-heading",
                "@tiptap/extension-history",
                "@tiptap/extension-italic",
                "@tiptap/extension-list-item",
                "@tiptap/extension-ordered-list",
                "@tiptap/extension-paragraph",
                "@tiptap/extension-strike",
                "@tiptap/extension-text",
                "@tiptap/vue-3/menus",
                "@tiptap/pm/state",
                "@vue/devtools-core",
                "@vue/devtools-kit",
            ],
            exclude: ["@vueuse/core"],
        },
    },
    runtimeConfig: {
        apiUrl: process.env.API_URL,
        // MCP endpoint for AI assistants (docs/ai-assistant-integration.md). Off until
        // NUXT_INTEGRATION_CLIENT_ID is set; the values are read at runtime, not build time.
        integration: {
            clientId: "",
            clientSecret: "",
            tenantId: "",
            apiClientId: "",
            apiScope: "user_impersonation",
            authority: "https://login.microsoftonline.com",
            appUrl: "",
        },
        feedback: {
            githubToken: process.env.FEEDBACK_GITHUB_TOKEN,
            project: "text-mate",
            repoOwner: "DCC-BS",
            repo: "Feedback",
        },
        public: {
            useFeedback: process.env.USE_FEEDBACK ?? false,
            useDummyData: process.env.DUMMY,
            disableOnboarding: process.env.DISABLE_ONBOARDING,
            logger: {
                // Override at runtime with NUXT_PUBLIC_LOGGER_LOGLEVEL. Production
                // images default to info, so an unset runtime var is not debug.
                loglevel:
                    process.env.NODE_ENV === "production"
                        ? "info"
                        : process.env.LOG_LEVEL || "debug",
            },
            commonUi: {
                disclaimer: {
                    appName: "TextMate",
                },
            },
        },
    },
    fonts: {
        providers: {
            bunny: false,
        },
    },
    // localization
    i18n: {
        locales: [
            {
                code: "en",
                name: "English",
                file: "en.json",
            },
            {
                code: "de",
                name: "Deutsch",
                file: "de.json",
            },
        ],
        defaultLocale: "de",
        strategy: "no_prefix",
        detectBrowserLanguage: {
            useCookie: true,
            cookieKey: "i18n_redirected",
            redirectOn: "no prefix",
            alwaysRedirect: false,
        },
    },
    viewport: {
        breakpoints: {
            xs: 320,
            sm: 640,
            md: 768,
            lg: 1024,
            xl: 1280,
            "2xl": 1536,
        },
        defaultBreakpoints: {
            desktop: "lg",
            mobile: "xs",
            tablet: "md",
        },
        fallbackBreakpoint: "lg",
    },
    $development: {
        devtools: {
            enabled: true,
        },
        sourcemap: {
            server: false,
            client: true,
        },
    },
});
