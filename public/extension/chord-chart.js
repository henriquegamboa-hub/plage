/** Même grille que la partie braille de vis-à-vis. Les points viennent de la table choisie. */

const LETTER_ROWS = [
  ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"],
  ["k", "l", "m", "n", "o", "p", "q", "r", "s", "t"],
  ["u", "v", "x", "y", "z", null, null, "w", null, null],
];

const ACCENT_ROWS = [
  [null, null, null, null, null, "ç", "é", "à", "è", "ù"],
  ["â", "ê", "î", "ô", "û", "ë", "ï", "ü", null, null],
  ["ä", null, null, null, "ö", null, null, null, null, "ß"],
  ["Ä", null, null, null, "Ö", "Ç", "É", "Ü", "È", null],
];

const DIGIT_ROWS = [["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]];

const SIGN_ROWS = [
  [",", ";", ":", ".", "?", "!", "'", '"', "(", ")"],
  ["[", "]", "{", "}", "<", ">", "*", "+", "-", "/"],
  ["=", "%", "&", "@", "#", "$", "€", "\\", "_", "|"],
  ["^", "•", "¦", null, null, null, null, null, null, null],
];

const LUXEMBOURG_ROWS = [["Ë"]];

const PLACED = new Set(
  [LETTER_ROWS, ACCENT_ROWS, DIGIT_ROWS, SIGN_ROWS, LUXEMBOURG_ROWS]
    .flat(2)
    .filter((char) => char !== null),
);

const CAPITALS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

/** @param {string[]} chars */
function rowsOf(chars) {
  /** @type {(string | null)[][]} */
  const rows = [];
  for (let i = 0; i < chars.length; i += 10) {
    const row = chars.slice(i, i + 10);
    while (row.length < 10) row.push(null);
    rows.push(row);
  }
  return rows;
}

/**
 * @param {{ char: string, dots: number[] }[]} signs
 * @returns {{ label: string, rows: (string | null)[][] }[]}
 */
export function chartFor(signs) {
  const known = new Set(signs.map((sign) => sign.char));
  const sections = [
    { label: "Lettres", rows: LETTER_ROWS },
    { label: "Accents", rows: ACCENT_ROWS },
    { label: "Chiffres", rows: DIGIT_ROWS },
    { label: "Signes", rows: SIGN_ROWS },
    { label: "Luxembourg", rows: LUXEMBOURG_ROWS },
  ].filter((section) => section.rows.some((row) => row.some((char) => char !== null && known.has(char))));
  const capitals = CAPITALS.filter((char) => known.has(char));
  if (capitals.length > 0) sections.push({ label: "Majuscules", rows: rowsOf(capitals) });
  const placed = new Set(PLACED);
  for (const char of CAPITALS) placed.add(char);
  /** @type {string[]} */
  const extras = [];
  for (const sign of signs) {
    if (placed.has(sign.char)) continue;
    extras.push(sign.char);
  }
  if (extras.length > 0) sections.push({ label: "Autres", rows: rowsOf(extras) });
  return sections;
}
