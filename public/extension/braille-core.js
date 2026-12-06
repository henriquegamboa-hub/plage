/**
 * Cœur partagé : braille français intégral (grade 1, sans abréviations),
 * découpage en cellules, raccourcis clavier.
 *
 * Les préfixes occupent une cellule :
 *   - majuscule : ⠠ (point 6) avant la lettre
 *   - nombre    : ⠼ (points 3-4-5-6) avant la série de chiffres (a–j)
 *
 * Les index (`textIndex`) sont des unités UTF-16, comme `selectionStart`.
 */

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

const CAP = dots(6);
const NUM = dots(3, 4, 5, 6);

/** Lettres, accents français, et les dix chiffres (a = 1 … j = 0). */
const LETTERS = {
  a: dots(1),
  b: dots(1, 2),
  c: dots(1, 4),
  d: dots(1, 4, 5),
  e: dots(1, 5),
  f: dots(1, 2, 4),
  g: dots(1, 2, 4, 5),
  h: dots(1, 2, 5),
  i: dots(2, 4),
  j: dots(2, 4, 5),
  k: dots(1, 3),
  l: dots(1, 2, 3),
  m: dots(1, 3, 4),
  n: dots(1, 3, 4, 5),
  o: dots(1, 3, 5),
  p: dots(1, 2, 3, 4),
  q: dots(1, 2, 3, 4, 5),
  r: dots(1, 2, 3, 5),
  s: dots(2, 3, 4),
  t: dots(2, 3, 4, 5),
  u: dots(1, 3, 6),
  v: dots(1, 2, 3, 6),
  w: dots(2, 4, 5, 6),
  x: dots(1, 3, 4, 6),
  y: dots(1, 3, 4, 5, 6),
  z: dots(1, 3, 5, 6),
  ç: dots(1, 2, 3, 4, 6),
  é: dots(1, 2, 3, 4, 5, 6),
  à: dots(1, 2, 3, 5, 6),
  è: dots(2, 3, 4, 6),
  ù: dots(2, 3, 4, 5, 6),
  â: dots(1, 6),
  ê: dots(1, 2, 6),
  î: dots(1, 4, 6),
  ô: dots(1, 4, 5, 6),
  û: dots(1, 5, 6),
  ë: dots(1, 2, 4, 6),
  ï: dots(1, 2, 4, 5, 6),
  ü: dots(1, 2, 5, 6),
  œ: dots(2, 4, 6),
};

/** Ponctuation du braille français littéraire (grade 1). */
const PUNCT = {
  ",": dots(2),
  ";": dots(2, 3),
  ":": dots(2, 5),
  ".": dots(2, 5, 6),
  "?": dots(2, 6),
  "!": dots(2, 3, 5),
  "'": dots(3),
  "’": dots(3),
  "‘": dots(3),
  "-": dots(3, 6),
  "–": dots(3, 6),
  "—": dots(3, 6),
  "«": dots(2, 3, 6),
  "“": dots(2, 3, 6),
  '"': dots(2, 3, 6),
  "(": dots(2, 3, 6),
  "»": dots(3, 5, 6),
  "”": dots(3, 5, 6),
  ")": dots(3, 5, 6),
  "/": dots(3, 4),
};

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
    if (ch >= "0" && ch <= "9") {
      out.push(cell(NUM, "num", i, "num"));
      while (i < src.length && src[i] >= "0" && src[i] <= "9") {
        const d = src[i];
        const letter = "jabcdefghi"[Number(d)];
        out.push(cell(LETTERS[letter] ?? 0, d, i, "char"));
        i += 1;
      }
      continue;
    }
    const lower = ch.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(LETTERS, lower)) {
      if (lower !== ch) out.push(cell(CAP, "maj", i, "cap"));
      out.push(cell(LETTERS[lower], ch, i, "char"));
      i += ch.length;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(PUNCT, ch)) {
      out.push(cell(PUNCT[ch], ch, i, "char"));
      i += ch.length;
      continue;
    }
    out.push(cell(0, ch, i, "unknown"));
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
  followFocus: true,
  showCursorPins: true,
};

/**
 * Huit boutons principaux, ordre physique d’une machine Perkins
 * sur un clavier US ANSI : `a s d f j k l ;`.
 * Point 7 (a) majuscule, point 8 (;) accents et signes.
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
  return `Points (US ANSI) : ${dots} → ${points}. Flèches : panoramique. Début / Fin, Espace, Effacement, F1–F4. Routage ${map.label} : ${routing}. Maj : fenêtre suivante. Échap coupe le mapping.`;
}
