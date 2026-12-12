import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores(["dist/**", "coverage/**"]),
  {
    files: ["src/**/*.ts", "test/**/*.ts", "jest.config.ts"],
    extends: [tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["src/**/*.spec.ts", "test/**/*{.spec,-spec}.ts"],
    languageOptions: { globals: globals.jest },
  },
]);
