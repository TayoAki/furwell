import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // API responses are untyped JSON on purpose (the API's zod schemas are the contract); typing every page would be busywork.
      "@typescript-eslint/no-explicit-any": "off",
      // Apostrophes in UI copy are fine in React 19.
      "react/no-unescaped-entities": "off",
      // Uploaded photos come from presigned bucket redirects that next/image can't optimize.
      "@next/next/no-img-element": "off",
      "@typescript-eslint/no-unused-vars": ["error", { varsIgnorePattern: "^_", argsIgnorePattern: "^_", ignoreRestSiblings: true }],
      // Loading/reset patterns in data hooks; a perf hint, not a bug.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
