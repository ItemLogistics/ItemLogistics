// What is agreed with a client (#461), for the scripts of several pages. days are yyyy-MM-dd, endsOn null: until further notice.

type ServiceState = 'planned' | 'active' | 'soon' | 'ended';
/** GET /api/clients/{id}/services */
interface ServiceBrief {
    readonly id: number;
    readonly name: string;
    readonly number: string | null;
    readonly startsOn: string | null;
    readonly endsOn: string | null;
    readonly state: ServiceState;
}
/** The entry of a checkout; without one the answer does not have it. */
interface ServiceNamed {
    readonly id: number;
    readonly name: string;
}

interface ServicePickHandlers {
    /** Somebody chose. */
    changed?(): void;
    /** Where the cursor goes after a choice with the mouse */
    field?: HTMLInputElement;
    /** A scanner typed this code into the select. */
    scan?(code: string): void;
}
/** The classes of the select and what is around it. */
interface ServicePickLook {
    box: string;
    label: string;
    select: string;
}
