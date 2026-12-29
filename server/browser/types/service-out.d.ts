/** Fills the part of the window of an entry that says what is out under it (#461); described at the top of its script. */
declare function serviceOut(box: HTMLElement, entry: ServiceFull, on: ServiceOutHandlers): void;

interface ServiceOutHandlers {
    open(itemId: number): void;
    /** Left out for who may not. Ends once there is an answer */
    assign?(rows: Pick<ServiceOut, 'recordId' | 'kitCheckoutId'>[]): Promise<void>;
}
