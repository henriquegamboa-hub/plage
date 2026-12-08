export type CellKind = "char" | "cap" | "num" | "space" | "break" | "raw" | "unknown";

export interface Cell {
  mask: number;
  unicode: string;
  label: string;
  textIndex: number;
  kind: CellKind;
}

export interface Normalized {
  cells: Cell[];
  text: string;
  cursor: number | null;
  cursorCell: number | null;
  sourceLabel: string;
}

export interface Binding {
  key: string;
  shift: boolean;
  action: string;
  cell?: number;
  name?: string;
  dot?: number;
}

export const DOT_KEYS: readonly { key: string; dot: number }[];

export interface KeyLike {
  key?: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

export interface DefaultSettings {
  cellCount: number;
  renderMode: string;
  keyboard: boolean;
  keymap: string;
  encodeMode: string;
  tempo: number;
  followFocus: boolean;
  showCursorPins: boolean;
}

export const CHORD_DOTS: Readonly<Record<string, number>>;
export function chordDot(code: string | undefined): number | null;

export function dots(...ns: number[]): number;
export function unicodeFromMask(mask: number): string;
export function dotsFromMask(mask: number): number[];
export function rawDots(values: Iterable<number>): number[];
export function cellsFromPayload(detail: unknown): Normalized;
export function bindingsFor(keymapId: string): Binding[];
export function matchBinding(event: KeyLike, bindings: readonly Binding[]): Binding | null;
export function hintForCell(index: number, keymapId: string): string;
export function isNumpadCode(code: string | undefined): boolean;
export function numpadCommand(code: string | undefined): Binding | null;
export function helpText(keymapId: string): string;

export const KEYMAPS: Record<string, { id: string; label: string; plain: string }>;
export const DEFAULT_SETTINGS: DefaultSettings;
