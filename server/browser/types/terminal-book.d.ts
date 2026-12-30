/** Hands out the item on the card. */
declare function termCheckout(): void;
/** check: they were in check; unitId: the piece that came back, when the checkout does not name it */
declare function termCheckin(recordId: number, check?: boolean, unitId?: number | null, at?: Element): Promise<unknown> | void;
declare function termConsume(): void;
declare function termRestock(): void;
