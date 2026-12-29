import js from "@eslint/js";
import globals from "globals";
import pluginVue from "eslint-plugin-vue";
import tseslint from "typescript-eslint";
import vueParser from "vue-eslint-parser";
import prettierConfig from "eslint-config-prettier";

export default [
  {
    ignores: ["node_modules/**", "dist/**", "public/**", "**/*.d.ts"],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs["flat/essential"],

  {
    files: ["**/*.{js,mjs,cjs,ts,tsx,mts,cts,vue}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.es2025,
        // 保留原 .eslintrc.json 与 unplugin-auto-import 约定的全局变量
        defineProps: "readonly",
        defineEmits: "readonly",
        withDefaults: "readonly",
        h: "readonly",
        vue: "readonly",
        ref: "readonly",
        reactive: "readonly",
        computed: "readonly",
        watch: "readonly",
        provide: "readonly",
        inject: "readonly",
        defineComponent: "readonly",
        onBeforeMount: "readonly",
        onMounted: "readonly",
        onBeforeUnmount: "readonly",
        onUnmounted: "readonly",
        nextTick: "readonly",
        ElMessage: "readonly",
        $openList: "readonly",
      },
    },
  },

  {
    files: ["*.config.{js,mjs,cjs,ts}", "*.cjs", ".*.cjs"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.commonjs,
      },
    },
  },

  {
    files: ["**/*.{ts,tsx,mts,cts,vue}"],
    rules: {
      // 由 TypeScript / @vue/content-mapper 负责检查未定义类型与全局 API
      "no-undef": "off",
    },
  },

  {
    files: ["**/*.vue"],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        ecmaVersion: "latest",
        sourceType: "module",
      },
    },
  },

  {
    rules: {
      "vue/multi-word-component-names": "off",
      "vue/no-unused-vars": "warn",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-unused-expressions": [
        "warn",
        {
          allowShortCircuit: true,
          allowTernary: true,
        },
      ],
      "no-empty": ["warn", { allowEmptyCatch: true }],
      "no-useless-assignment": "warn",
      "no-useless-escape": "warn",
      "preserve-caught-error": "warn",
      "no-async-promise-executor": "warn",
      "prefer-const": "warn",
      "no-var": "warn",
    },
  },

  prettierConfig,
];
