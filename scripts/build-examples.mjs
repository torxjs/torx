/**
 * Builds every template in examples/ into examples/output/.
 * The outputs are committed, so a change to Torx or to an example shows up in the diff.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { compileFile } from "../dist/index.js";

const examples = path.join(import.meta.dirname, "../examples");
const output = path.join(examples, "output");

await mkdir(output, { recursive: true });

const files = await readdir(examples);
const templates = files.filter(file => file.endsWith(".torx"));

for (const template of templates) {
   const name = path.basename(template, ".torx");

   await writeFile(path.join(output, name), await compileFile(path.join(examples, template)));

   console.log(`Built examples/output/${name}`);
}
