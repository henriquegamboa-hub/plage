export {};

declare global {
  interface PlageHidDetail {
    action?: string;
    text?: string | null;
    textIndex?: number | null;
    absoluteCell?: number | null;
    dot?: number | null;
    dots?: number[] | null;
    key?: string | null;
    cell?: number | null;
  }

  interface PlageHIDController {
    vendorId: number;
    productId: number;
    usagePage: number;
    emitInput(detail: PlageHidDetail, options?: { typeIntoFocus?: boolean }): void;
    setCellCount(count: number): void;
  }

  interface Window {
    PlageHID?: PlageHIDController;
  }
}
