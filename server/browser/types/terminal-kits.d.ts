/** The element with this id */
declare function $id(id: string): HTMLElement | null;
/** Hands out the kit on the card. */
declare function termKitCheckout(): void;
/** Checks in a kit; asks first what was used when that is counted. */
declare function termKitCheckin(kitCheckoutId: number): void;
/** One more or one less in that count */
declare function termReconStep(button: HTMLElement, by: number): void;

// top level: goes when the script is TypeScript
/** Whether the module is on. */
declare function kitsOn(): boolean;
declare function renderKitTerminal(item: ItemStatus): void;
