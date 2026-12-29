/** What an entry is on, below its facts; for who may, it is put on devices there and taken off. */
declare var softwareDevices: SoftwareDevices;

/** Of several devices the one that is meant, or a request to send again. */
interface SoftwareAsked {
    readonly text: string;
    /** take: null when it is done, else why not */
    readonly choices: readonly { readonly text: string; readonly more?: string; readonly take: () => Promise<string | null> }[];
    /** How many more there are */
    readonly rest?: number;
}
/** A question about a code of the camera, and the devices it names */
interface SoftwareSeen {
    readonly line: HTMLElement;
    readonly units: readonly number[];
}
/** What is sent to give devices another version. */
interface SoftwareMove {
    readonly requestId: string;
    readonly softwareId: number;
    readonly from: string;
    readonly version: string;
    readonly units: readonly { readonly unitId: number }[];
}
