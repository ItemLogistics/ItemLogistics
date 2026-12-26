// The libraries of wwwroot/lib, and the browser's own reader of codes, which the compiler does not know. By hand, and only
// what the scripts use of them.

// ── Bootstrap: on every page but the public one ──────────────────────────────

/** A window, a toast, a tab or a menu that belongs to an element of the page. */
interface BootstrapPart {
    show(): void;
    hide(): void;
    /** Forgets the element; nothing of the part works after it. */
    dispose(): void;
}
interface BootstrapPartKind<Options> {
    new (element: Element, options?: Options): BootstrapPart;
    /** The one the element has, or null: also for an element that is not there. */
    getInstance(element: Element | null): BootstrapPart | null;
    getOrCreateInstance(element: Element, options?: Options): BootstrapPart;
}
interface BootstrapModalOptions {
    /** 'static': a click beside the window does not close it. */
    backdrop?: boolean | 'static';
}
interface BootstrapToastOptions {
    /** How long it stays, in ms */
    delay?: number;
}
declare var bootstrap: {
    readonly Modal: BootstrapPartKind<BootstrapModalOptions>;
    readonly Toast: BootstrapPartKind<BootstrapToastOptions>;
    readonly Tab: BootstrapPartKind<object>;
    readonly Dropdown: BootstrapPartKind<object>;
};

// ── The sound of an older Safari ─────────────────────────────────────────────

/** The same as AudioContext under its first name; undefined in any other browser */
declare var webkitAudioContext: typeof AudioContext | undefined;

// ── The drawing of codes ─────────────────────────────────────────────────────

interface QrCodeSquares {
    /** Squares along one side */
    readonly size: number;
    /** Row by row, 1 for a dark one */
    readonly data: Uint8Array;
}
interface QrCodeLibrary {
    /** Throws when the text is longer than a code can hold. */
    create(text: string, options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }): { readonly modules: QrCodeSquares };
    /** Refused when the text is longer than a code can hold. */
    toCanvas(canvas: HTMLCanvasElement, text: string, options?: { width?: number; margin?: number }): Promise<unknown>;
}
/** Only where a page links it; pwa.js loads it when "Install as app" is opened. */
declare var QRCode: QrCodeLibrary | undefined;

/** Drawn on an object instead of a picture: the bars as text of 0 and 1. */
interface JsBarcodeBars {
    encodings?: { readonly data: string }[];
}
interface JsBarcodeOptions {
    format?: string;
    /** The text below the bars */
    displayValue?: boolean;
    width?: number;
    height?: number;
    margin?: number;
    marginLeft?: number;
    marginRight?: number;
}
/** Only on the page with the labels. Throws when a barcode cannot hold the text. */
declare function JsBarcode(target: Element | JsBarcodeBars, text: string, options?: JsBarcodeOptions): void;

// ── The reading of codes: barcode-scanner takes the browser's own reader first, then zbar ──

interface NativeCode {
    readonly rawValue: string;
    /** ean_13, code_128, qr_code ... */
    readonly format: string;
}
interface NativeCodeReader {
    detect(picture: ImageBitmapSource): Promise<NativeCode[]>;
}
/** Not every browser has it. */
declare var BarcodeDetector: {
    new (options?: { formats?: string[] }): NativeCodeReader;
    getSupportedFormats(): Promise<string[]>;
} | undefined;

interface ZbarCode {
    /** ZBAR_EAN13, ZBAR_CODE128 ... */
    readonly typeName: string;
    decode(): string;
}
/** Loaded when the browser has no reader of its own. */
declare var zbarWasm: { scanImageData(picture: ImageData): Promise<ZbarCode[]> } | undefined;
