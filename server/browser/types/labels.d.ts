// The labels of the Barcode Sheet (server/src/modules/labels/js/labels.ts). All sizes are in millimetres.

/** What is on a label */
interface LabelItem {
    name: string;
    /** '' without one; the labels of the locations have none */
    place: string;
    code: string;
}
interface LabelSize {
    width: number;
    height: number;
}
type LabelCode = 'barcode' | 'qr';
/** The resolution of a label printer */
type LabelDpi = 203 | 300;

/** What is written beside the code */
interface LabelTexts {
    letters: boolean;
    name: boolean;
    place: boolean;
}
/** Where everything goes on a label */
interface LabelLayout extends LabelTexts {
    /** The empty border */
    pad: number;
    font: number;
    /** The texts stand beside the code, not above and below it */
    beside: boolean;
    /** The width of a bar or square; 0: the code does not fit, only the texts are printed */
    module: number;
    nameLines: number;
    /** Of a QR code; null when it cannot hold the text */
    squares?: QrCodeSquares | null;
    /** Of a barcode, a row of 0 and 1; null when it cannot hold the text */
    bars?: string | null;
    barHeight?: number;
}

/** What the browser keeps of the choices, as this or an older version wrote it */
interface LabelChoices {
    paper?: string;
    code?: string;
    dpi?: string;
    format?: string;
    width?: number;
    height?: number;
}
/** How many labels have a shared size */
interface LabelGroup {
    name: string;
    count: number;
}
