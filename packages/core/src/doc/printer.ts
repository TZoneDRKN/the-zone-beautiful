import { REGEX_PREV_KEYWORDS } from "../quotes/helpers.js";
import type {
  Doc,
  FillDoc,
  GroupDoc,
  IndentDoc,
  LineDoc
} from "./types.js";

export interface PrintOptions {
  readonly tabWidth: number;
  readonly useTabs: boolean;
  readonly printWidth: number;
  readonly endOfLine: "lf" | "crlf" | "auto";
  readonly maxBlankLines: number;
  readonly trimTrailingWhitespace: boolean;
  readonly insertFinalNewline: boolean;
  readonly initialIndentLevel?: number | undefined;
  /** Literal whitespace before every line, applied under `initialIndentLevel`. */
  readonly initialIndent?: string | undefined;
}

type PrintMode = "flat" | "break";

type IndentSegment =
  | { readonly type: "indent" }
  | { readonly type: "stringAlign"; readonly value: string }
  | { readonly type: "numberAlign"; readonly value: number };

interface IndentState {
  readonly value: number;
  readonly queue: readonly IndentSegment[];
  readonly rendered: string;
}

interface Command {
  readonly indent: IndentState;
  readonly mode: PrintMode;
  readonly doc: Doc;
}

interface OutputPiece {
  readonly text: string;
  readonly verbatim: boolean;
}

const ROOT_INDENT: IndentState = { value: 0, queue: [], rendered: "" };

/** Detects the dominant line ending in source, defaulting to LF. */
export function detectEndOfLine(source: string): "\n" | "\r\n" {
  const lfIndex = source.indexOf("\n");
  if (lfIndex > 0 && source.charCodeAt(lfIndex - 1) === 13) {
    return "\r\n";
  }
  return "\n";
}

function makeIndent(indent: IndentState, tabWidth: number, useTabs: boolean): IndentState {
  const segText = useTabs ? "\t" : " ".repeat(tabWidth);
  return {
    value: indent.value + tabWidth,
    queue: [...indent.queue, { type: "indent" }],
    rendered: indent.rendered + segText
  };
}

function rebuildIndentState(
  queue: readonly IndentSegment[],
  tabWidth: number,
  useTabs: boolean
): IndentState {
  let value = 0;
  let rendered = "";
  const indentText = useTabs ? "\t" : " ".repeat(tabWidth);
  for (const seg of queue) {
    if (seg.type === "indent") {
      value += tabWidth;
      rendered += indentText;
    } else if (seg.type === "numberAlign") {
      value += seg.value;
      rendered += " ".repeat(seg.value);
    } else {
      value += seg.value.length;
      rendered += seg.value;
    }
  }
  return { value, queue, rendered };
}

function makeDedent(indent: IndentState, tabWidth: number, useTabs: boolean): IndentState {
  let idx = -1;
  for (let i = indent.queue.length - 1; i >= 0; i--) {
    if (indent.queue[i]?.type === "indent") {
      idx = i;
      break;
    }
  }
  if (idx === -1) {
    return indent;
  }
  const nextQueue = [...indent.queue.slice(0, idx), ...indent.queue.slice(idx + 1)];
  return rebuildIndentState(nextQueue, tabWidth, useTabs);
}

function makeAlign(indent: IndentState, n: number | string): IndentState {
  if (typeof n === "number") {
    if (n <= 0) {
      return indent;
    }
    return {
      value: indent.value + n,
      queue: [...indent.queue, { type: "numberAlign", value: n }],
      rendered: indent.rendered + " ".repeat(n)
    };
  }
  if (n.length === 0) {
    return indent;
  }
  return {
    value: indent.value + n.length,
    queue: [...indent.queue, { type: "stringAlign", value: n }],
    rendered: indent.rendered + n
  };
}

function renderIndent(indent: IndentState): string {
  return indent.rendered;
}

/** Iteratively propagates hard breaks / break-parent to enclosing groups. */
function computeBrokenGroups(root: Doc): WeakSet<GroupDoc> {
  const broken = new WeakSet<GroupDoc>();
  const openGroups: GroupDoc[] = [];
  type WorkItem =
    | Doc
    | { readonly type: "__exit_group__"; readonly group: GroupDoc }
    | { readonly type: "__restore_groups__"; readonly saved: GroupDoc[] };
  const stack: WorkItem[] = [root];

  while (stack.length > 0) {
    const item = stack.pop()!;
    if (typeof item === "string") {
      continue;
    }
    if (Array.isArray(item)) {
      for (let i = item.length - 1; i >= 0; i--) {
        const child = item[i];
        if (child !== undefined) {
          stack.push(child);
        }
      }
      continue;
    }
    const obj = item as Exclude<WorkItem, string | readonly Doc[]>;
    switch (obj.type) {
      case "__exit_group__":
        openGroups.pop();
        break;
      case "__restore_groups__":
        openGroups.length = 0;
        openGroups.push(...obj.saved);
        break;
      case "group": {
        if (obj.shouldBreak) {
          for (const g of openGroups) {
            broken.add(g);
          }
          broken.add(obj);
        }
        openGroups.push(obj);
        stack.push({ type: "__exit_group__", group: obj });
        stack.push(obj.contents);
        if (obj.expandedStates && obj.expandedStates.length > 0) {
          // Traverse expandedStates in an isolated scope so hardlines in later states do not force-break this group.
          stack.push({ type: "__restore_groups__", saved: openGroups.slice() });
          openGroups.length = 0;
          for (let i = obj.expandedStates.length - 1; i >= 0; i--) {
            stack.push(obj.expandedStates[i]!);
          }
        }
        break;
      }
      case "indent":
      case "dedent":
      case "align":
      case "line-suffix":
        stack.push((obj as IndentDoc).contents);
        break;
      case "if-break":
        stack.push(obj.flatContents);
        stack.push({ type: "__restore_groups__", saved: openGroups.slice() });
        openGroups.length = 0;
        stack.push(obj.breakContents);
        break;
      case "fill":
        for (let i = obj.parts.length - 1; i >= 0; i--) {
          const part = obj.parts[i];
          if (part !== undefined) {
            stack.push(part);
          }
        }
        break;
      case "break-parent":
        for (const g of openGroups) {
          broken.add(g);
        }
        break;
      case "line":
        if (obj.hard) {
          for (const g of openGroups) {
            broken.add(g);
          }
        }
        break;
      default:
        break;
    }
  }

  return broken;
}

function hasOpenLineComment(pieces: readonly OutputPiece[]): boolean {
  let lineText = "";
  for (let i = pieces.length - 1; i >= 0; i--) {
    const piece = pieces[i];
    if (!piece) {
      continue;
    }
    const nl = piece.text.lastIndexOf("\n");
    if (nl !== -1) {
      lineText = piece.text.slice(nl + 1) + lineText;
      break;
    }
    lineText = piece.text + lineText;
  }
  // Ignore // that appeared inside a string/comment? Simple check for unclosed // on line
  const idx = lineText.indexOf("//");
  if (idx === -1) {
    return false;
  }
  // Check whether // sits outside quotes, template literals, and block comments on this line
  let inSingle = false;
  let inDouble = false;
  let inBlock = false;
  let inTemplateText = false;
  const templateExprBraceDepths: number[] = [];
  for (let i = 0; i < lineText.length; i++) {
    const ch = lineText[i]!;
    const next = lineText[i + 1];
    if (inBlock) {
      if (ch === "*" && next === "/") {
        inBlock = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "\\") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inTemplateText) {
      if (ch === "\\") {
        i++;
      } else if (ch === "$" && next === "{") {
        inTemplateText = false;
        templateExprBraceDepths.push(1);
        i++;
      } else if (ch === "`") {
        inTemplateText = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === "`") {
      inTemplateText = true;
    } else if (ch === "/" && next === "*") {
      inBlock = true;
      i++;
    } else if (ch === "/" && next === "/") {
      return true;
    } else if (ch === "/" && next !== undefined) {
      // Skip regex literals like /'/ so quotes inside regexes don't mask a trailing // comment
      const prefix = lineText.slice(0, i).trimEnd();
      const prevSig = prefix.at(-1) ?? "";
      const prevWord = /[\w$]+$/.exec(prefix)?.[0] ?? "";
      if (prevSig === "" || "(=,[!&|?:;~+*%^<>/{}".includes(prevSig) || REGEX_PREV_KEYWORDS.has(prevWord)) {
        let j = i + 1;
        let inClass = false;
        let closedRegex = false;
        while (j < lineText.length) {
          const rc = lineText[j]!;
          if (rc === "\\") {
            j += 2;
            continue;
          }
          if (rc === "[") {
            inClass = true;
          } else if (rc === "]" && inClass) {
            inClass = false;
          } else if (rc === "/" && !inClass) {
            closedRegex = true;
            i = j;
            break;
          }
          j++;
        }
        if (closedRegex) {
          continue;
        }
      }
    } else if (templateExprBraceDepths.length > 0) {
      if (ch === "{") {
        templateExprBraceDepths[templateExprBraceDepths.length - 1]!++;
      } else if (ch === "}") {
        const nextDepth = templateExprBraceDepths[templateExprBraceDepths.length - 1]! - 1;
        if (nextDepth === 0) {
          templateExprBraceDepths.pop();
          inTemplateText = true;
        } else {
          templateExprBraceDepths[templateExprBraceDepths.length - 1] = nextDepth;
        }
      }
    }
  }
  return false;
}

function expandedStateFits(
  stateDoc: Doc,
  initialIndent: IndentState,
  widthRemaining: number,
  options: PrintOptions,
  brokenGroups: WeakSet<GroupDoc>,
  initialGroupModes: ReadonlyMap<symbol, PrintMode>,
  hasBufferedSuffix: boolean
): boolean {
  let width = widthRemaining;
  const stack: Command[] = [{ indent: initialIndent, mode: "break", doc: stateDoc }];
  const groupModes = new Map(initialGroupModes);
  const suffixStack: Command[] = [];
  let pendingSuffix = hasBufferedSuffix;

  while (stack.length > 0 || suffixStack.length > 0) {
    if (width < 0) {
      return false;
    }
    if (stack.length === 0) {
      while (suffixStack.length > 0) {
        stack.push(suffixStack.pop()!);
      }
      continue;
    }
    const cmd = stack.pop()!;
    const { indent, mode, doc } = cmd;

    if (typeof doc === "string") {
      if (doc.includes("\n")) {
        const lines = doc.split("\n");
        if (width - lines[0]!.length < 0) {
          return false;
        }
        for (let i = 1; i < lines.length; i++) {
          if (options.printWidth - lines[i]!.length < 0) {
            return false;
          }
        }
        width = options.printWidth - lines[lines.length - 1]!.length;
      } else {
        width -= doc.length;
      }
      continue;
    }

    if (Array.isArray(doc)) {
      for (let i = doc.length - 1; i >= 0; i--) {
        const child = doc[i];
        if (child !== undefined) {
          stack.push({ indent, mode, doc: child });
        }
      }
      continue;
    }

    const node = doc as Exclude<Doc, string | readonly Doc[]>;
    switch (node.type) {
      case "group": {
        const forceBreak = node.shouldBreak || brokenGroups.has(node);
        const childMode: PrintMode =
          !forceBreak &&
          fits(
            { indent, mode: "flat", doc: node.contents },
            [],
            width,
            options,
            brokenGroups,
            groupModes,
            pendingSuffix,
            width < options.printWidth
          )
            ? "flat"
            : "break";
        if (node.id !== undefined) {
          groupModes.set(node.id, childMode);
        }
        stack.push({ indent, mode: childMode, doc: node.contents });
        break;
      }
      case "indent":
        stack.push({ indent: makeIndent(indent, options.tabWidth, options.useTabs), mode, doc: node.contents });
        break;
      case "dedent":
        stack.push({ indent: makeDedent(indent, options.tabWidth, options.useTabs), mode, doc: node.contents });
        break;
      case "align":
        stack.push({ indent: makeAlign(indent, node.n), mode, doc: node.contents });
        break;
      case "if-break": {
        const targetMode =
          node.groupId !== undefined ? (groupModes.get(node.groupId) ?? mode) : mode;
        stack.push({
          indent,
          mode,
          doc: targetMode === "break" ? node.breakContents : node.flatContents
        });
        break;
      }
      case "line": {
        const lineDoc = node as LineDoc;
        if (mode === "flat" && !lineDoc.hard) {
          if (!lineDoc.soft) {
            width -= 1;
          }
        } else {
          if (suffixStack.length > 0) {
            stack.push(cmd);
            while (suffixStack.length > 0) {
              stack.push(suffixStack.pop()!);
            }
            break;
          }
          width = options.printWidth - (lineDoc.literal ? 0 : indent.value);
        }
        break;
      }
      case "line-suffix":
        pendingSuffix = true;
        suffixStack.push({ indent, mode, doc: node.contents });
        break;
      case "line-suffix-boundary":
        if (suffixStack.length > 0) {
          while (suffixStack.length > 0) {
            stack.push(suffixStack.pop()!);
          }
        }
        break;
      case "fill": {
        const fillNode = node as FillDoc;
        for (let i = fillNode.parts.length - 1; i >= 0; i--) {
          const part = fillNode.parts[i];
          if (part !== undefined) {
            stack.push({ indent, mode, doc: part });
          }
        }
        break;
      }
      case "verbatim": {
        const lines = node.text.split("\n");
        if (width - lines[0]!.length < 0) {
          return false;
        }
        if (lines.length === 1) {
          width -= lines[0]!.length;
          break;
        }
        for (let i = 1; i < lines.length; i++) {
          if (options.printWidth - lines[i]!.length < 0) {
            return false;
          }
        }
        width = options.printWidth - lines[lines.length - 1]!.length;
        break;
      }
      default:
        break;
    }
  }

  return width >= 0;
}

function fits(
  next: Command,
  restCommands: readonly Command[],
  widthRemaining: number,
  options: PrintOptions,
  brokenGroups: WeakSet<GroupDoc>,
  initialGroupModes: ReadonlyMap<symbol, PrintMode>,
  hasBufferedSuffix: boolean,
  lineHasContent: boolean
): boolean {
  let width = widthRemaining;
  const stack: Command[] = [next];
  let restIdx = restCommands.length - 1;
  const groupModes = new Map(initialGroupModes);
  const suffixStack: Command[] = [];
  let pendingSuffix = hasBufferedSuffix;
  let hasContent = lineHasContent;

  const popNext = (): Command | undefined => {
    if (stack.length > 0) {
      return stack.pop();
    }
    if (restIdx >= 0) {
      return restCommands[restIdx--];
    }
    return undefined;
  };

  while (width >= 0) {
    let cmd = popNext();
    if (!cmd) {
      if (suffixStack.length > 0) {
        while (suffixStack.length > 0) {
          stack.push(suffixStack.pop()!);
        }
        continue;
      }
      return width >= 0;
    }

    const { indent, mode, doc } = cmd;

    if (typeof doc === "string") {
      if (doc.includes("\n")) {
        const firstNl = doc.indexOf("\n");
        return width - firstNl >= 0;
      }
      width -= doc.length;
      if (doc.length > 0) {
        hasContent = true;
      }
      continue;
    }

    if (Array.isArray(doc)) {
      for (let i = doc.length - 1; i >= 0; i--) {
        const child = doc[i];
        if (child !== undefined) {
          stack.push({ indent, mode, doc: child });
        }
      }
      continue;
    }

    const node = doc as Exclude<Doc, string | readonly Doc[]>;
    switch (node.type) {
      case "group": {
        const forceBreak = node.shouldBreak || brokenGroups.has(node);
        if (forceBreak && mode === "flat") {
          return false;
        }
        const childMode: PrintMode = forceBreak ? "break" : mode;
        if (node.id !== undefined) {
          groupModes.set(node.id, childMode);
        }
        if (node.expandedStates && node.expandedStates.length > 0 && childMode === "break") {
          return false;
        }
        stack.push({ indent, mode: childMode, doc: node.contents });
        break;
      }
      case "indent":
        stack.push({ indent: makeIndent(indent, options.tabWidth, options.useTabs), mode, doc: node.contents });
        break;
      case "dedent":
        stack.push({ indent: makeDedent(indent, options.tabWidth, options.useTabs), mode, doc: node.contents });
        break;
      case "align":
        stack.push({ indent: makeAlign(indent, node.n), mode, doc: node.contents });
        break;
      case "if-break": {
        const targetMode =
          node.groupId !== undefined ? (groupModes.get(node.groupId) ?? mode) : mode;
        stack.push({
          indent,
          mode,
          doc: targetMode === "break" ? node.breakContents : node.flatContents
        });
        break;
      }
      case "line": {
        const lineDoc = node as LineDoc;
        if (mode === "flat" && !lineDoc.hard) {
          if (!lineDoc.soft) {
            width -= 1;
            hasContent = true;
          }
        } else {
          // A newline terminates the current line; flush any line suffixes on this line first
          if (suffixStack.length > 0) {
            stack.push(cmd);
            while (suffixStack.length > 0) {
              stack.push(suffixStack.pop()!);
            }
            break;
          }
          return true;
        }
        break;
      }
      case "line-suffix":
        pendingSuffix = true;
        suffixStack.push({ indent, mode, doc: node.contents });
        break;
      case "line-suffix-boundary":
        if (pendingSuffix) {
          return false;
        }
        break;
      case "break-parent":
        break;
      case "trim":
        // Approximation: trim only reduces width slightly on the current line
        hasContent = hasContent && width >= 0;
        break;
      case "verbatim": {
        const firstNl = node.text.indexOf("\n");
        if (firstNl !== -1) {
          if (!node.measureRest || width - firstNl < 0) {
            return width - firstNl >= 0;
          }
          width = options.printWidth - (node.text.length - node.text.lastIndexOf("\n") - 1);
          hasContent = true;
          break;
        }
        width -= node.text.length;
        if (node.text.length > 0) {
          hasContent = true;
        }
        break;
      }
      case "fill": {
        const fillNode = node as FillDoc;
        for (let i = fillNode.parts.length - 1; i >= 0; i--) {
          const part = fillNode.parts[i];
          if (part !== undefined) {
            stack.push({ indent, mode, doc: part });
          }
        }
        break;
      }
    }
  }

  return false;
}

function trimTrailingSpacesOnLastPiece(pieces: OutputPiece[]): number {
  let trimmed = 0;
  while (pieces.length > 0) {
    const last = pieces[pieces.length - 1]!;
    if (last.verbatim) {
      break;
    }
    const text = last.text;
    let end = text.length;
    while (end > 0) {
      const ch = text.charCodeAt(end - 1);
      if (ch === 32 || ch === 9) {
        end--;
      } else {
        break;
      }
    }
    trimmed += text.length - end;
    if (end === 0) {
      pieces.pop();
      continue;
    }
    if (end < text.length) {
      pieces[pieces.length - 1] = { text: text.slice(0, end), verbatim: false };
    }
    // Stop once we hit non-space characters or a newline boundary
    break;
  }
  return trimmed;
}

function finalizePieces(
  pieces: readonly OutputPiece[],
  options: PrintOptions,
  detectedEol: "\n" | "\r\n"
): string {
  const eol = options.endOfLine === "auto" ? detectedEol : options.endOfLine === "crlf" ? "\r\n" : "\n";

  interface LineEntry {
    text: string;
    hasVerbatim: boolean;
    verbatimEndOffset: number;
  }

  const lines: LineEntry[] = [{ text: "", hasVerbatim: false, verbatimEndOffset: 0 }];

  for (const piece of pieces) {
    const text = piece.text;
    if (text.indexOf("\n") === -1 && text.indexOf("\r") === -1) {
      const current = lines[lines.length - 1]!;
      if (text.length > 0) {
        current.text += text;
        if (piece.verbatim) {
          current.hasVerbatim = true;
          current.verbatimEndOffset = current.text.length;
        }
      } else if (piece.verbatim) {
        current.hasVerbatim = true;
        current.verbatimEndOffset = current.text.length;
      }
      continue;
    }

    const normalized = text.replace(/\r\n|\r|\n/g, "\n");
    const split = normalized.split("\n");
    for (let i = 0; i < split.length; i++) {
      const part = split[i]!;
      const current = lines[lines.length - 1]!;
      if (part.length > 0) {
        current.text += part;
        if (piece.verbatim) {
          current.hasVerbatim = true;
          current.verbatimEndOffset = current.text.length;
        }
      } else if (piece.verbatim) {
        current.hasVerbatim = true;
        current.verbatimEndOffset = current.text.length;
      }
      if (i < split.length - 1) {
        lines.push({ text: "", hasVerbatim: piece.verbatim, verbatimEndOffset: 0 });
      }
    }
  }

  // Trim trailing whitespace on non-verbatim line tails (never trimming into verbatim content)
  if (options.trimTrailingWhitespace) {
    for (const entry of lines) {
      if (entry.text.length > entry.verbatimEndOffset) {
        let end = entry.text.length;
        while (end > entry.verbatimEndOffset) {
          const ch = entry.text.charCodeAt(end - 1);
          if (ch === 32 || ch === 9) {
            end--;
          } else {
            break;
          }
        }
        if (end < entry.text.length) {
          entry.text = entry.text.slice(0, end);
        }
      }
    }
  }

  // Strip leading empty non-verbatim lines
  while (lines.length > 0 && lines[0]!.text.length === 0 && !lines[0]!.hasVerbatim) {
    lines.shift();
  }
  // Strip trailing empty non-verbatim lines
  while (lines.length > 0 && lines[lines.length - 1]!.text.length === 0 && !lines[lines.length - 1]!.hasVerbatim) {
    lines.pop();
  }

  if (lines.length === 0) {
    return "";
  }

  // Clamp consecutive non-verbatim blank lines to maxBlankLines
  const clamped: string[] = [];
  let consecutiveBlank = 0;
  for (const entry of lines) {
    if (entry.text.length === 0 && !entry.hasVerbatim) {
      consecutiveBlank++;
      if (consecutiveBlank <= options.maxBlankLines) {
        clamped.push("");
      }
    } else {
      consecutiveBlank = 0;
      clamped.push(entry.text);
    }
  }

  const body = clamped.join(eol);
  return options.insertFinalNewline ? body + eol : body;
}

/** Renders a Doc tree into a formatted string using iterative Wadler-Lindig layout. */
export function printDocToString(
  doc: Doc,
  options: PrintOptions,
  detectedEol: "\n" | "\r\n" = "\n"
): string {
  const brokenGroups = computeBrokenGroups(doc);
  const pieces: OutputPiece[] = [];
  const initialLevel = Math.max(0, options.initialIndentLevel ?? 0);
  const literal = options.initialIndent ?? "";
  let initialIndent = makeAlign(ROOT_INDENT, literal);
  // A tab is one character but `tabWidth` columns.
  const tabs = literal.length - literal.replaceAll("\t", "").length;
  initialIndent = { ...initialIndent, value: initialIndent.value + tabs * (options.tabWidth - 1) };
  for (let i = 0; i < initialLevel; i++) {
    initialIndent = makeIndent(initialIndent, options.tabWidth, options.useTabs);
  }
  const commands: Command[] = [{ indent: initialIndent, mode: "break", doc }];
  const lineSuffixes: Command[] = [];
  const groupModes = new Map<symbol, PrintMode>();
  let pos = initialIndent.value;
  let pendingInitialIndent = initialIndent.rendered;

  const pushPiece = (text: string, isVerbatim = false): void => {
    if (text.length === 0) {
      return;
    }
    if (pendingInitialIndent.length > 0) {
      if (!isVerbatim || !/^\r?\n/.test(text)) {
        pieces.push({ text: pendingInitialIndent, verbatim: false });
      }
      pendingInitialIndent = "";
    }
    pieces.push({ text, verbatim: isVerbatim });
  };

  while (commands.length > 0 || lineSuffixes.length > 0) {
    if (commands.length === 0 && lineSuffixes.length > 0) {
      while (lineSuffixes.length > 0) {
        commands.push(lineSuffixes.pop()!);
      }
      continue;
    }

    const cmd = commands.pop()!;
    const { indent, mode, doc: currentDoc } = cmd;

    if (typeof currentDoc === "string") {
      pushPiece(currentDoc, false);
      const lastNl = currentDoc.lastIndexOf("\n");
      pos = lastNl === -1 ? pos + currentDoc.length : currentDoc.length - lastNl - 1;
      continue;
    }

    if (Array.isArray(currentDoc)) {
      for (let i = currentDoc.length - 1; i >= 0; i--) {
        const child = currentDoc[i];
        if (child !== undefined) {
          commands.push({ indent, mode, doc: child });
        }
      }
      continue;
    }

    const node = currentDoc as Exclude<Doc, string | readonly Doc[]>;
    switch (node.type) {
      case "group": {
        const forceBreak = node.shouldBreak || brokenGroups.has(node);
        if (node.expandedStates && node.expandedStates.length > 0 && !forceBreak) {
          let chosen: Doc = node.expandedStates[node.expandedStates.length - 1]!;
          let chosenMode: PrintMode = "break";
          for (let i = 0; i < node.expandedStates.length; i++) {
            const stateDoc = node.expandedStates[i]!;
            const isLast = i === node.expandedStates.length - 1;
            const stateMode: PrintMode = i === 0 ? "flat" : "break";
            const stateFits =
              i === 0
                ? fits(
                    { indent, mode: "flat", doc: stateDoc },
                    commands,
                    options.printWidth - pos,
                    options,
                    brokenGroups,
                    groupModes,
                    lineSuffixes.length > 0,
                    pos > 0
                  )
                : expandedStateFits(
                    stateDoc,
                    indent,
                    options.printWidth - pos,
                    options,
                    brokenGroups,
                    groupModes,
                    lineSuffixes.length > 0
                  );
            if (isLast || stateFits) {
              chosen = stateDoc;
              chosenMode = i === 0 ? "flat" : stateMode;
              break;
            }
          }
          if (node.id !== undefined) {
            groupModes.set(node.id, chosenMode);
          }
          commands.push({ indent, mode: chosenMode, doc: chosen });
          break;
        }

        const nextMode: PrintMode =
          !forceBreak &&
          fits(
            { indent, mode: "flat", doc: node.contents },
            commands,
            options.printWidth - pos,
            options,
            brokenGroups,
            groupModes,
            lineSuffixes.length > 0,
            pos > 0
          )
            ? "flat"
            : "break";

        if (node.id !== undefined) {
          groupModes.set(node.id, nextMode);
        }
        commands.push({ indent, mode: nextMode, doc: node.contents });
        break;
      }

      case "indent":
        commands.push({
          indent: makeIndent(indent, options.tabWidth, options.useTabs),
          mode,
          doc: node.contents
        });
        break;

      case "dedent":
        commands.push({
          indent: makeDedent(indent, options.tabWidth, options.useTabs),
          mode,
          doc: node.contents
        });
        break;

      case "align":
        commands.push({
          indent: makeAlign(indent, node.n),
          mode,
          doc: node.contents
        });
        break;

      case "if-break": {
        const targetMode =
          node.groupId !== undefined ? (groupModes.get(node.groupId) ?? mode) : mode;
        commands.push({
          indent,
          mode,
          doc: targetMode === "break" ? node.breakContents : node.flatContents
        });
        break;
      }

      case "line": {
        const lineDoc = node as LineDoc;
        if (mode === "flat" && !lineDoc.hard) {
          if (!lineDoc.soft) {
            pushPiece(" ", false);
            pos += 1;
          }
          break;
        }
        if (lineSuffixes.length > 0) {
          commands.push(cmd);
          while (lineSuffixes.length > 0) {
            commands.push(lineSuffixes.pop()!);
          }
          break;
        }
        if (lineDoc.literal) {
          pendingInitialIndent = "";
          pushPiece("\n", false);
          pos = 0;
        } else {
          pendingInitialIndent = "";
          if (options.trimTrailingWhitespace) {
            trimTrailingSpacesOnLastPiece(pieces);
          }
          const indentStr = renderIndent(indent);
          pushPiece("\n" + indentStr, false);
          pos = indent.value;
        }
        break;
      }

      case "line-suffix":
        lineSuffixes.push({ indent, mode, doc: node.contents });
        break;

      case "line-suffix-boundary":
        if (lineSuffixes.length > 0) {
          // Flush buffered line suffixes, then inject a forced hardline if a // comment opened
          commands.push({
            indent,
            mode,
            doc: { type: "__after_suffix_boundary__" } as unknown as Doc
          });
          while (lineSuffixes.length > 0) {
            commands.push(lineSuffixes.pop()!);
          }
        }
        break;

      case "break-parent":
        break;

      case "trim": {
        const trimmed = trimTrailingSpacesOnLastPiece(pieces);
        pos = Math.max(0, pos - trimmed);
        break;
      }

      case "verbatim":
        pushPiece(node.text, true);
        {
          const lastNl = node.text.lastIndexOf("\n");
          pos = lastNl === -1 ? pos + node.text.length : node.text.length - lastNl - 1;
        }
        break;

      case "fill": {
        const parts = (node as FillDoc).parts;
        if (parts.length === 0) {
          break;
        }
        const remaining = options.printWidth - pos;
        const content = parts[0]!;
        const sep = parts[1];
        const nextContent = parts[2];

        if (sep === undefined) {
          commands.push({ indent, mode, doc: content });
          break;
        }

        const restFill: Doc = parts.length > 2 ? { type: "fill", parts: parts.slice(2) } : [];
        const contentFits = fits(
          { indent, mode: "flat", doc: content },
          [],
          remaining,
          options,
          brokenGroups,
          groupModes,
          lineSuffixes.length > 0,
          pos > 0
        );
        const contentAndSepFit =
          contentFits &&
          fits(
            { indent, mode: "flat", doc: [content, sep] },
            [],
            remaining,
            options,
            brokenGroups,
            groupModes,
            lineSuffixes.length > 0,
            pos > 0
          );
        const tripletFits =
          contentAndSepFit &&
          nextContent !== undefined &&
          fits(
            { indent, mode: "flat", doc: [content, sep, nextContent] },
            [],
            remaining,
            options,
            brokenGroups,
            groupModes,
            lineSuffixes.length > 0,
            pos > 0
          );

        if (parts.length > 2) {
          commands.push({ indent, mode, doc: restFill });
          commands.push({
            indent,
            mode: tripletFits ? "flat" : "break",
            doc: sep
          });
          commands.push({
            indent,
            mode: contentFits ? "flat" : "break",
            doc: content
          });
        } else {
          commands.push({
            indent,
            mode: contentAndSepFit ? "flat" : "break",
            doc: sep
          });
          commands.push({
            indent,
            mode: contentFits ? "flat" : "break",
            doc: content
          });
        }
        break;
      }

      default: {
        if ((node as { type: string }).type === "__after_suffix_boundary__") {
          if (hasOpenLineComment(pieces)) {
            const indentStr = renderIndent(indent);
            pushPiece("\n" + indentStr, false);
            pos = indent.value;
          }
        }
        break;
      }
    }
  }

  return finalizePieces(pieces, options, detectedEol);
}
