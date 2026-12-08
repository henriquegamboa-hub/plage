export {};

declare global {
  interface PlageHidDetail {
    action?: string;
    text?: string | null;
    textIndex?: number | null;
    dot?: number | null;
    key?: string | null;
    cell?: number | null;
  }

  interface PlageHIDController {
    vendorId: number;
    productId: number;
    usagePage: number;
    emitInput(detail: PlageHidDetail, options?: { typeIntoFocus?: boolean }): void;
  }

  interface Window {
    PlageHID?: PlageHIDController;
  }
}
