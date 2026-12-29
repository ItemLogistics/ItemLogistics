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
    /** null: 30 */
    readonly remindDays: number | null;
    readonly checkEvery: number | null;
    /** 0 days, 1 months, 2 years */
    readonly checkUnit: number | null;
    readonly nextCheckOn: string | null;
    readonly checkedOn: string | null;
    readonly checkedBy: string | null;
    readonly updatedAt: string;
    /** These two only for Admin and Manager */
    readonly notes?: string | null;
    readonly hasKey?: boolean;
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
