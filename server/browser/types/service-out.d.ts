/** Fills the part of the window of an entry that says what is out under it (#461); described at the top of its script. */
declare function serviceOut(box: HTMLElement, entry: ServiceFull, on: ServiceOutHandlers): void;

interface ServiceOutHandlers {
    open(itemId: number): void;
    /** Whoever sees it may open the reports, and they are on */
    readonly canReport: boolean;
    /** Left out for who may not. Ends once there is an answer */
    assign?(rows: Pick<ServiceOut, 'recordId' | 'kitCheckoutId'>[]): Promise<void>;
}
