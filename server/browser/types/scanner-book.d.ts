/** Hands out the item on the card. */
declare function doCheckout(): void;
/** check: they were in check; unitId: the piece that came back, when the checkout does not name it */
declare function doCheckin(recordId: number, check?: boolean, unitId?: number | null): Promise<unknown>;
declare function doMarkLost(recordId: number): void;
declare function doConsume(): void;
declare function doRestock(): void;

// top level: goes when the script is TypeScript
/** Switches a button off while something is on its way. */
declare function setBtn(id: string, loading: boolean): void;
declare function doMarkFound(recordId: number): void;
/** The checkout without a number was this piece. */
declare function doLinkPiece(recordId: number, unitId: number): void;
