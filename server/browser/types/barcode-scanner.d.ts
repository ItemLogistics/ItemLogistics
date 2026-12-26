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

/** A code in a picture; format: as the browser's own reader names it. */
interface BarcodeFound {
    text: string;
    format: string;
}
/** Reads every code of a picture; longestEdge: how many pixels its longer side has at most, for a reader that needs it smaller. */
type BarcodeReader = (picture: HTMLVideoElement | HTMLImageElement, longestEdge: number) => Promise<BarcodeFound[]>;
/** What is known of a code while it is in front of the camera */
interface BarcodeSeen {
    reads: number;
    counted: boolean;
    last: number;
    /** The numbers of the last two pictures with it */
    picture: number;
    before: number;
}
