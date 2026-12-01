import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { rootNodeFromAnchor } from "@codama/nodes-from-anchor";
import { renderVisitor } from "@codama/renderers-js";
import { createFromRoot } from "codama";

const idl = JSON.parse(await readFile(new URL("../../target/idl/labelvault.json", import.meta.url), "utf8"));
const codama = createFromRoot(rootNodeFromAnchor(idl));
await codama.accept(renderVisitor(fileURLToPath(new URL("..", import.meta.url)), {
  generatedFolder: "shared/generated", syncPackageJson: false, kitImportStrategy: "rootOnly",
}));
