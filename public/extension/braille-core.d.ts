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

export function chordDot(code: string | undefined): number | null;
export function dotsFromMask(mask: number): number[];
export function rawDots(values: Iterable<number>): number[];
export function cellsFromPayload(detail: unknown): Normalized;
export function isNumpadCode(code: string | undefined): boolean;
export function numpadCommand(code: string | undefined): Binding | null;
export function helpText(): string;

export const DEFAULT_SETTINGS: DefaultSettings;
