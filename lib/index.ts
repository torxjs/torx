/**
 * Created by stephen-ullom 9/5/2021
 * @file Torx templating engine. {@link http://torxjs.com}
 * @author Stephen Ullom
 * @project Torx
 */

import * as fs from "fs";
import * as ts from "typescript";
import * as path from "path";

import { TorxError } from "./torx-error";

export { TorxError } from "./torx-error";

const AsyncFunction: FunctionConstructor = Object.getPrototypeOf(async function () {}).constructor;

/** Keywords that start a control block: `@if (...) { ... }` */
const CONTROL_KEYWORDS = ["if", "for", "while", "function", "try"];

/** Words that continue a control block after its closing bracket. */
const CONTINUATION_PATTERN = /^\s*(else\s+if|else|catch|finally)(?=[\s({])/;

const IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*$/;

const RESERVED_WORDS = new Set([
   "await",
   "break",
   "case",
   "catch",
   "class",
   "const",
   "continue",
   "debugger",
   "default",
   "delete",
   "do",
   "else",
   "enum",
   "export",
   "extends",
   "false",
   "finally",
   "for",
   "function",
   "if",
   "implements",
   "import",
   "in",
   "instanceof",
   "interface",
   "let",
   "new",
   "null",
   "package",
   "private",
   "protected",
   "public",
   "return",
   "static",
   "super",
   "switch",
   "this",
   "throw",
   "true",
   "try",
   "typeof",
   "var",
   "void",
   "while",
   "with",
   "yield",
]);

/**
 * Callback for Express.
 * @callback expressCallback
 * @param {any} error
 * @param {string} response
 */

/**
 * Torx template engine for Express.
 * @param {string} filePath
 * @param {any} options
 * @param {expressCallback} callback
 */
export function express(filePath: string, options: any, callback: (error: any, output?: string) => void): void {
   compileFile(filePath, options)
      .then(output => callback(null, output))
      .catch(error => callback(error));
}

/**
 * Compile Torx template code
 * @param {string} torx - Torx template code
 * @param {any} [data] - optional values to pass into the template
 * @param {string} [filePath] - the path to the source file
 * @returns {Promise<string>}
 */
export async function compile(torx: string, data: any = {}, filePath = ""): Promise<string> {
   if (!torx.includes("@")) {
      return torx;
   }
   const functionNames = new Set(Array.from(torx.matchAll(FUNCTION_NAME_PATTERN), match => match[1]));
   const script = await transpile(torx, { filePath, root: torx, offset: 0, functionNames });
   const filePathLiteral = JSON.stringify(filePath);
   const input = [
      "return (async () => {",
      generateScriptVariables(data),
      "let __output = ''; ",
      "const print = (text) => { __output += text; return text; }; ",
      "const __value = async (value) => (await value) ?? ''; ",
      `const __include = async (path, data = {}) => __data.dropLastNewline(await __data.compileFile(path, data, ${filePathLiteral})); `,
      `const file = (path, encoding) => __data.readFile(path, encoding, ${filePathLiteral}); `,
      "print(" + script + "); ",
      "return __output; ",
      "})();",
   ];
   const result = ts.transpileModule(input.join(""), {
      reportDiagnostics: true,
      compilerOptions: {
         target: ts.ScriptTarget.ES2020,
         module: ts.ModuleKind.ESNext,
      },
   });
   const diagnostic = result.diagnostics?.[0];
   if (diagnostic) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
      throw new TorxError(`TypeScript: ${message}`, { fileName: filePath || undefined });
   }
   const torxFunction = new AsyncFunction("__data", result.outputText);
   try {
      return await torxFunction({ data: data ?? {}, compileFile, readFile, dropLastNewline, indentLines });
   } catch (error) {
      if (error instanceof TorxError && !error.fileName && filePath) {
         error.fileName = filePath;
      }
      throw error;
   }
}

/**
 * Compile a Torx file and return the output.
 * @param filePath - file path to Torx file
 * @param data - optional values to pass into the template
 * @param parentFilePath - path of parent file, used to resolve a relative filePath
 * @returns {Promise<string>}
 */
export async function compileFile(filePath: string, data: any = {}, parentFilePath?: string): Promise<string> {
   if (parentFilePath) {
      filePath = path.join(path.dirname(parentFilePath), filePath);
   }
   let text: string;
   try {
      text = await fs.promises.readFile(filePath, "utf8");
   } catch (error: any) {
      if (error?.code === "ENOENT") {
         throw new TorxError(`No file exists at '${filePath}'`, { fileName: parentFilePath });
      }
      throw new TorxError(`Could not read file '${filePath}': ${error?.message ?? error}`, {
         fileName: parentFilePath,
      });
   }
   try {
      return await compile(text, data, filePath);
   } catch (error) {
      if (error instanceof TorxError && !error.fileName) {
         error.fileName = filePath;
      }
      throw error;
   }
}

/**
 * Get text content of a file, relative to the template that calls it.
 */
function readFile(filePath: string, encoding: BufferEncoding = "utf-8", parentPath?: string): string {
   if (parentPath) {
      filePath = path.join(path.dirname(parentPath), filePath);
   }
   return fs.readFileSync(filePath, encoding);
}

/**
 * Declare each data key as a variable in the template scope.
 * Values are read from the data object at runtime, so functions, dates and
 * other non-JSON values are passed through unchanged.
 */
function generateScriptVariables(data: any): string {
   let output = "";
   if (data && typeof data === "object") {
      Object.keys(data).forEach(key => {
         if (IDENTIFIER_PATTERN.test(key) && !RESERVED_WORDS.has(key)) {
            output += `var ${key} = __data.data[${JSON.stringify(key)}]; `;
         }
      });
   }
   return output;
}

/** Matches the name in `@function name(...)`. */
const FUNCTION_NAME_PATTERN = /@function\s+([A-Za-z_$][\w$]*)/g;

/** Where a piece of template text sits inside the original source. */
interface TranspileContext {
   filePath: string;
   /** The complete source, for error messages. */
   root: string;
   /** Index of the current text within root. */
   offset: number;
   /** Names of the functions declared with @function in this template. */
   functionNames: Set<string>;
   /** Number of characters to remove from the start of each line, so block content lines up with its block. */
   dedent?: number;
   /** Whether the current text begins at the start of a line. */
   startsLine?: boolean;
}

/**
 * Escape text so it can be placed inside a JavaScript template literal.
 */
function escapeText(text: string): string {
   return text.replace(/[\\`]/g, "\\$&").replace(/\$\{/g, "\\${").replace(/\r/g, "\\r");
}

/**
 * Remove the newline that follows an opening bracket and the indentation
 * that precedes a closing bracket, so block content lines up with the output.
 */
function trimBlockContent(content: string): string {
   return content.replace(/^\r?\n/, "").replace(/(\r?\n)[ \t]*$/, "$1");
}

/**
 * Remove up to `dedent` characters of indentation from each line of template text.
 * @param {boolean} startsLine - whether the text begins at the start of a line
 */
function dedentText(text: string, dedent: number, startsLine: boolean): string {
   if (dedent === 0) {
      return text;
   }
   const indent = `[ \\t]{1,${dedent}}`;
   const dedented = text.replace(new RegExp(`\\n${indent}`, "g"), "\n");
   return startsLine ? dedented.replace(new RegExp(`^${indent}`), "") : dedented;
}

/**
 * Indentation of the line that contains the index.
 */
function indentAt(text: string, index: number): number {
   const lineStart = text.lastIndexOf("\n", index - 1) + 1;
   return text.substring(lineStart).search(/[^ \t]|$/);
}

/**
 * Smallest indentation of the lines in a block's content, or undefined when it has no lines of its own.
 * Blank lines are ignored, and so are lines inside code and comments, which are not template text.
 */
function contentIndent(content: string): number | undefined {
   let smallest: number | undefined;
   let index = 0;
   while (index < content.length) {
      const char = content.charAt(index);
      if (char === "@") {
         index += skipTextExpression(content.substring(index));
         continue;
      }
      index++;
      if (char === "\n") {
         const [indent] = content.substring(index).match(/^[ \t]*/) ?? [""];
         const nextChar = content.charAt(index + indent.length);
         const isBlank = nextChar === "" || nextChar === "\r" || nextChar === "\n";
         if (!isBlank) {
            smallest = Math.min(smallest ?? indent.length, indent.length);
         }
      }
   }
   return smallest;
}

/**
 * Remove one newline from the end of the text. Functions and includes are printed in the middle of a line,
 * which has its own line ending, so theirs would leave an empty line.
 */
function dropLastNewline(text: string): string {
   return text.replace(/\r?\n$/, "");
}

/**
 * Indent every line after the first, which is already indented by the template. Blank lines stay empty.
 */
function indentLines(text: string, indent: string): string {
   return String(text).replace(/\n(?=[^\r\n])/g, () => "\n" + indent);
}

/**
 * Length of a newline at the start of the text and one blank line after it, or 0.
 */
function separatorLength(text: string): number {
   const match = text.match(/^\r?\n(?:[ \t]*\r?\n)?/);
   return match ? match[0].length : 0;
}

/**
 * Length of a newline at the start of the text, or 0.
 */
function newlineLength(text: string): number {
   const match = text.match(/^\r?\n/);
   return match ? match[0].length : 0;
}

/**
 * Transpile a Torx document into a TypeScript expression.
 * @param {string} source - text containing Torx syntax
 * @param {TranspileContext} context - source position and file information
 */
async function transpile(source: string, context: TranspileContext): Promise<string> {
   const fail = (message: string, index: number): TorxError => generateTorxError(message, context, index);
   const pairAt = (index: number, mode: PairMode): string => {
      try {
         return getMatchingPair(source.substring(index), mode);
      } catch (error) {
         throw fail(error instanceof Error ? error.message : String(error), index);
      }
   };
   const dedent = context.dedent ?? 0;
   // Text of the output between two indexes, without the indentation that belongs to the surrounding blocks
   const textBetween = (start: number, end?: number): string => {
      const startsLine = start === 0 ? context.startsLine === true : source.charAt(start - 1) === "\n";
      return dedentText(source.substring(start, end), dedent, startsLine);
   };
   // Transpile the text between a pair of brackets, lined up with the block that starts at symbolPos
   const nested = (bracketPair: string, bracketIndex: number, symbolPos: number): Promise<string> => {
      const inner = bracketPair.substring(1, bracketPair.length - 1);
      const startsLine = newlineLength(inner) > 0;
      const blockIndent = indentAt(source, symbolPos);
      // Content that starts right after the bracket is not laid out as a block, so it stays as written
      const isOnOwnLines = /^[ \t]*\r?\n/.test(inner);
      const innerIndent = isOnOwnLines ? contentIndent(inner) : undefined;
      const extraIndent = innerIndent === undefined ? 0 : innerIndent - blockIndent;
      return transpile(trimBlockContent(inner), {
         ...context,
         offset: context.offset + bracketIndex + 1,
         dedent: dedent + Math.max(0, extraIndent),
         startsLine,
      });
   };
   // Length of the line breaks to drop after a block that prints nothing itself. On its own line, that
   // includes one blank line, so the space that sets code apart in the template is not in the output.
   const silentBlockEnding = (symbolPos: number, end: number): number => {
      const following = source.substring(end);
      return startsOwnLine(symbolPos) ? separatorLength(following) : newlineLength(following);
   };
   // Whether only indentation comes before the symbol on its line
   const startsOwnLine = (symbolPos: number): boolean => {
      const lineStart = source.lastIndexOf("\n", symbolPos - 1) + 1;
      const isLineStart = lineStart > 0 || (context.startsLine ?? true);
      return isLineStart && source.substring(lineStart, symbolPos).trim() === "";
   };
   // Line up the output of a function or include with the line it starts, however many lines it prints
   const linedUp = (expression: string, symbolPos: number): string => {
      const lineStart = source.lastIndexOf("\n", symbolPos - 1) + 1;
      const indent = source.substring(lineStart, symbolPos).substring(dedent);
      if (indent === "" || !startsOwnLine(symbolPos)) {
         return expression;
      }
      return `__data.indentLines(${expression}, ${JSON.stringify(indent)})`;
   };
   // Drop the line of a comment that has nothing else on it. Returns the length of the line breaks to skip.
   const dropCommentLine = (symbolPos: number, end: number): number => {
      const isAlone = startsOwnLine(symbolPos) && /^(\r?\n|$)/.test(source.substring(end));
      if (!isAlone) {
         return 0;
      }
      dropIndent(symbolPos);
      return separatorLength(source.substring(end));
   };
   // Drop the indentation before a block that starts its own line, so it is not repeated in the output
   const dropIndent = (symbolPos: number): void => {
      const lineStart = source.lastIndexOf("\n", symbolPos - 1) + 1;
      const sourceIndent = source.substring(lineStart, symbolPos);
      const indent = sourceIndent.substring(dedent);
      if (indent.length > 0 && /^[ \t]+$/.test(sourceIndent) && output.endsWith(indent)) {
         output = output.slice(0, -indent.length);
      }
   };

   let output = "`";
   let index = 0;
   let commentDepth = 0;
   let commentStart = 0;

   while (index < source.length) {
      const symbolPos = source.indexOf("@", index);
      if (symbolPos < 0) {
         if (commentDepth === 0) {
            output += escapeText(textBetween(index));
         }
         index = source.length;
         break;
      }
      if (commentDepth === 0) {
         output += escapeText(textBetween(index, symbolPos));
      }
      index = symbolPos + 1;
      const char = source.charAt(index);

      if (char === "*") {
         // Begin multiline comment
         if (commentDepth === 0) {
            commentStart = symbolPos;
         }
         commentDepth++;
         index++;
         continue;
      }
      if (commentDepth > 0) {
         if (source.charAt(symbolPos - 1) === "*") {
            // End multiline comment
            commentDepth--;
            if (commentDepth === 0) {
               index += dropCommentLine(commentStart, index);
            }
         }
         continue;
      }

      switch (char) {
         case "@": {
            // Escape with @@
            output += "@";
            index++;
            break;
         }
         case "/": {
            // Single line comment
            const endOfLine = source.indexOf("\n", index);
            index = endOfLine < 0 ? source.length : endOfLine;
            // A Windows line ending starts one character before the newline
            if (source.charAt(index - 1) === "\r") {
               index--;
            }
            index += dropCommentLine(symbolPos, index);
            break;
         }
         case "(": {
            // Explicit expression
            const group = pairAt(index, "code");
            output += "` + (await __value(" + group + ")) + `";
            index += group.length;
            break;
         }
         case "{": {
            // Code block
            dropIndent(symbolPos);
            const block = pairAt(index, "code");
            output += "`); " + block.substring(1, block.length - 1) + " print(`";
            index += block.length;
            index += silentBlockEnding(symbolPos, index);
            break;
         }
         default: {
            const match = source.substring(index).match(/^[A-Za-z_$][\w$]*/);
            if (!match) {
               throw fail(char ? `Unexpected token '${char}' after @` : "Unexpected end of template after @", index);
            }
            const word = match[0];
            if (CONTROL_KEYWORDS.includes(word)) {
               dropIndent(symbolPos);
               // Find the opening bracket, skipping the (...) group so brackets inside it are ignored
               let openBracketIndex: number;
               if (word === "try") {
                  openBracketIndex = source.indexOf("{", index);
               } else {
                  const groupIndex = source.indexOf("(", index);
                  if (groupIndex < 0) {
                     throw fail(`Expecting ( after @${word}`, index);
                  }
                  const groupText = pairAt(groupIndex, "code");
                  openBracketIndex = source.indexOf("{", groupIndex + groupText.length);
               }
               if (openBracketIndex < 0) {
                  throw fail(`Expecting { after @${word}`, index);
               }
               const controlText = source.substring(index, openBracketIndex);
               const bracketPair = pairAt(openBracketIndex, "text");
               index = openBracketIndex + bracketPair.length;
               const script = await nested(bracketPair, openBracketIndex, symbolPos);

               switch (word) {
                  case "function": {
                     // Functions collect their own output and return it
                     const endsOnOwnLine = /\n[ \t]*\}$/.test(bracketPair);
                     const result = endsOnOwnLine ? "__data.dropLastNewline(__output)" : "__output";
                     output +=
                        "`); async " +
                        controlText +
                        "{ let __output = ''; const print = (text) => { __output += text; return text; }; " +
                        `print(${script}); return ${result}; } print(\``;
                     break;
                  }
                  case "if":
                  case "try": {
                     output += "`); " + controlText + `{ print(${script}); }`;
                     // Continue with else, else if, catch and finally blocks
                     let continuation = source.substring(index).match(CONTINUATION_PATTERN);
                     while (continuation) {
                        let cursor = index + continuation[0].length;
                        const nextChar = source.substring(cursor).match(/^\s*(.)/)?.[1];
                        if (nextChar === "(") {
                           const groupIndex = source.indexOf("(", cursor);
                           cursor = groupIndex + pairAt(groupIndex, "code").length;
                        }
                        const nextBracketIndex = source.indexOf("{", cursor);
                        if (nextBracketIndex < 0 || source.substring(cursor, nextBracketIndex).trim() !== "") {
                           throw fail(`Expecting { after ${continuation[1]}`, cursor);
                        }
                        const nextText = source.substring(index, nextBracketIndex);
                        const nextPair = pairAt(nextBracketIndex, "text");
                        const nextScript = await nested(nextPair, nextBracketIndex, symbolPos);
                        output += nextText + `{ print(${nextScript}); }`;
                        index = nextBracketIndex + nextPair.length;
                        continuation = source.substring(index).match(CONTINUATION_PATTERN);
                     }
                     output += " print(`";
                     break;
                  }
                  default: {
                     // for, while
                     output += "`); " + controlText + `{ print(${script}); } print(\``;
                     break;
                  }
               }
               index += word === "function" ? silentBlockEnding(symbolPos, index) : newlineLength(source.substring(index));
            } else if (word === "include") {
               // Include another template
               const argsIndex = index + word.length;
               if (source.charAt(argsIndex) !== "(") {
                  throw fail("Expecting ( after @include", argsIndex);
               }
               const args = pairAt(argsIndex, "code");
               output += "` + " + linedUp("(await __include" + args + ")", symbolPos) + " + `";
               index = argsIndex + args.length;
            } else {
               // Implicit expression: @name, @name.first, @list[0], @fn(arg)
               const chain = getVariable(source.substring(index + word.length));
               const expression = word + chain;
               const value = `(await __value(typeof ${word} !== 'undefined' ? (${expression}) : undefined))`;
               const isFunctionCall = context.functionNames.has(word) && chain.startsWith("(");
               output += "` + " + (isFunctionCall ? linedUp(value, symbolPos) : value) + " + `";
               index += expression.length;
            }
            break;
         }
      }
   }

   if (commentDepth > 0) {
      throw fail("Missing closing *@", commentStart);
   }
   return output + "`";
}

/**
 * Detect and return a member chain following a variable name.
 * @param {string} text - detects .word, ?.word, (), [] in any combination
 */
function getVariable(text: string): string {
   const firstChar = text.charAt(0);
   if (firstChar === "(" || firstChar === "[") {
      const pair = getMatchingPair(text, "code");
      return pair + getVariable(text.substring(pair.length));
   }
   const member = text.match(/^(\?\.|\.)([A-Za-z_$][\w$]*)/);
   if (member) {
      return member[0] + getVariable(text.substring(member[0].length));
   }
   if (text.startsWith("?.") && (text.charAt(2) === "(" || text.charAt(2) === "[")) {
      const pair = getMatchingPair(text.substring(2), "code");
      return "?." + pair + getVariable(text.substring(2 + pair.length));
   }
   return "";
}

/**
 * "code" treats quotes and comments as JavaScript.
 * "text" treats the content as template text, where only @ expressions are code.
 */
type PairMode = "code" | "text";

const PAIRS: { [open: string]: string } = { "(": ")", "{": "}", "[": "]" };

/**
 * Gets the surrounding parenthesis or brackets and the text inside them.
 * @param {string} text - should begin with (, { or [
 * @param {PairMode} mode - how to treat the content
 */
function getMatchingPair(text: string, mode: PairMode = "code"): string {
   if (text.length === 0) {
      throw new TorxError("Cannot find matching pair of an empty string.");
   }
   const open = text[0];
   const close = PAIRS[open];
   if (!close) {
      throw new TorxError(`The character '${open}' is not a matchable pair.`);
   }
   let index = 1;
   let depth = 0;
   while (index < text.length) {
      const char = text.charAt(index);
      if (mode === "code") {
         if (char === "'" || char === '"' || char === "`") {
            const quotedString = getMatchingQuotes(text.substring(index));
            if (!quotedString) {
               throw new TorxError(`Could not find matching quote for ${char}`);
            }
            index += quotedString.length;
            continue;
         }
         if (char === "/" && text.charAt(index + 1) === "/") {
            const endOfLine = text.indexOf("\n", index);
            index = endOfLine < 0 ? text.length : endOfLine;
            continue;
         }
         if (char === "/" && text.charAt(index + 1) === "*") {
            const endOfComment = text.indexOf("*/", index + 2);
            index = endOfComment < 0 ? text.length : endOfComment + 2;
            continue;
         }
      } else if (char === "@") {
         index += skipTextExpression(text.substring(index));
         continue;
      }
      if (char === close) {
         if (depth === 0) {
            return text.substring(0, index + 1);
         }
         depth--;
      } else if (char === open) {
         depth++;
      }
      index++;
   }
   throw new TorxError(`Could not find matching ${close} for ${open}`);
}

/**
 * Length of the @ expression at the start of text, so brackets inside it are not counted.
 */
function skipTextExpression(text: string): number {
   const next = text.charAt(1);
   if (next === "@") {
      return 2;
   }
   if (next === "*") {
      const end = text.indexOf("*@", 2);
      return end < 0 ? text.length : end + 2;
   }
   if (next === "/") {
      const endOfLine = text.indexOf("\n", 1);
      return endOfLine < 0 ? text.length : endOfLine;
   }
   if (next === "(" || next === "{" || next === "[") {
      return 1 + getMatchingPair(text.substring(1), "code").length;
   }
   const word = text.substring(1).match(/^[A-Za-z_$][\w$]*/);
   if (word) {
      if (CONTROL_KEYWORDS.includes(word[0]) || word[0] === "include") {
         // The block or arguments that follow are matched by the caller
         return 1 + word[0].length;
      }
      return 1 + word[0].length + getVariable(text.substring(1 + word[0].length)).length;
   }
   return 1;
}

/**
 * Gets the surrounding quotes and the text inside them.
 * @param {string} text - should begin with ', " or `
 */
function getMatchingQuotes(text: string): string | null {
   const quote = text[0];
   if (quote !== "'" && quote !== '"' && quote !== "`") {
      return null;
   }
   let index = 1;
   while (index < text.length) {
      const char = text.charAt(index);
      if (char === "\\") {
         index++;
      } else if (char === quote) {
         return text.substring(0, index + 1);
      }
      index++;
   }
   return null;
}

/**
 * Create an error that points at a position in the original source.
 * @param {string} message - error message to display
 * @param {TranspileContext} context - source and offset of the current text
 * @param {number} index - location within the current text
 */
function generateTorxError(message: string, context: TranspileContext, index: number): TorxError {
   const leadingText = context.root.substring(0, context.offset + index);
   const leadingLines = leadingText.split("\n");
   const lineNumber = leadingLines.length;
   const columnNumber = leadingLines[lineNumber - 1].length;
   return new TorxError(message, {
      columnNumber,
      lineNumber,
      source: context.root,
      fileName: context.filePath || undefined,
   });
}
