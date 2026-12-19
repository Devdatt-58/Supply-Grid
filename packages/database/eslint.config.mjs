import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores(["dist/**"]),
  {
    files: ["src/**/*.ts", "drizzle.config.ts"],
    extends: [tseslint.configs.recommended],
  },
]);
