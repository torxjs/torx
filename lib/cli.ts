#!/usr/bin/env node

import * as fs from "fs";
import * as path from "path";
import { performance } from "perf_hooks";
import { compileFile, TorxError } from ".";

/**
 * Usage:
 *   torx <input.torx>                       print the output to stdout
 *   torx <input.torx> -o <output>           write the output to a file
 *   torx <input.torx> -d <data.json>        pass values from a JSON file into the template
 *   torx <folder> -o <folder>               build every template in a folder
 *   torx <input> -o <output> -w             build again when a file changes
 */

export interface CliOptions {
   input?: string;
   out?: string;
   data?: string;
   watch: boolean;
   help: boolean;
   version: boolean;
}

/** Folders that never hold templates of their own. */
const SKIPPED_FOLDERS = ["node_modules", ".git"];

export const HELP_TEXT = [
   "Usage: torx <input> [options]",
   "",
   "Compile a Torx template. The output is printed to stdout unless --out is given.",
   "",
   "When the input is a folder, every template in it is built into the --out folder.",
   "The output is named after the template: page.html.torx becomes page.html.",
   "Templates without a file type, such as header.torx, are skipped. Use them with @include.",
   "",
   "Options:",
   "  -o, --out <path>    write the output to this file or folder",
   "  -d, --data <path>   JSON file with values available in the template",
   "  -w, --watch         build again when a file in the input folder changes",
   "  -v, --version       print the torx version",
   "  -h, --help          print this help",
   "",
   "Examples:",
   "  torx page.html.torx -o page.html",
   "  torx email.torx -d customer.json -o email.html",
   "  torx page.html.torx > page.html",
   "  torx src -o dist",
   "  torx src -o dist --watch",
].join("\n");

/**
 * Parse command line arguments. Throws a string describing the first invalid argument.
 * @param args - arguments after the program name
 */
export function parseArgs(args: string[]): CliOptions {
   const options: CliOptions = { watch: false, help: false, version: false };
   for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      switch (arg) {
         case "-h":
         case "--help":
            options.help = true;
            break;
         case "-v":
         case "--version":
            options.version = true;
            break;
         case "-w":
         case "--watch":
            options.watch = true;
            break;
         case "-o":
         case "--out":
         case "-d":
         case "--data": {
            const value = args[index + 1];
            if (value === undefined || value.startsWith("-")) {
               throw `${arg} requires a file path`;
            }
            if (arg === "-o" || arg === "--out") {
               options.out = value;
            } else {
               options.data = value;
            }
            index++;
            break;
         }
         default:
            if (arg.startsWith("-")) {
               throw `Unknown option '${arg}'`;
            }
            if (options.input !== undefined) {
               throw `Unexpected argument '${arg}'. Use --out to set the output path.`;
            }
            options.input = arg;
            break;
      }
   }
   return options;
}

/**
 * Read and parse the JSON data file.
 */
function readData(dataPath: string): any {
   let text: string;
   try {
      text = fs.readFileSync(dataPath, "utf8");
   } catch {
      throw `Could not read data file '${dataPath}'`;
   }
   try {
      return JSON.parse(text);
   } catch (error: any) {
      throw `Could not parse '${dataPath}' as JSON: ${error?.message ?? error}`;
   }
}

/** The last output or error for each output path, so watching only reports what changed. */
type Results = Map<string, string>;

/**
 * Remember the result for an output path.
 * @returns whether it differs from the last one
 */
function isNewResult(results: Results, out: string, result: string): boolean {
   const key = path.resolve(out);
   const isNew = results.get(key) !== result;

   results.set(key, result);

   return isNew;
}

/**
 * Compile a template and write the output to a file. Errors are printed.
 * @returns whether the file was built
 */
async function buildFile(input: string, out: string, data: any, results: Results): Promise<boolean> {
   const startTime = performance.now();

   try {
      const output = await compileFile(input, data);

      if (isNewResult(results, out, output)) {
         fs.mkdirSync(path.dirname(out), { recursive: true });
         fs.writeFileSync(out, output);

         const buildTime = (performance.now() - startTime).toFixed();

         console.log(`BUILD: ${out} (${buildTime} ms)`);
      }

      return true;
   } catch (error) {
      const message = "ERROR: " + formatError(error);

      if (isNewResult(results, out, message)) {
         console.error(message);
      }

      return false;
   }
}

/**
 * Find the templates in a folder and its subfolders that are built into files of their own.
 * @param skippedFolder - the output folder, in case it is inside the input folder
 * @returns paths relative to the folder
 */
function findTemplates(folder: string, skippedFolder: string): string[] {
   const entries = fs.readdirSync(folder, { withFileTypes: true });

   return entries.flatMap(entry => {
      const entryPath = path.join(folder, entry.name);

      if (entry.isDirectory()) {
         const isSkipped =
            SKIPPED_FOLDERS.includes(entry.name) ||
            path.resolve(entryPath) === path.resolve(skippedFolder);

         if (isSkipped) {
            return [];
         }

         return findTemplates(entryPath, skippedFolder).map(template =>
            path.join(entry.name, template),
         );
      }

      const isTemplate = entry.name.endsWith(".torx");
      const hasFileType = path.extname(outputName(entry.name)) !== "";

      return isTemplate && hasFileType ? [entry.name] : [];
   });
}

/**
 * Name the output after its template: `page.html.torx` becomes `page.html`.
 */
function outputName(template: string): string {
   return template.replace(/\.torx$/, "");
}

/**
 * Build every template in a folder. A template that fails does not stop the others.
 * @returns whether all templates were built
 */
async function buildFolder(folder: string, out: string, data: any, results: Results): Promise<boolean> {
   const templates = findTemplates(folder, out);

   if (templates.length === 0) {
      throw `No templates named like 'page.html.torx' in '${folder}'`;
   }

   let isComplete = true;

   for (const template of templates) {
      const input = path.join(folder, template);
      const isBuilt = await buildFile(input, path.join(out, outputName(template)), data, results);

      isComplete = isComplete && isBuilt;
   }

   return isComplete;
}

/**
 * Build the input file or folder into the output path. Errors are printed.
 * @returns whether everything was built
 */
async function build(input: string, out: string, dataPath: string | undefined, results: Results): Promise<boolean> {
   try {
      const data = dataPath ? readData(dataPath) : {};

      return isFolder(input)
         ? await buildFolder(input, out, data, results)
         : await buildFile(input, out, data, results);
   } catch (error) {
      console.error("ERROR: " + formatError(error));

      return false;
   }
}

/**
 * Build, then build again whenever a file changes in the folder of the input or the data file.
 * @param signal - stops watching
 */
async function watch(
   input: string,
   out: string,
   dataPath: string | undefined,
   signal?: AbortSignal,
): Promise<void> {
   const results: Results = new Map();
   let isBuilding = false;
   let isOutdated = false;

   // A change during a build starts one more build after it
   const rebuild = async (): Promise<void> => {
      isOutdated = true;

      if (isBuilding) {
         return;
      }

      isBuilding = true;

      while (isOutdated) {
         isOutdated = false;
         await build(input, out, dataPath, results);
      }

      isBuilding = false;
   };

   const inputFolder = isFolder(input) ? input : path.dirname(input);

   fs.watch(inputFolder, { recursive: true, signal }, (_event, name) => {
      const changed = path.resolve(inputFolder, name ?? "");
      const isOutput = results.has(changed);
      const isSkipped = (name ?? "").split(path.sep).some(part => SKIPPED_FOLDERS.includes(part));

      if (!isOutput && !isSkipped) {
         rebuild();
      }
   });

   if (dataPath) {
      fs.watch(path.dirname(dataPath), { signal }, (_event, name) => {
         if (name === path.basename(dataPath)) {
            rebuild();
         }
      });
   }

   await rebuild();

   console.log(`WATCH: ${inputFolder} (press Ctrl+C to stop)`);
}

function isFolder(input: string): boolean {
   return fs.statSync(input, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/**
 * Turn any thrown value into a message for the terminal.
 */
function formatError(error: unknown): string {
   if (error instanceof TorxError) {
      return error.toString();
   }
   if (error instanceof Error) {
      return `${error.name}: ${error.message}`;
   }
   return String(error);
}

/**
 * Run the command line interface.
 * @param args - arguments after the program name
 * @param signal - stops --watch
 * @returns the process exit code
 */
export async function run(args: string[], signal?: AbortSignal): Promise<number> {
   let options: CliOptions;
   try {
      options = parseArgs(args);
   } catch (error) {
      console.error(`ERROR: ${formatError(error)}\n`);
      console.error(HELP_TEXT);
      return 1;
   }
   if (options.help) {
      console.log(HELP_TEXT);
      return 0;
   }
   if (options.version) {
      console.log("torx@" + require("../package.json").version);
      return 0;
   }
   if (!options.input) {
      console.error("ERROR: An input file or folder is required.\n");
      console.error(HELP_TEXT);
      return 1;
   }

   try {
      if (options.watch) {
         if (!options.out) {
            throw "--watch needs --out to set the output path.";
         }
         if (!fs.existsSync(options.input)) {
            throw `No file or folder exists at '${options.input}'`;
         }
         await watch(options.input, options.out, options.data, signal);
         return 0;
      }
      if (options.out) {
         const isComplete = await build(options.input, options.out, options.data, new Map());
         return isComplete ? 0 : 1;
      }
      if (isFolder(options.input)) {
         throw `'${options.input}' is a folder. Use --out to set the output folder.`;
      }
      const data = options.data ? readData(options.data) : {};
      process.stdout.write(await compileFile(options.input, data));
      return 0;
   } catch (error) {
      console.error("ERROR: " + formatError(error));
      return 1;
   }
}

if (require.main === module) {
   run(process.argv.slice(2)).then(code => {
      process.exitCode = code;
   });
}
