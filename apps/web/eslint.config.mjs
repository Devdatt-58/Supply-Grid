import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{ group: ["@supplygrid/database", "@supplygrid/database/**"], message: "Database access belongs in the API." }],
      }],
      "no-restricted-modules": ["error", {
        patterns: ["@supplygrid/database", "@supplygrid/database/**"],
      }],
      "no-restricted-syntax": ["error", {
        selector: "ImportExpression[source.value=/^@supplygrid\\/database($|\\/)/]",
        message: "Database access belongs in the API.",
      }],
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
