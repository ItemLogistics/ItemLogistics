declare var servicePick: {
    add(select: HTMLSelectElement, clientOf: () => number | null, on?: ServicePickHandlers): void;
    check(client?: ClientChosen | null): void;
    value(select: HTMLElement | null | undefined): number | null;
    hold(select: HTMLSelectElement): void;
    set(select: HTMLElement, id: number | null): void;
    keeps(get: () => ClientChosen | null, key?: string | null): void;
    html(id: string, look: ServicePickLook): string;
} | undefined;
