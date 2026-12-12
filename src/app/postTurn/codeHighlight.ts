/**
 * Lightweight syntax highlighter and diff row builder for enhanced response excerpts.
 *
 * Keeps `DocumentView` free of BB SDK and heavy highlighter dependencies so
 * code, annotated snippets, and diffs render consistently in BB, the gallery,
 * and jsdom tests. Every output token is plain text rendered by React.
 */
import { computeLineDiff } from "../../domain/prDiff.ts";

export type SyntaxTokenKind =
  "plain" | "kw" | "fn" | "str" | "num" | "type" | "attr" | "tag" | "comment";

export interface SyntaxToken {
  kind: SyntaxTokenKind;
  text: string;
}

export type HighlightFamily =
  | "js"
  | "json"
  | "css"
  | "shell"
  | "python"
  | "sql"
  | "config"
  | "clike"
  | "plain";

export interface ExcerptDiffRow {
  kind: "context" | "remove" | "add";
  oldLine?: number;
  newLine?: number;
  text: string;
}

const LANG_ALIAS: Record<string, HighlightFamily> = {
  ts: "js",
  tsx: "js",
  typescript: "js",
  js: "js",
  jsx: "js",
  javascript: "js",
  mjs: "js",
  cjs: "js",
  mts: "js",
  cts: "js",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "css",
  less: "css",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  shell: "shell",
  py: "python",
  python: "python",
  sql: "sql",
  yaml: "config",
  yml: "config",
  toml: "config",
  tf: "config",
  hcl: "config",
  ini: "config",
  go: "clike",
  rs: "clike",
  rust: "clike",
  java: "clike",
  c: "clike",
  cpp: "clike",
  swift: "clike",
};

const JS_KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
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
  "from",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "keyof",
  "let",
  "new",
  "null",
  "of",
  "private",
  "protected",
  "public",
  "readonly",
  "return",
  "satisfies",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "yield",
]);

const PYTHON_KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);

const SQL_KEYWORDS = new Set([
  "ALTER",
  "AND",
  "AS",
  "ASC",
  "BETWEEN",
  "BY",
  "CASE",
  "CREATE",
  "DELETE",
  "DESC",
  "DISTINCT",
  "DROP",
  "ELSE",
  "END",
  "EXISTS",
  "FROM",
  "GROUP",
  "HAVING",
  "IN",
  "INDEX",
  "INNER",
  "INSERT",
  "INTO",
  "IS",
  "JOIN",
  "LEFT",
  "LIMIT",
  "NOT",
  "NULL",
  "OFFSET",
  "ON",
  "OR",
  "ORDER",
  "OUTER",
  "PRIMARY",
  "RIGHT",
  "SELECT",
  "SET",
  "TABLE",
  "THEN",
  "UNION",
  "UPDATE",
  "VALUES",
  "WHEN",
  "WHERE",
  "WITH",
]);

const SHELL_KEYWORDS = new Set([
  "case",
  "do",
  "done",
  "elif",
  "else",
  "esac",
  "export",
  "fi",
  "for",
  "function",
  "if",
  "in",
  "local",
  "readonly",
  "return",
  "set",
  "then",
  "unset",
  "until",
  "while",
]);

const CLIKE_KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "chan",
  "const",
  "continue",
  "default",
  "defer",
  "else",
  "enum",
  "false",
  "fn",
  "for",
  "func",
  "go",
  "if",
  "impl",
  "import",
  "in",
  "interface",
  "let",
  "loop",
  "map",
  "match",
  "mod",
  "mut",
  "nil",
  "null",
  "package",
  "pub",
  "range",
  "return",
  "select",
  "self",
  "struct",
  "switch",
  "trait",
  "true",
  "type",
  "use",
  "var",
  "where",
  "while",
]);

/** Resolves a highlight family from an explicit language tag or file path. */
export function resolveHighlightFamily(
  language?: string,
  filePath?: string,
): HighlightFamily {
  if (language) {
    const direct = LANG_ALIAS[language.trim().toLowerCase()];
    if (direct) return direct;
  }
  if (filePath) {
    const ext = filePath.split(".").pop()?.toLowerCase();
    if (ext && LANG_ALIAS[ext]) return LANG_ALIAS[ext];
  }
  return "plain";
}

function matchTokens(
  line: string,
  re: RegExp,
  classify: (match: RegExpExecArray) => SyntaxTokenKind,
): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    if (match.index > last) {
      tokens.push({ kind: "plain", text: line.slice(last, match.index) });
    }
    tokens.push({ kind: classify(match), text: match[0] });
    last = match.index + match[0].length;
    if (match[0].length === 0) re.lastIndex += 1;
  }
  if (last < line.length) {
    tokens.push({ kind: "plain", text: line.slice(last) });
  }
  return tokens;
}

/** Tokenizes a single line of code into semantic highlight spans. */
export function tokenizeCodeLine(
  line: string,
  family: HighlightFamily,
): SyntaxToken[] {
  if (!line || family === "plain") {
    return line ? [{ kind: "plain", text: line }] : [];
  }

  if (family === "json") {
    return matchTokens(
      line,
      /(\/\/.*$)|("(?:[^"\\]|\\.)*"(?=\s*:))|("(?:[^"\\]|\\.)*")|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g,
      (m) =>
        m[1] ? "comment" : m[2] ? "attr" : m[3] ? "str" : m[4] ? "kw" : "num",
    );
  }

  if (family === "css") {
    return matchTokens(
      line,
      /(\/\*[\s\S]*?\*\/|\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(@[a-zA-Z-]+)|(--[a-zA-Z0-9-]+)|(\b[a-z-]+(?=\s*:))|(\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|ms|s|deg|ch)?\b)/g,
      (m) =>
        m[1]
          ? "comment"
          : m[2]
            ? "str"
            : m[3]
              ? "kw"
              : m[4] || m[5]
                ? "attr"
                : "num",
    );
  }

  if (family === "shell") {
    return matchTokens(
      line,
      /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\$\{?[A-Za-z_][A-Za-z0-9_]*\}?)|(--?[A-Za-z0-9-]+)|(\b\d+(?:\.\d+)?\b)|(\b[a-zA-Z_][a-zA-Z0-9_-]*\b)/g,
      (m) => {
        if (m[1]) return "comment";
        if (m[2]) return "str";
        if (m[3]) return "type";
        if (m[4]) return "attr";
        if (m[5]) return "num";
        return SHELL_KEYWORDS.has(m[0]) ? "kw" : "plain";
      },
    );
  }

  if (family === "python") {
    return matchTokens(
      line,
      /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(@[A-Za-z_][A-Za-z0-9_.]*)|(\b[A-Za-z_][A-Za-z0-9_]*(?=\s*\())|(\b0x[0-9a-fA-F_]+\b|\b\d[\d_]*(?:\.[\d_]+)?\b)|(\b[A-Z][A-Za-z0-9_]*\b)|(\b[a-z_][A-Za-z0-9_]*\b)/g,
      (m) => {
        if (m[1]) return "comment";
        if (m[2]) return "str";
        if (m[3]) return "attr";
        if (m[4]) return PYTHON_KEYWORDS.has(m[0]) ? "kw" : "fn";
        if (m[5]) return "num";
        if (m[6]) return PYTHON_KEYWORDS.has(m[0]) ? "kw" : "type";
        return PYTHON_KEYWORDS.has(m[0]) ? "kw" : "plain";
      },
    );
  }

  if (family === "sql") {
    return matchTokens(
      line,
      /(--.*$)|('(?:[^'\\]|''|\\.)*'|"(?:[^"\\]|\\.)*")|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g,
      (m) => {
        if (m[1]) return "comment";
        if (m[2]) return "str";
        if (m[3]) return "num";
        return SQL_KEYWORDS.has(m[0].toUpperCase()) ? "kw" : "plain";
      },
    );
  }

  if (family === "config") {
    return matchTokens(
      line,
      /(#.*$|\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\b[A-Za-z_][A-Za-z0-9_.-]*(?=\s*[:=]))|\b(true|false|null)\b|(\b\d+(?:\.\d+)?\b)/g,
      (m) =>
        m[1] ? "comment" : m[2] ? "str" : m[3] ? "attr" : m[4] ? "kw" : "num",
    );
  }

  const keywords = family === "clike" ? CLIKE_KEYWORDS : JS_KEYWORDS;
  return matchTokens(
    line,
    /(\/\/.*$|\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(<\/?[A-Za-z][A-Za-z0-9-]*)|(\b[A-Za-z_$][A-Za-z0-9_$-]*(?=\s*=[^=]))|(\b[A-Za-z_$][A-Za-z0-9_$]*(?=\s*\())|(\b0x[0-9a-fA-F_]+\b|\b\d[\d_]*(?:\.[\d_]+)?\b)|(\b[A-Z][A-Za-z0-9_]*\b)|(\b[a-z_$][A-Za-z0-9_$]*\b)/g,
    (m) => {
      if (m[1]) return "comment";
      if (m[2]) return "str";
      if (m[3]) return "tag";
      if (m[4]) return "attr";
      if (m[5]) return keywords.has(m[0]) ? "kw" : "fn";
      if (m[6]) return "num";
      if (m[7]) return keywords.has(m[0]) ? "kw" : "type";
      return keywords.has(m[0]) ? "kw" : "plain";
    },
  );
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Builds structured diff rows from either a `before`/`after` pair or a unified
 * patch / `+/-` diff snippet in `code`.
 */
export function buildExcerptDiffRows(input: {
  code?: string;
  before?: string;
  after?: string;
  startLine?: number;
}): ExcerptDiffRow[] {
  const base = input.startLine ?? 1;
  if (input.before !== undefined && input.after !== undefined) {
    let oldLine = base;
    let newLine = base;
    return computeLineDiff(input.before, input.after).map((entry) => {
      if (entry.kind === "remove") {
        return { kind: "remove", oldLine: oldLine++, text: entry.text };
      }
      if (entry.kind === "add") {
        return { kind: "add", newLine: newLine++, text: entry.text };
      }
      return {
        kind: "context",
        oldLine: oldLine++,
        newLine: newLine++,
        text: entry.text,
      };
    });
  }

  const raw = (input.code ?? "").replace(/\r\n/g, "\n").split("\n");
  const rows: ExcerptDiffRow[] = [];
  let oldLine = base;
  let newLine = base;
  let sawHunk = false;

  for (const line of raw) {
    if (
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      (!sawHunk && (line.startsWith("--- ") || line.startsWith("+++ ")))
    ) {
      continue;
    }
    const hunk = HUNK_HEADER.exec(line);
    if (hunk) {
      sawHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (line.startsWith("\\ No newline at end of file")) continue;
    if (line.startsWith("-")) {
      rows.push({ kind: "remove", oldLine: oldLine++, text: line.slice(1) });
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", newLine: newLine++, text: line.slice(1) });
    } else if (line.startsWith(" ")) {
      rows.push({
        kind: "context",
        oldLine: oldLine++,
        newLine: newLine++,
        text: line.slice(1),
      });
    } else {
      rows.push({
        kind: "context",
        oldLine: oldLine++,
        newLine: newLine++,
        text: line,
      });
    }
  }
  return rows;
}
