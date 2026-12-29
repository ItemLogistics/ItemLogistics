/** The choice of what is agreed with a client at a checkout (#461); described at the top of its script. */
declare var servicePick: {
    add(select: HTMLSelectElement, clientOf: () => number | null, on?: ServicePickHandlers): void;
    check(client?: ClientChosen | null): void;
    value(select: HTMLElement | null | undefined): number | null;
    names(entries: readonly ServiceBrief[]): ServiceNamed[];
    hold(select: HTMLSelectElement, on?: ServicePickHandlers): void;
    set(select: HTMLElement, id: number | null): void;
    keeps(get: () => ClientChosen | null, key?: string | null): void;
    html(id: string, look: ServicePickLook): string;
};

/** What was read of a client. at: when (Date.now()) */
interface ServiceList {
    entries: ServiceBrief[] | null;
    at: number;
    isLoading: boolean;
    isFailed: boolean;
}
/** The choice for the client that is kept, by its Id. */
interface ServiceKept {
    readonly client: number;
    readonly id: number;
    readonly name: string;
}
/** A select with the client its list is for. own: what was chosen for this form alone, undefined: nothing was, so what was chosen for the client kept counts; isSet: by set() */
interface ServicePicked {
    readonly select: HTMLSelectElement;
    readonly clientOf: () => number | null;
    readonly on: ServicePickHandlers;
    client: number | null;
    own: number | null | undefined;
    isSet: boolean;
    isShown: boolean;
    look: string;
}
