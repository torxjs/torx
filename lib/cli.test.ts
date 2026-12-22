import { parseArgs, run } from "./cli";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

describe("cli", () => {
   describe("parseArgs", () => {
      it("accepts an input file", () => {
         expect(parseArgs(["page.torx"])).toMatchObject({
            input: "page.torx",
            help: false,
            version: false,
         });
      });

      it("accepts --out and --data in any order", () => {
         expect(
            parseArgs(["-o", "page.html", "page.torx", "--data", "data.json"]),
         ).toMatchObject({
            input: "page.torx",
            out: "page.html",
            data: "data.json",
         });
      });

      it("accepts help and version flags", () => {
         expect(parseArgs(["-h"]).help).toBe(true);
         expect(parseArgs(["--version"]).version).toBe(true);
      });

      it("rejects a second positional argument", () => {
         expect(() => parseArgs(["page.torx", "page.html"])).toThrow();
      });

      it("rejects unknown options and missing option values", () => {
         expect(() => parseArgs(["--unknown", "page.torx"])).toThrow();
         expect(() => parseArgs(["page.torx", "-o"])).toThrow();
         expect(() =>
            parseArgs(["page.torx", "-o", "-d", "data.json"]),
         ).toThrow();
      });
   });

   describe("run", () => {
      let directory: string;
      let log: jest.SpyInstance;
      let error: jest.SpyInstance;
      let stdout: jest.SpyInstance;

      beforeEach(() => {
         directory = fs.mkdtempSync(path.join(os.tmpdir(), "torx-"));
         log = jest.spyOn(console, "log").mockImplementation(() => undefined);
         error = jest
            .spyOn(console, "error")
            .mockImplementation(() => undefined);
         stdout = jest
            .spyOn(process.stdout, "write")
            .mockImplementation(() => true);
      });

      afterEach(() => {
         fs.rmSync(directory, { recursive: true, force: true });
         jest.restoreAllMocks();
      });

      it("prints to stdout by default", async () => {
         const input = path.join(directory, "page.torx");
         fs.writeFileSync(input, "<h1>@title</h1>");
         const data = path.join(directory, "data.json");
         fs.writeFileSync(data, JSON.stringify({ title: "Hello" }));
         await expect(run([input, "-d", data])).resolves.toBe(0);
         expect(stdout).toHaveBeenCalledWith("<h1>Hello</h1>");
      });

      it("writes the output file and creates its directory", async () => {
         const input = path.join(directory, "page.torx");
         fs.writeFileSync(input, "@(1 + 1)");
         const out = path.join(directory, "dist", "page.html");
         await expect(run([input, "-o", out])).resolves.toBe(0);
         expect(fs.readFileSync(out, "utf8")).toBe("2");
         expect(log).toHaveBeenCalledWith(expect.stringContaining("BUILD:"));
      });

      it("returns 1 with an error for a missing file", async () => {
         await expect(
            run([path.join(directory, "missing.torx")]),
         ).resolves.toBe(1);
         expect(error).toHaveBeenCalledWith(
            expect.stringContaining("No file exists"),
         );
      });

      it("returns 1 with a position for a template error", async () => {
         const input = path.join(directory, "bad.torx");
         fs.writeFileSync(input, "<p>\n@if (x) {\n");
         await expect(run([input])).resolves.toBe(1);
         expect(error).toHaveBeenCalledWith(
            expect.stringContaining(`${input}:2:8`),
         );
      });

      it("returns 1 when no input is given", async () => {
         await expect(run([])).resolves.toBe(1);
      });

      describe("with a folder", () => {
         const write = (name: string, text: string) => {
            const file = path.join(directory, name);

            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text);
         };

         const read = (name: string) =>
            fs.readFileSync(path.join(directory, name), "utf8");
         const list = (folder: string) =>
            fs.readdirSync(path.join(directory, folder)).sort();
         const build = (...args: string[]) =>
            run([
               path.join(directory, "src"),
               "-o",
               path.join(directory, "dist"),
               ...args,
            ]);

         it("builds templates and keeps subfolders", async () => {
            write(
               "src/page.html.torx",
               '@include("header.torx", { title }) @title',
            );
            write("src/header.torx", "<h1>@title</h1>");
            write("src/icons/dot.min.svg.torx", "@(1 + 1)");
            write("src/notes.txt", "@title");
            write("data.json", '{ "title": "Hello" }');

            await expect(
               build("-d", path.join(directory, "data.json")),
            ).resolves.toBe(0);

            expect(list("dist")).toEqual(["icons", "page.html"]);
            expect(read("dist/page.html")).toBe("<h1>Hello</h1> Hello");
            expect(read("dist/icons/dot.min.svg")).toBe("2");
         });

         it("skips node_modules and the output folder", async () => {
            write("src/a.txt.torx", "a");
            write("src/node_modules/b.txt.torx", "b");
            write("src/dist/c.txt.torx", "c");

            const source = path.join(directory, "src");

            await expect(
               run([source, "-o", path.join(source, "dist")]),
            ).resolves.toBe(0);

            expect(list("src/dist")).toEqual(["a.txt", "c.txt.torx"]);
         });

         it("builds the rest and returns 1 when a template fails", async () => {
            write("src/a.txt.torx", "@if (");
            write("src/b.txt.torx", "b");

            await expect(build()).resolves.toBe(1);

            expect(list("dist")).toEqual(["b.txt"]);
            expect(error).toHaveBeenCalledWith(
               expect.stringContaining("a.txt.torx:1"),
            );
         });

         it("returns 1 without an output folder or without templates", async () => {
            write("src/header.torx", "a");

            await expect(run([path.join(directory, "src")])).resolves.toBe(1);
            expect(error).toHaveBeenCalledWith(
               expect.stringContaining("Use --out"),
            );

            await expect(build()).resolves.toBe(1);
            expect(error).toHaveBeenCalledWith(
               expect.stringContaining("No templates"),
            );
         });
      });

      describe("with --watch", () => {
         let controller: AbortController;

         beforeEach(() => {
            controller = new AbortController();
         });

         afterEach(() => controller.abort());

         const inside = (name: string) => path.join(directory, name);
         const write = (name: string, text: string) =>
            fs.writeFileSync(inside(name), text);
         const read = (name: string) => fs.readFileSync(inside(name), "utf8");
         const watch = (...args: string[]) =>
            run([...args, "--watch"], controller.signal);

         // Resolves when a message that contains the text is printed
         const printed = (spy: jest.SpyInstance, text: string) =>
            new Promise<void>(resolve => {
               spy.mockImplementation((message: string) => {
                  if (message.includes(text)) {
                     resolve();
                  }
               });
            });

         it("builds again when the template or an include changes", async () => {
            write("page.txt.torx", '@include("part.torx") 1');
            write("part.torx", "a");

            const out = inside("page.txt");

            await expect(watch(inside("page.txt.torx"), "-o", out)).resolves.toBe(0);
            expect(read("page.txt")).toBe("a 1");

            const templateBuilt = printed(log, "BUILD:");
            write("page.txt.torx", '@include("part.torx") 2');
            await templateBuilt;
            expect(read("page.txt")).toBe("a 2");

            const includeBuilt = printed(log, "BUILD:");
            write("part.torx", "b");
            await includeBuilt;
            expect(read("page.txt")).toBe("b 2");
         });

         it("keeps watching after an error", async () => {
            write("page.txt.torx", "@if (");

            await watch(inside("page.txt.torx"), "-o", inside("page.txt"));
            expect(error).toHaveBeenCalledWith(
               expect.stringContaining("page.txt.torx:1"),
            );

            const built = printed(log, "BUILD:");
            write("page.txt.torx", "fixed");
            await built;
            expect(read("page.txt")).toBe("fixed");
         });

         it("builds a folder again when the data file changes", async () => {
            fs.mkdirSync(inside("src"));
            write("src/page.txt.torx", "@title");
            write("data.json", '{ "title": "a" }');

            await watch(inside("src"), "-o", inside("dist"), "-d", inside("data.json"));
            expect(read("dist/page.txt")).toBe("a");

            const built = printed(log, "BUILD:");
            write("data.json", '{ "title": "b" }');
            await built;
            expect(read("dist/page.txt")).toBe("b");
         });

         it("returns 1 without an output path or an existing input", async () => {
            write("page.txt.torx", "a");

            await expect(watch(inside("page.txt.torx"))).resolves.toBe(1);
            await expect(watch(inside("missing.torx"), "-o", inside("a"))).resolves.toBe(1);
         });
      });
   });
});
