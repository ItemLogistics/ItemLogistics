/** Hands out the item on the card. */
declare function doCheckout(): void;
/** check: they were in check; unitId: the piece that came back, when the checkout does not name it */
declare function doCheckin(recordId: number, check?: boolean, unitId?: number | null, at?: Element): Promise<unknown>;
/** at, here and above: the buttons it was pressed with, where a seal is asked about (#460); without it those of the list */
declare function doMarkLost(recordId: number, at?: Element): void;
declare function doConsume(): void;
declare function doRestock(): void;
