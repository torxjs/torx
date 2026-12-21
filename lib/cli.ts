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
 */

export interface CliOptions {
   input?: string;
   out?: string;
   data?: string;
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
   "  -v, --version       print the torx version",
   "  -h, --help          print this help",
   "",
   "Examples:",
   "  torx page.html.torx -o page.html",
   "  torx email.torx -d customer.json -o email.html",
   "  torx page.html.torx > page.html",
   "  torx src -o dist",
].join("\n");

/**
 * Parse command line arguments. Throws a string describing the first invalid argument.
 * @param args - arguments after the program name
 */
export function parseArgs(args: string[]): CliOptions {
   const options: CliOptions = { help: false, version: false };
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

/**
 * Compile a template and write the output to a file.
 */
async function buildFile(input: string, out: string, data: any): Promise<void> {
   const startTime = performance.now();
   const output = await compileFile(input, data);

   fs.mkdirSync(path.dirname(out), { recursive: true });
   fs.writeFileSync(out, output);

   const buildTime = (performance.now() - startTime).toFixed();

   console.log(`BUILD: ${out} (${buildTime} ms)`);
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
async function buildFolder(
   folder: string,
   out: string | undefined,
   data: any,
): Promise<boolean> {
   if (!out) {
      throw `'${folder}' is a folder. Use --out to set the output folder.`;
   }

   const templates = findTemplates(folder, out);

   if (templates.length === 0) {
      throw `No templates named like 'page.html.torx' in '${folder}'`;
   }

   let isComplete = true;

   for (const template of templates) {
      try {
         await buildFile(
            path.join(folder, template),
            path.join(out, outputName(template)),
            data,
         );
      } catch (error) {
         console.error("ERROR: " + formatError(error));
         isComplete = false;
      }
   }

   return isComplete;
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
 * @returns the process exit code
 */
export async function run(args: string[]): Promise<number> {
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
      const data = options.data ? readData(options.data) : {};
      if (isFolder(options.input)) {
         const isComplete = await buildFolder(options.input, options.out, data);
         return isComplete ? 0 : 1;
      }
      if (options.out) {
         await buildFile(options.input, options.out, data);
      } else {
         process.stdout.write(await compileFile(options.input, data));
      }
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
