import { defineConfig, loadEnv } from "vite";
import { ElementPlusResolver } from "unplugin-vue-components/resolvers";
import { resolve } from "path";
import { existsSync } from "fs";
import { VitePWA } from "vite-plugin-pwa";
import vue from "@vitejs/plugin-vue";
import AutoImport from "unplugin-auto-import/vite";
import Components from "unplugin-vue-components/vite";
import viteCompression from "vite-plugin-compression2";
import UnoCSS from 'unocss/vite';
import type { UserConfig } from "vite";
import * as JavaScriptObfuscatorModule from 'javascript-obfuscator';

const obfuscate =
    (JavaScriptObfuscatorModule as { default?: typeof JavaScriptObfuscatorModule }).default?.obfuscate
    ?? JavaScriptObfuscatorModule.obfuscate;

const originalLog = console.log;
console.log = (...args) => {
    if (typeof args[0] === 'string' && args[0].includes('[javascript-obfuscator]')) {
        return;
    }
    originalLog(...args);
};

// https://vitejs.dev/config/
export default ({ mode }: { mode: string }): UserConfig => {
    const env = loadEnv(mode, process.cwd());
    const hasEnvFile = existsSync(resolve(import.meta.dirname, ".env"));
    const hasProcessViteEnv = Object.keys(process.env).some((key) => key.startsWith("VITE_"));
    const hasEnvLocal = existsSync(resolve(import.meta.dirname, ".env.local")) || hasProcessViteEnv;
    return defineConfig({
        define: {
            "import.meta.env.VITE_HAS_ENV_FILE": hasEnvFile,
            "import.meta.env.VITE_HAS_ENV_LOCAL": hasEnvLocal,
        },
        plugins: [
            vue(),
            UnoCSS(),
            AutoImport({
                imports: ["vue"],
                resolvers: [ElementPlusResolver()],
                dts: "src/typings/auto-imports.d.ts",
            }),
            Components({
                resolvers: [ElementPlusResolver()],
                dts: "src/typings/components.d.ts",
            }),
            VitePWA({
                registerType: "autoUpdate",
                selfDestroying: true,
                injectRegister: false,
                workbox: {
                    skipWaiting: true,
                    clientsClaim: true,
                    runtimeCaching: [
                        {
                            urlPattern: /\/index\.html$/, // 针对主页面（index.html）
                            handler: "NetworkFirst", // 优先从网络获取，如果失败则使用缓存
                            options: {
                                cacheName: "index-html-cache",
                            },
                        },
                        {
                            urlPattern: /(.*?)\.html$/, // 针对其他 HTML 页面
                            handler: "NetworkOnly", // 强制从网络获取，不使用缓存
                            options: {
                                cacheName: "other-html-cache",
                            },
                        },
                        {
                            urlPattern: /(.*?)\.(js|css)/, // js / css 静态资源缓存
                            handler: "NetworkFirst",
                            options: {
                                cacheName: "js-css-cache",
                            },
                        },
                        {
                            urlPattern: /(.*?)\.(woff2|woff|ttf)/, // 字体资源缓存
                            handler: "CacheFirst",
                            options: {
                                cacheName: "ttf-cache",
                            },
                        },
                        {
                            urlPattern: /(.*?)\.(png|jpe?g|svg|gif|bmp|psd|tiff|tga|eps)/, // 图片缓存
                            handler: "CacheFirst",
                            options: {
                                cacheName: "image-cache",
                            },
                        },
                    ],
                },
                manifest: {
                    name: loadEnv(mode, process.cwd()).VITE_SITE_NAME,
                    short_name: loadEnv(mode, process.cwd()).VITE_SITE_NAME,
                    description: loadEnv(mode, process.cwd()).VITE_SITE_DES,
                    display: "standalone",
                    start_url: "/index.html",
                    theme_color: "#424242",
                    background_color: "#424242",
                    icons: [
                        {
                            src: "https://file.nanorocky.top/home/images/icon/48.png",
                            sizes: "48x48",
                            type: "image/png",
                        },
                        {
                            src: "https://file.nanorocky.top/home/images/icon/72.png",
                            sizes: "72x72",
                            type: "image/png",
                        },
                        {
                            src: "https://file.nanorocky.top/home/images/icon/96.png",
                            sizes: "96x96",
                            type: "image/png",
                        },
                        {
                            src: "https://file.nanorocky.top/home/images/icon/128.png",
                            sizes: "128x128",
                            type: "image/png",
                        },
                        {
                            src: "https://file.nanorocky.top/home/images/icon/144.png",
                            sizes: "144x144",
                            type: "image/png",
                        },
                        {
                            src: "https://file.nanorocky.top/home/images/icon/192.png",
                            sizes: "192x192",
                            type: "image/png",
                        },
                        {
                            src: "https://file.nanorocky.top/home/images/icon/512.png",
                            sizes: "512x512",
                            type: "image/png",
                        },
                    ],
                },
            }),
            viteCompression(),
            {
                name: 'custom-obfuscator',
                apply: 'build',
                generateBundle: {
                    order: 'pre',
                    handler(_options, bundle) {
                        const targetChunks = ['index'];
                        for (const [fileName, output] of Object.entries(bundle)) {
                            if (output.type !== 'chunk') continue;
                            const isTarget = targetChunks.some(
                                (name) => output.name === name || fileName.includes(`${name}-`),
                            );
                            if (!isTarget) continue;
                            const result = obfuscate(output.code, {
                                compact: true,
                                controlFlowFlattening: true,
                                controlFlowFlatteningThreshold: 1,
                                debugProtection: false,
                                domainLock: [".nanorocky.top"],
                                identifierNamesGenerator: 'mangled-shuffled',
                                ignoreImports: true,
                                numbersToExpressions: true,
                                renameGlobals: false,
                                renameProperties: false,
                                selfDefending: true,
                                simplify: true,
                                splitStrings: true,
                                splitStringsChunkLength: 5,
                                stringArray: true,
                                stringArrayCallsTransform: true,
                                stringArrayCallsTransformThreshold: 1,
                                stringArrayEncoding: ['base64', 'rc4'],
                                stringArrayIndexesType: ['hexadecimal-number'],
                                stringArrayIndexShift: true,
                                stringArrayRotate: true,
                                stringArrayShuffle: true,
                                stringArrayThreshold: 1,
                                stringArrayWrappersChainedCalls: true,
                                stringArrayWrappersCount: 5,
                                stringArrayWrappersParametersMaxCount: 5,
                                stringArrayWrappersType: 'function',
                                transformObjectKeys: false,
                            });
                            output.code = result.getObfuscatedCode();
                        }
                    },
                },
            },
        ],
        server: {
            port: 3000,
            open: true,
        },
        resolve: {
            alias: [
                {
                    find: "@",
                    replacement: resolve(import.meta.dirname, "src")
                }
            ],
            extensions: [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json", ".vue"],
        },
        css: {
            transformer: "lightningcss",
            preprocessorOptions: {
                scss: {
                    charset: false,
                    additionalData: `@use "@/style/global.scss" as global;`,
                },
            },
        },
        build: {
            rolldownOptions: {
                treeshake: {
                    manualPureFunctions: ["console.debug"],
                },
                output: {
                    codeSplitting: {
                        includeDependenciesRecursively: false,
                        groups: [
                            {
                                name: "vendor_element-plus",
                                test: /node_modules[\\/](?:@element-plus[\\/]|element-plus[\\/])/,
                                priority: 20,
                            },
                            {
                                name: "vendor_swiper",
                                test: /node_modules[\\/]swiper[\\/]/,
                                priority: 20,
                            },
                            {
                                name: "vendor",
                                // 将 Vue 与动态导入的共享虚拟辅助模块归入 vendor，防止落入入口 chunk 引发循环分块初始化报错
                                test: /node_modules|\0plugin-vue:|\0vite\/preload-helper/,
                                priority: 10,
                            },
                            {
                                name: "locale",
                                test: /src[\\/]locales/,
                            },
                            {
                                name: "assets",
                                test: /src[\\/]assets/,
                            },
                            {
                                name: "player",
                                test: /src[\\/]components[\\/](DwrcDot|Footer|LyricInterludeYarn|Music|Player|ProgressBar)\.vue|src[\\/]utils[\\/](alignTranslationLrc|checkPilferDWRC|decodeDWQYRC|lyricInterlude|removeLyricMetadata|translationLyric)\.ts/,
                            },
                            {
                                name: "style",
                                test: /src[\\/]components[\\/]Background\.vue|src[\\/]utils[\\/](season|cursor|debounce|getColor)/,
                            },
                            {
                                name: "appx",
                                test: /src[\\/]components[\\/](SearchInput|Notes)\.vue/,
                            },
                            {
                                name: "weather",
                                test: /src[\\/]components[\\/]Weather\.vue|src[\\/]api[\\/]weather[\\/]/,
                            },
                        ],
                    },
                },
            },
            chunkSizeWarningLimit: 1024,
        },
        publicDir: "public",
    });
};