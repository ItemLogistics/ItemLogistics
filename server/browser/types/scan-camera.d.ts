/** What the camera reads for "Scan several"; described at the top of its script. */
declare var scanCamera: (messages: ScanMessages, list: ScanCameraList) => ScanCamera;

/** What "Scan several" does with a code of the camera. */
interface ScanCameraList {
    take: ScanSeveral['take'];
    /** Names it, with the sound. */
    problem(name: string | null | undefined, message: string, type: string): void;
    booked(): number;
    switches(): number;
}
interface ScanCamera {
    camera: ScanSeveral['camera'];
    /** The other label of its box: for a piece the count of the SKU label, for a SKU true when its piece was read, else null */
    sameBox(from: ScanFrom, found: FoundItem): Promise<ScanSeen | true | null | undefined>;
    /** Waits before it names a code that is not found. */
    hold(code: string, frame: string[], near: string[], format?: string): void;
    holding(): number;
    held(): Promise<unknown>;
}
