// The labels of the Barcode Sheet (server/src/modules/labels/js/labels.ts). All sizes are in millimetres.

/** What is on a label */
interface LabelItem {
    name: string;
    /** '' without one; the labels of the locations have none */
    place: string;
    code: string;
    /** Of a seal (#460) only: the serial number of its piece. What stands at the place is a note then. */
    serial?: string | undefined;
}
/** The width of a text in em, as normal or bold */
type TextWidth = (text: string, weight: 400 | 700) => number;
/** How the texts of a seal label get into their room. Lengths in mm */
interface SealTexts {
    /** Of the serial number, the name and the note */
    font: number;
    /** The serial number and the name behind it */
    nameLines: number;
    noteLines: number;
    /** So much lower are the bars */
    saved: number;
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
