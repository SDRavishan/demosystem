import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores(["dist"]),

  {
    files: ["**/*.{js,jsx}"],

    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],

    plugins: {
      react,
    },

    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",

      globals: globals.browser,

      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },

    rules: {
      // Recognize component references inside JSX as usage.
      "react/jsx-uses-vars": "error",
    },
  },

  {
    files: ["src/context/**/*.{js,jsx}"],

    rules: {
      /*
       * Context files intentionally export both
       * Providers and custom hooks.
       *
       * Disable this development refresh restriction
       * only for Context files.
       */
      "react-refresh/only-export-components": "off",
    },
  },
]);