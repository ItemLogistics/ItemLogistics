// An entry of the software and licences on devices (#459), for the scripts of its page. days are yyyy-MM-dd.

type SoftwareKind = 'software' | 'licence';
type SoftwareState = 'current' | 'soon' | 'expired';
/** GET /api/software/{id} */
interface SoftwareFull {
    readonly id: number;
    readonly kind: SoftwareKind;
    readonly name: string;
    readonly version: string | null;
    /** Its name and version, with what tells it from another entry of that name */
    readonly title: string;
    /** null: software, which has none */
    readonly seats: number | null;
    /** On so many devices */
    readonly used: number;
    readonly endsOn: string | null;
    readonly state: SoftwareState;
    /** No reminder for this end */
    readonly isQuiet: boolean;
    /** null: 30 */
    readonly remindDays: number | null;
    readonly checkEvery: number | null;
    /** 0 days, 1 months, 2 years */
    readonly checkUnit: number | null;
    readonly nextCheckOn: string | null;
    readonly checkedOn: string | null;
    readonly checkedBy: string | null;
    readonly updatedAt: string;
    /** Those it is on */
    readonly devices: readonly SoftwareDevice[];
    /** These two only for Admin and Manager */
    readonly notes?: string | null;
    readonly hasKey?: boolean;
}

/** A device an entry is on, or one that can get it. */
interface SoftwareDevice {
    readonly unitId: number;
    readonly itemId: number;
    readonly item: string;
    readonly serialNumber: string;
    readonly place: string | null;
    /** Who or what has it now */
    readonly holder: string | null;
}
/** POST /api/software/find */
interface SoftwareFound {
    readonly devices: readonly SoftwareDevice[];
    /** So many more there are, which are not named */
    readonly more: number;
    readonly isSimilar: boolean;
    /** The one device it stands for */
    readonly isExact: boolean;
    /** Why no device is named */
    readonly why: string | null;
}
/** GET /api/software/choices */
interface SoftwareChoices {
    readonly software: readonly { readonly name: string; readonly version: string | null }[];
    readonly licences: readonly { readonly id: number; readonly label: string; readonly free: number; readonly seats: number }[];
}
/** POST /api/software/version */
interface SoftwareMoved {
    /** The entry the devices have now */
    readonly id: number;
    /** It took over the repeated check of the one before. */
    readonly tookCheck: boolean;
}

/** The devices in the window of an entry (software-devices.js) */
interface SoftwareDevices {
    /** Draws them; null: none, while an entry is being read. */
    show(entry: SoftwareFull | null): void;
    /** A scan that was meant for a device; false: none is taken now. */
    scan(code: string): boolean;
    /** Everything that was scanned is booked or refused. */
    settled(): Promise<void>;
}

/** What is done about the end and the check of an entry (software-due.js) */
interface SoftwareDueParts {
    /** Shows what can be done with it; null: nothing, while an entry is being read. */
    show(entry: SoftwareFull | null): void;
    /** What was sent has its answer. */
    settled(): Promise<void>;
    /** Whether this is the one field that takes a scan */
    takes(place: EventTarget | null): boolean;
    /** Says in the window for a new end that a scan was not taken. */
    refuse(): void;
}

/** What a piece has (unit-software.js) */
interface UnitSoftwareParts {
    /** For its card; null: it has none, and none can be added here. on: only for those who may change it */
    card(unit: ItemUnit, on?: UnitSoftwareHandlers | null): HTMLElement | null;
    /** Folded, below each row of a list of pieces ([data-piece]) */
    rows(list: HTMLElement, pieces: UnitRow[], on: UnitSoftwareHandlers | null): void;
}
interface UnitSoftwareHandlers {
    /** Runs a change, shows what it says or why it was refused, and reads the piece again. what: its name, the same for the same change */
    run(what: string, send: () => Promise<string>): void;
    /** A scanner typed into a field, which has again what it had. */
    scan(code: string): void;
    /** A field that something was typed into is gone. */
    left?(): void;
}

/** A form at a piece, and the field that gets the cursor */
interface UnitSoftwareForm {
    readonly el: HTMLElement;
    readonly first: HTMLInputElement;
}

/** The form of an entry (software-form.js) */
interface SoftwareForm {
    /** entry null: the form for a new one */
    open(entry: SoftwareFull | null, kind: SoftwareKind): void;
    /** Whether this is the one field that takes a scan */
    takes(place: EventTarget | null): boolean;
    /** Says that a scan was not taken. */
    refuse(): void;
}
