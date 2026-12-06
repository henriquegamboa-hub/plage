/**
 * Lecteur de table de caractères BRLTTY (.ttb / .tti).
 * Même règles que src/lib/text-table.ts.
 */

/**
 * @typedef {{ char: string, dots: number[], enter: boolean, show: boolean }} TextTableEntry
 * @typedef {{ name: string, entries: TextTableEntry[] }} TextTable
 * @typedef {{ text: string, index: number, line: number, path: string }} Cursor
 * @typedef {{ from: string, to: string, path: string, line: number }} Alias
 */

/**
 * @param {string} source
 * @param {string} path
 * @param {(path: string) => string} readInclude
 * @returns {TextTable}
 */
export function parseTextTable(source, path, readInclude) {
  /** @type {TextTableEntry[]} */
  const entries = [];
  /** @type {Map<string, TextTableEntry>} */
  const byChar = new Map();
  const entered = new Set();
  /** @type {Alias[]} */
  const aliases = [];
  let name = "";

  /**
   * @param {string} filePath
   * @param {string[]} stack
   * @param {string} [initial]
   */
  const load = (filePath, stack, initial) => {
    if (stack.includes(filePath)) {
      fail(filePath, 0, `Inclusion en boucle : ${[...stack, filePath].join(" → ")}`);
    }
    const text = (initial ?? readInclude(filePath)).replace(/^\uFEFF/, "");
    stack.push(filePath);
    const root = stack.length === 1;
    let lineNo = 0;
    for (const raw of text.split(/\r?\n/)) {
      lineNo += 1;
      const line = raw.trim();
      if (line === "") continue;
      if (line.startsWith("#")) {
        if (root && name === "") {
          const named = /^#\s*name\s+(.+)$/i.exec(line);
          if (named) name = named[1].trim();
        }
        continue;
      }
      /** @type {Cursor} */
      const cursor = { text: raw, index: 0, line: lineNo, path: filePath };
      skipSpace(cursor);
      const opcode = readWord(cursor);
      if (opcode === "include") {
        load(joinTablePath(filePath, parsePath(cursor)), stack);
        continue;
      }
      if (opcode === "alias") {
        const from = parseCharacter(cursor);
        const to = parseCharacter(cursor);
        expectEnd(cursor);
        aliases.push({ from, to, path: filePath, line: cursor.line });
        continue;
      }
      if (opcode === "char" || opcode === "glyph" || opcode === "input" || opcode === "byte") {
        const character = parseCharacter(cursor);
        const dots = parseDots(cursor);
        expectEnd(cursor);
        addEntry(entries, byChar, entered, filePath, cursor.line, character, dots, opcode);
        continue;
      }
      fail(filePath, cursor.line, `Directive non prise en charge : ${opcode}`);
    }
    stack.pop();
  };

  load(path, [], source);
  applyAliases(entries, byChar, entered, aliases);

  return { name: name.trim() || defaultName(path), entries };
}

/**
 * @param {TextTableEntry[]} entries
 * @param {Map<string, TextTableEntry>} byChar
 * @param {Set<string>} entered
 * @param {string} path
 * @param {number} line
 * @param {string} character
 * @param {number[]} dots
 * @param {string} opcode
 */
function addEntry(entries, byChar, entered, path, line, character, dots, opcode) {
  if (byChar.has(character)) fail(path, line, `Caractère en double : ${character}`);
  const key = dots.join("-");
  const show = opcode === "char" || opcode === "glyph" || opcode === "byte";
  const wantsKey = (opcode === "char" || opcode === "byte" || opcode === "input") && dots.length > 0;
  const enter = wantsKey && !entered.has(key);
  if (enter) entered.add(key);
  /** @type {TextTableEntry} */
  const entry = { char: character, dots, enter, show };
  entries.push(entry);
  byChar.set(character, entry);
}

/**
 * @param {TextTableEntry[]} entries
 * @param {Map<string, TextTableEntry>} byChar
 * @param {Set<string>} entered
 * @param {Alias[]} aliases
 */
function applyAliases(entries, byChar, entered, aliases) {
  for (const alias of aliases) {
    if (byChar.has(alias.from)) fail(alias.path, alias.line, `Caractère en double : ${alias.from}`);
    const target = byChar.get(alias.to);
    if (!target || !target.show) fail(alias.path, alias.line, `Alias sans caractère cible : ${alias.to}`);
    const key = target.dots.join("-");
    const enter = target.dots.length > 0 && !entered.has(key);
    if (enter) entered.add(key);
    /** @type {TextTableEntry} */
    const entry = { char: alias.from, dots: target.dots, enter, show: true };
    entries.push(entry);
    byChar.set(alias.from, entry);
  }
}

/** @param {string} path */
function defaultName(path) {
  const stem = path.split("/").pop()?.replace(/\.(ttb|tti)$/i, "") ?? "Table";
  return stem.charAt(0).toLocaleUpperCase("fr-FR") + stem.slice(1);
}

/** @param {string} from @param {string} spec */
function joinTablePath(from, spec) {
  const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
  /** @type {string[]} */
  const parts = [];
  for (const part of `${dir}/${spec}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) fail(from, 0, `Inclusion hors du dossier tables : ${spec}`);
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

/** @param {string} path @param {number} line @param {string} message @returns {never} */
function fail(path, line, message) {
  const where = line > 0 ? `${path}:${line}` : path;
  throw new Error(`${message} (${where})`);
}

/** @param {Cursor} cursor */
function skipSpace(cursor) {
  while (cursor.index < cursor.text.length) {
    const ch = cursor.text[cursor.index];
    if (ch !== " " && ch !== "\t") return;
    cursor.index += 1;
  }
}

/** @param {Cursor} cursor */
function readWord(cursor) {
  skipSpace(cursor);
  const start = cursor.index;
  while (cursor.index < cursor.text.length) {
    const ch = cursor.text[cursor.index];
    if (ch === " " || ch === "\t" || ch === "#") break;
    cursor.index += 1;
  }
  if (start === cursor.index) fail(cursor.path, cursor.line, "Directive manquante");
  return cursor.text.slice(start, cursor.index);
}

/** @param {Cursor} cursor */
function expectEnd(cursor) {
  skipSpace(cursor);
  if (cursor.index < cursor.text.length && cursor.text[cursor.index] !== "#") {
    fail(cursor.path, cursor.line, `Texte en trop : ${cursor.text.slice(cursor.index).trim()}`);
  }
}

/** @param {Cursor} cursor */
function parsePath(cursor) {
  skipSpace(cursor);
  let path = "";
  while (cursor.index < cursor.text.length && cursor.text[cursor.index] !== "#") {
    const ch = cursor.text[cursor.index];
    if (ch === "\\" && cursor.text[cursor.index + 1] === "s") {
      path += " ";
      cursor.index += 2;
      continue;
    }
    if (ch === "\\" && cursor.text[cursor.index + 1] === "\\") {
      path += "\\";
      cursor.index += 2;
      continue;
    }
    path += ch;
    cursor.index += 1;
  }
  path = path.trim();
  if (path === "") fail(cursor.path, cursor.line, "Fichier manquant");
  return path;
}

/** @param {Cursor} cursor */
function parseCharacter(cursor) {
  skipSpace(cursor);
  if (cursor.index >= cursor.text.length || cursor.text[cursor.index] === "#") {
    fail(cursor.path, cursor.line, "Caractère manquant");
  }
  if (cursor.text[cursor.index] !== "\\") {
    const char = String.fromCodePoint(cursor.text.codePointAt(cursor.index) ?? 0);
    cursor.index += char.length;
    return char;
  }
  cursor.index += 1;
  const mark = cursor.text[cursor.index];
  cursor.index += 1;
  if (mark === "\\") return "\\";
  if (mark === "s") return " ";
  if (mark === "t") return "\t";
  if (mark === "#") return "#";
  if (mark === "x" || mark === "X") return String.fromCharCode(readHex(cursor, 2));
  if (mark === "u") return String.fromCodePoint(readHex(cursor, 4));
  if (mark === "U") return String.fromCodePoint(readHex(cursor, 8));
  if (mark === "<") fail(cursor.path, cursor.line, "Nom Unicode non pris en charge");
  if (mark === "{") fail(cursor.path, cursor.line, "Variable non prise en charge");
  fail(cursor.path, cursor.line, `Échappement inconnu : \\${mark ?? ""}`);
}

/** @param {Cursor} cursor @param {number} count */
function readHex(cursor, count) {
  const hex = cursor.text.slice(cursor.index, cursor.index + count);
  if (!new RegExp(`^[0-9A-Fa-f]{${count}}$`).test(hex)) {
    fail(cursor.path, cursor.line, `Hexadécimal incomplet : \\${hex}`);
  }
  cursor.index += count;
  return Number.parseInt(hex, 16);
}

/** @param {Cursor} cursor */
function parseDots(cursor) {
  skipSpace(cursor);
  if (cursor.index >= cursor.text.length || cursor.text[cursor.index] === "#") {
    fail(cursor.path, cursor.line, "Points manquants");
  }
  if (cursor.text[cursor.index] === "(") {
    cursor.index += 1;
    /** @type {number[]} */
    const dots = [];
    while (cursor.index < cursor.text.length && cursor.text[cursor.index] !== ")") {
      const ch = cursor.text[cursor.index];
      cursor.index += 1;
      if (ch === " " || ch === "\t") continue;
      if (ch < "1" || ch > "8") fail(cursor.path, cursor.line, `Point invalide : ${ch}`);
      dots.push(Number(ch));
    }
    if (cursor.text[cursor.index] !== ")") fail(cursor.path, cursor.line, "Parenthèse fermante manquante");
    cursor.index += 1;
    return sortedDots(cursor, dots);
  }
  const start = cursor.index;
  while (cursor.index < cursor.text.length) {
    const ch = cursor.text[cursor.index];
    if (ch === " " || ch === "\t" || ch === "#") break;
    cursor.index += 1;
  }
  const token = cursor.text.slice(start, cursor.index);
  if (token === "0") return [];
  if (!/^[1-8]+$/.test(token)) fail(cursor.path, cursor.line, `Points invalides : ${token}`);
  return sortedDots(cursor, [...token].map(Number));
}

/** @param {Cursor} cursor @param {number[]} dots */
function sortedDots(cursor, dots) {
  const seen = new Set();
  for (const dot of dots) {
    if (seen.has(dot)) fail(cursor.path, cursor.line, `Point répété : ${dot}`);
    seen.add(dot);
  }
  return [...seen].sort((a, b) => a - b);
}
