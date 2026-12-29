import { readFile } from "node:fs/promises";
import { database } from "../server/database";

try {
  const sql = await readFile(
    new URL("../../supabase/migrations/202612290001_workspace.sql", import.meta.url),
    "utf8",
  );
  await database(1)(sql);
  console.log("Installed private LabelVault workspace schema.");
  process.exit(0);
} catch (error) {
  console.error(
    "Workspace migration failed.",
    (error as { code?: string }).code || "Check the database connection.",
  );
  process.exit(1);
}
