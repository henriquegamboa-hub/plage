/**
 * Cœur partagé : tables d’accords BRLTTY, découpage en cellules, raccourcis clavier.
 *
 * Sans cellules fournies par la page, un caractère de la table active devient
 * une cellule. Igel est la table de départ. Espace et saut de ligne restent vides.
 *
 * Les index (`textIndex`) sont des unités UTF-16, comme `selectionStart`.
 */
import { parseTextTable } from "./text-table.js";

const D = [0, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80];

/** @param {...number} ns Points 1–8. */
export function dots(...ns) {
  let mask = 0;
  for (const n of ns) if (n >= 1 && n <= 8) mask |= D[n];
  return mask;
}

/** @param {number} mask */
export function unicodeFromMask(mask) {
  return String.fromCodePoint(0x2800 + (mask & 0xff));
}

/** @param {number} mask */
export function dotsFromMask(mask) {
  /** @type {number[]} */
  const list = [];
  for (let i = 1; i <= 8; i++) if (mask & D[i]) list.push(i);
  return list;
}

/** Fichier choisi quand aucun réglage n’en nomme un autre. */
export const DEFAULT_TABLE_ID = "igel.ttb";

/**
 * @typedef {{ char: string, dots: number[] }} Sign
 * @typedef {{ char: string, dots: number[] }} ChordHit
 * @typedef {{
 *   id: string,
 *   name: string,
 *   byChar: Map<string, number[]>,
 *   signs: Sign[],
 *   resolveChord: (rawDots: number[]) => ChordHit | null,
 * }} CompiledTable
 */

/** Codes physiques Perkins, comme vis-à-vis. La touche A est le point 7. */
export const CHORD_DOTS = {
  KeyA: 7,
  KeyS: 3,
  KeyD: 2,
  KeyF: 1,
  KeyJ: 4,
  KeyK: 5,
  KeyL: 6,
  Semicolon: 8,
};

/** @param {string} code */
export function chordDot(code) {
  return Object.prototype.hasOwnProperty.call(CHORD_DOTS, code) ? CHORD_DOTS[code] : null;
}

/** @type {CompiledTable[]} */
let catalogs = [];
let activeId = DEFAULT_TABLE_ID;

/**
 * @param {string} path
 * @param {(path: string) => string} read
 * @returns {CompiledTable}
 */
function compileTable(path, read) {
  const parsed = parseTextTable(read(path), path, read);
  /** @type {Sign[]} */
  const signs = parsed.entries
    .filter((entry) => entry.show && entry.dots.length > 0)
    .map((entry) => ({ dots: entry.dots, char: entry.char }));
  const signOf = new Map(signs.map((sign) => [sign.char, sign]));
  /** @type {Map<string, Sign>} */
  const byKey = new Map();
  /** @type {Map<string, number[]>} */
  const byChar = new Map();
  for (const entry of parsed.entries) {
    if (entry.show) {
      if (byChar.has(entry.char)) throw new Error(`Caractère en double : ${entry.char} (${path})`);
      byChar.set(entry.char, entry.dots);
    }
    if (!entry.enter) continue;
    const sign = signOf.get(entry.char);
    if (sign) byKey.set(entry.dots.join("-"), sign);
  }
  const apostrophe = byChar.get("'");
  if (apostrophe) {
    if (!byChar.has("’")) byChar.set("’", apostrophe);
    if (!byChar.has("‘")) byChar.set("‘", apostrophe);
  }
  return {
    id: path,
    name: parsed.name,
    byChar,
    signs,
    resolveChord(rawDots) {
      const unique = [...new Set(rawDots)].filter((dot) => dot >= 1 && dot <= 8).sort((a, b) => a - b);
      if (unique.length === 0) return null;
      const found = byKey.get(unique.join("-"));
      if (!found) return null;
      return { char: found.char, dots: found.dots };
    },
  };
}

/** @returns {CompiledTable | null} */
export function activeTable() {
  return catalogs.find((entry) => entry.id === activeId) || catalogs[0] || null;
}

/** @param {CompiledTable} table */
function isIgelFile(table) {
  return table.id.split("/").pop()?.toLowerCase() === "igel.ttb";
}

/**
 * @param {Iterable<[string, string]>} pairs
 */
export function installTableSources(pairs) {
  const sources = new Map(pairs);
  const read = (path) => {
    const source = sources.get(path);
    if (source === undefined) throw new Error(`Table introuvable : tables/${path}`);
    return source;
  };
  const selectable = [...sources.keys()].filter((path) => path.toLowerCase().endsWith(".ttb"));
  if (selectable.length === 0) throw new Error("Aucune table .ttb dans tables/");
  const compiled = selectable.map((path) => compileTable(path, read));
  const igel = compiled.find(isIgelFile) ?? compiled.find((table) => table.name.toLowerCase() === "igel");
  const defaultId = (igel ?? compiled[0]).id;
  compiled.sort((a, b) => {
    if (a.id === defaultId) return -1;
    if (b.id === defaultId) return 1;
    return a.name.localeCompare(b.name, "fr") || a.id.localeCompare(b.id, "fr");
  });
  catalogs = compiled;
  if (!compiled.some((table) => table.id === activeId)) activeId = defaultId;
}

/** Charge `tables/index.json`, puis chaque fichier qu’il nomme. */
export async function loadTables() {
  const indexUrl = new URL("./tables/index.json", import.meta.url);
  const indexRes = await fetch(indexUrl);
  if (!indexRes.ok) throw new Error("Liste des tables introuvable");
  const names = await indexRes.json();
  if (!Array.isArray(names) || names.some((name) => typeof name !== "string")) {
    throw new Error("Liste des tables illisible");
  }
  /** @type {[string, string][]} */
  const pairs = [];
  for (const path of names) {
    const res = await fetch(new URL(`./tables/${encodeURIComponent(path)}`, import.meta.url));
    if (!res.ok) throw new Error(`Table introuvable : tables/${path}`);
    pairs.push([path, await res.text()]);
  }
  installTableSources(pairs);
}

/** @returns {{ id: string, name: string, label: string }[]} */
export function listTables() {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const table of catalogs) counts.set(table.name, (counts.get(table.name) || 0) + 1);
  return catalogs.map((table) => ({
    id: table.id,
    name: table.name,
    label: (counts.get(table.name) || 0) > 1 ? `${table.name} (${table.id})` : table.name,
  }));
}

/** @param {string} id */
export function setActiveTable(id) {
  if (!catalogs.some((table) => table.id === id)) return false;
  activeId = id;
  return true;
}

function activeMap() {
  const table = activeTable();
  return table ? table.byChar : new Map();
}

const KINDS = new Set(["char", "cap", "num", "space", "break", "raw", "unknown"]);

/**
 * @typedef {"char" | "cap" | "num" | "space" | "break" | "raw" | "unknown"} CellKind
 * @typedef {{ mask: number, unicode: string, label: string, textIndex: number, kind: CellKind }} Cell
 */

/** @param {number} mask @param {string} label @param {number} textIndex @param {CellKind} kind @returns {Cell} */
function cell(mask, label, textIndex, kind) {
  return { mask: mask & 0xff, unicode: unicodeFromMask(mask), label, textIndex, kind };
}

/**
 * @param {string} text
 * @returns {Cell[]}
 */
export function translateText(text) {
  const src = String(text ?? "").slice(0, 8000);
  /** @type {Cell[]} */
  const out = [];
  for (let i = 0; i < src.length; ) {
    const cp = src.codePointAt(i);
    if (cp == null) break;
    const ch = String.fromCodePoint(cp);
    if (ch === "\r") {
      i += ch.length;
      continue;
    }
    if (ch === "\n") {
      out.push(cell(0, "↵", i, "break"));
      i += ch.length;
      continue;
    }
    if (ch === " " || ch === "\t") {
      out.push(cell(0, "␣", i, "space"));
      i += ch.length;
      continue;
    }
    if (cp >= 0x2800 && cp <= 0x28ff) {
      out.push(cell(cp - 0x2800, "", i, "raw"));
      i += ch.length;
      continue;
    }
    const found = activeMap().get(ch);
    if (found) out.push(cell(dots(...found), ch, i, "char"));
    else out.push(cell(0, ch, i, "unknown"));
    i += ch.length;
  }
  return out;
}

/**
 * @param {unknown} raw
 * @returns {Cell}
 */
function normalizeCell(raw) {
  const obj = raw && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
  let mask = 0;
  if (typeof obj.mask === "number" && Number.isFinite(obj.mask)) mask = obj.mask & 0xff;
  else if (Array.isArray(obj.dots)) mask = dots(...obj.dots.map(Number));
  else if (typeof obj.unicode === "string" && obj.unicode) {
    const cp = obj.unicode.codePointAt(0) ?? 0;
    if (cp >= 0x2800 && cp <= 0x28ff) mask = cp - 0x2800;
  }
  const kind = typeof obj.kind === "string" && KINDS.has(obj.kind) ? /** @type {CellKind} */ (obj.kind) : "raw";
  const label = typeof obj.label === "string" ? obj.label : "";
  const textIndex = Number.isInteger(obj.textIndex) ? /** @type {number} */ (obj.textIndex) : -1;
  return cell(mask, label, textIndex, kind);
}

/**
 * @param {string} braille
 * @param {unknown} labels
 * @param {unknown} textIndexes
 * @returns {Cell[]}
 */
function cellsFromBraille(braille, labels, textIndexes) {
  /** @type {Cell[]} */
  const out = [];
  const labelList = Array.isArray(labels) ? labels : null;
  const indexList = Array.isArray(textIndexes) ? textIndexes : null;
  for (let i = 0; i < braille.length; i++) {
    const cp = braille.codePointAt(i) ?? 0;
    if (cp > 0xffff) {
      i += 1;
      continue;
    }
    if (cp < 0x2800 || cp > 0x28ff) continue;
    const label = labelList && typeof labelList[out.length] === "string" ? labelList[out.length] : "";
    const textIndex = indexList && Number.isInteger(indexList[out.length]) ? indexList[out.length] : out.length;
    out.push(cell(cp - 0x2800, label, textIndex, "raw"));
  }
  return out;
}

/**
 * @param {unknown} detail
 * @returns {{ cells: Cell[], text: string, cursor: number | null, cursorCell: number | null, sourceLabel: string }}
 */
export function cellsFromPayload(detail) {
  const empty = { cells: /** @type {Cell[]} */ ([]), text: "", cursor: null, cursorCell: null, sourceLabel: "" };
  if (!detail || typeof detail !== "object") return empty;
  const d = /** @type {Record<string, unknown>} */ (detail);
  const sourceLabel = typeof d.source === "string" ? d.source : "";
  let cursor = null;
  let cursorCell = null;
  if (Number.isInteger(d.cursor) && /** @type {number} */ (d.cursor) >= 0) {
    if (d.cursorKind === "cell") cursorCell = /** @type {number} */ (d.cursor);
    else cursor = /** @type {number} */ (d.cursor);
  }

  /** @type {Cell[]} */
  let cells = [];
  let text = typeof d.text === "string" ? d.text.slice(0, 8000) : "";

  if (Array.isArray(d.cells) && d.cells.length) {
    cells = d.cells.map(normalizeCell);
  } else if (typeof d.braille === "string" && d.braille.length) {
    cells = cellsFromBraille(d.braille, d.labels, d.textIndexes);
  } else {
    cells = translateText(text);
  }

  if (cursor != null && text && cursor > text.length) cursor = text.length;
  return { cells, text, cursor, cursorCell, sourceLabel };
}

/**
 * Lettres de routage restantes, après les huit touches des points.
 * Ce sont les caractères produits (`KeyboardEvent.key`).
 * Le préréglage suit la disposition pour ce routage seulement.
 * Les points restent `a s d f j k l ;` (US ANSI).
 */
export const KEYMAPS = {
  azerty: { id: "azerty", label: "AZERTY", plain: "azertyuiopqsdfghjklm" },
  qwerty: { id: "qwerty", label: "QWERTY", plain: "qwertyuiopasdfghjkl;" },
};

export const DEFAULT_SETTINGS = {
  cellCount: 20,
  renderMode: "visavis",
  keyboard: false,
  keymap: "azerty",
  table: DEFAULT_TABLE_ID,
  encodeMode: "release",
  tempo: 0,
  followFocus: true,
  showCursorPins: true,
};

/**
 * Huit boutons principaux, ordre physique d’une machine Perkins
 * sur un clavier US ANSI : `a s d f j k l ;`.
 * Point 7 (a) et point 8 (;) complètent l’accord. Les signes viennent de la table.
 * @type {readonly { key: string, dot: number }[]}
 */
export const DOT_KEYS = [
  { key: "a", dot: 7 },
  { key: "s", dot: 3 },
  { key: "d", dot: 2 },
  { key: "f", dot: 1 },
  { key: "j", dot: 4 },
  { key: "k", dot: 5 },
  { key: "l", dot: 6 },
  { key: ";", dot: 8 },
];

const DOT_KEY_SET = new Set(DOT_KEYS.map((entry) => entry.key));

/**
 * @typedef {{ key: string, shift: boolean, action: string, cell?: number, name?: string, dot?: number }} Binding
 */

/** Lettres de routage, sans les huit touches des points. */
function routingPlain(keymapId) {
  const map = KEYMAPS[keymapId] || KEYMAPS.azerty;
  return [...map.plain].filter((key) => !DOT_KEY_SET.has(key)).join("");
}

/** @param {string} keymapId @returns {Binding[]} */
export function bindingsFor(keymapId) {
  const plain = routingPlain(keymapId);
  /** @type {Binding[]} */
  const bindings = [
    ...DOT_KEYS.map((entry) => ({
      key: entry.key,
      shift: false,
      action: "dot",
      dot: entry.dot,
      name: entry.key,
    })),
    { key: "ArrowLeft", shift: false, action: "pan-left" },
    { key: "ArrowRight", shift: false, action: "pan-right" },
    { key: "Home", shift: false, action: "home" },
    { key: "End", shift: false, action: "end" },
    { key: " ", shift: false, action: "space" },
    { key: "Backspace", shift: false, action: "backspace" },
    { key: "F1", shift: false, action: "function", name: "F1" },
    { key: "F2", shift: false, action: "function", name: "F2" },
    { key: "F3", shift: false, action: "function", name: "F3" },
    { key: "F4", shift: false, action: "function", name: "F4" },
  ];
  for (let i = 0; i < plain.length; i++) {
    const key = plain[i];
    bindings.push({ key, shift: false, action: "routing", cell: i });
    bindings.push({ key, shift: true, action: "routing", cell: i + plain.length });
  }
  return bindings;
}

/**
 * @param {{ key?: string, shiftKey?: boolean, altKey?: boolean, ctrlKey?: boolean, metaKey?: boolean }} event
 * @param {readonly Binding[]} bindings
 * @returns {Binding | null}
 */
export function matchBinding(event, bindings) {
  if (!event || event.metaKey || event.ctrlKey || event.altKey) return null;
  const raw = event.key;
  if (!raw || !bindings) return null;
  const key = raw.length === 1 ? raw.toLowerCase() : raw;
  const shift = !!event.shiftKey;
  for (const b of bindings) {
    if (b.key === key && !!b.shift === shift) return b;
  }
  return null;
}

/** @param {number} index @param {string} keymapId */
export function hintForCell(index, keymapId) {
  const plain = routingPlain(keymapId);
  if (index < plain.length) return plain[index];
  if (index < plain.length * 2) {
    const ch = plain[index - plain.length];
    if (ch.toLowerCase() !== ch.toUpperCase()) return ch.toUpperCase();
    return "⇧" + ch;
  }
  return "";
}

/** @param {string} keymapId */
export function helpText(keymapId) {
  const map = KEYMAPS[keymapId] || KEYMAPS.azerty;
  const dots = DOT_KEYS.map((entry) => entry.key).join(" ");
  const points = DOT_KEYS.map((entry) => String(entry.dot)).join(" ");
  const routing = routingPlain(keymapId).split("").join(" ");
  return `Points (US ANSI) : ${dots} → ${points}. L’accord suit le mode d’écriture. Flèches : panoramique. Début / Fin, Espace, Effacement, F1–F4. Routage ${map.label} : ${routing}. Maj : fenêtre suivante. Échap coupe le mapping.`;
}
