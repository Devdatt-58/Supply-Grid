import { isAbsolute, relative, resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

// Offline generation only. Execution loads credentials through db:migrate.
// Kit 0.31.11 prepends './' when reopening snapshots; a Windows drive-absolute
// output path therefore fails on the second generation. Keep the destination
// package-anchored while presenting Kit with a cwd-relative path.
const output = relative(process.cwd(), resolve(__dirname, "migrations"));
if (isAbsolute(output)) throw new Error("Run generation from the repository drive.");
export default defineConfig({
  dialect: "postgresql",
  schema: resolve(__dirname, "src/schema/index.ts").replaceAll("\\", "/"),
  out: output.replaceAll("\\", "/"),
  migrations: { schema: "drizzle", table: "__drizzle_migrations" },
});
