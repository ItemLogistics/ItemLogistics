/** Hands out the item on the card. */
declare function doCheckout(): void;
/** check: they were in check; unitId: the piece that came back, when the checkout does not name it */
declare function doCheckin(recordId: number, check?: boolean, unitId?: number | null): Promise<unknown>;
declare function doMarkLost(recordId: number): void;
declare function doConsume(): void;
declare function doRestock(): void;
