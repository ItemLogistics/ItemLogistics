/** Reads codes with the camera or from a picture; described at the top of its script. */
declare var BarcodeScanner: {
    scanFromVideo(video: HTMLVideoElement, options: BarcodeVideoOptions): BarcodeReading;
    /** Refused when there is no code in the picture. */
    scanFromImageFile(file: Blob): Promise<string>;
    /** Counts each code once while it stays in the picture. */
    sightings(): BarcodeSightings;
    /** The name of the browser's own reader for a format of zbar. */
    zbarFormat(type: string): string;
};

interface BarcodeVideoOptions {
    /** A code was read. The other four only while the camera stays on: the codes of its picture, those of the last moment, its format, and which of the picture have counted. */
    onResult(text: string, picture?: string[], near?: string[], format?: string, counted?: string[]): void;
    /** The camera could not be started. */
    onError(error: unknown): void;
    /** The camera stays on after a code. */
    continuous?: boolean | (() => boolean);
    /** A code in front of the camera that was read already */
    ignore?: string;
}
interface BarcodeReading {
    stop(): void;
}
interface BarcodeSightings {
    /** The codes of a picture that count now */
    seen(texts: string[], now: number): string[];
    near(): string[];
    beside(text: string): string[];
    counted(texts: string[]): string[];
}
