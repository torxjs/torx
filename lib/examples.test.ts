import { compileFile } from ".";
import * as fs from "fs";
import * as path from "path";

/**
 * Compares each example with its saved output in examples/output.
 * After an intended change, run `npm run examples` and review the diff.
 */
describe("examples", () => {
   const examples = path.join(__dirname, "../examples");
   const output = path.join(examples, "output");
   const templates = fs.readdirSync(examples).filter(file => file.endsWith(".torx"));
   const outputNames = templates.map(template => path.basename(template, ".torx"));

   it("has one saved output for each example", () => {
      expect(fs.readdirSync(output).sort()).toEqual(outputNames.sort());
   });

   it.each(templates)("%s matches its saved output", async template => {
      const saved = fs.readFileSync(path.join(output, path.basename(template, ".torx")), "utf8");

      await expect(compileFile(path.join(examples, template))).resolves.toBe(saved);
   });
});
