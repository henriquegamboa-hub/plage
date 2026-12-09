/**
 * Cœur partagé : cellules braille brutes et raccourcis clavier.
 *
 * Une cellule est un masque des points 1 à 8. Aucune table ne relie
 * ces points à un caractère, dans un sens ni dans l’autre.
 * Le texte imprimé, s’il arrive, reste un libellé : il ne devient pas une ligne.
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

/**
 * Points 1–8, uniques et triés. Une liste vide n’est pas un code.
 * @param {Iterable<number>} values
 * @returns {number[]}
 */
export function rawDots(values) {
  const unique = [...new Set(values)].filter((dot) => Number.isInteger(dot) && dot >= 1 && dot <= 8);
  unique.sort((a, b) => a - b);
  return unique;
}

/** Codes physiques Perkins, comme vis-à-vis. La touche A est le point 7. Le pavé 1–8 est le point du même numéro. */
export const CHORD_DOTS = {
  KeyA: 7,
  KeyS: 3,
  KeyD: 2,
  KeyF: 1,
  KeyJ: 4,
  KeyK: 5,
  KeyL: 6,
  Semicolon: 8,
  Numpad1: 1,
  Numpad2: 2,
  Numpad3: 3,
  Numpad4: 4,
  Numpad5: 5,
  Numpad6: 6,
  Numpad7: 7,
  Numpad8: 8,
};

/**
 * Pavé hors points : 0 espace, 9 effacement, point F4, entrée F1, plus F2, moins F3, étoile suivant, barre précédent.
 * @param {string | undefined} code
 * @returns {Binding | null}
 */
export function numpadCommand(code) {
  switch (code) {
    case "Numpad0":
      return { key: " ", shift: false, action: "space" };
    case "Numpad9":
      return { key: "Backspace", shift: false, action: "backspace" };
    case "NumpadDecimal":
    case "NumpadComma":
      return { key: "F4", shift: false, action: "function", name: "F4" };
    case "NumpadEnter":
      return { key: "F1", shift: false, action: "function", name: "F1" };
    case "NumpadAdd":
      return { key: "F2", shift: false, action: "function", name: "F2" };
    case "NumpadSubtract":
      return { key: "F3", shift: false, action: "function", name: "F3" };
    case "NumpadMultiply":
      return { key: "ArrowRight", shift: false, action: "pan-right" };
    case "NumpadDivide":
      return { key: "ArrowLeft", shift: false, action: "pan-left" };
    default:
      return null;
  }
}

/** @param {string} code */
export function chordDot(code) {
  return Object.prototype.hasOwnProperty.call(CHORD_DOTS, code) ? CHORD_DOTS[code] : null;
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
  const textIndex = Number.isInteger(obj.textIndex) ? /** @type {number} */ (obj.textIndex) : -1;
  return cell(mask, "", textIndex, kind);
}

/**
 * @param {string} braille
 * @param {unknown} labels
 * @param {unknown} textIndexes
 * @returns {Cell[]}
 */
function cellsFromBraille(braille, textIndexes) {
  /** @type {Cell[]} */
  const out = [];
  const indexList = Array.isArray(textIndexes) ? textIndexes : null;
  for (let i = 0; i < braille.length; i++) {
    const cp = braille.codePointAt(i) ?? 0;
    if (cp > 0xffff) {
      i += 1;
      continue;
    }
    if (cp < 0x2800 || cp > 0x28ff) continue;
    const textIndex = indexList && Number.isInteger(indexList[out.length]) ? indexList[out.length] : out.length;
    out.push(cell(cp - 0x2800, "", textIndex, "raw"));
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

  if (Array.isArray(d.cells)) {
    cells = d.cells.map(normalizeCell);
  } else if (typeof d.braille === "string" && d.braille.length) {
    cells = cellsFromBraille(d.braille, d.textIndexes);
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
  encodeMode: "release",
  tempo: 0,
  followFocus: true,
  showCursorPins: true,
};

/**
 * Huit boutons principaux, ordre physique d’une machine Perkins
 * sur un clavier US ANSI : `a s d f j k l ;`.
 * Point 7 (a) et point 8 (;) complètent l’accord. L’accord reste la liste des points.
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

/** Vrai pour Numpad0 … NumpadEnter. Le pavé est réservé à Plage. */
export function isNumpadCode(code) {
  return typeof code === "string" && code.startsWith("Numpad");
}

/** @param {string} _keymapId */
export function helpText(_keymapId) {
  return "Seul le pavé numérique sert à Plage. 1 à 8 : points. 0 : espace. 9 : effacement. Point : F4. Entrée : F1. Plus : F2. Moins : F3. Étoile : suivant. Barre : précédent. Échap coupe le mapping. Les autres touches restent à la page.";
}
