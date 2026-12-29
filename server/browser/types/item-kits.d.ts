/** Hands out the kit that is shown. */
declare function handleKitCheckout(): Promise<void> | void;
declare function handleKitLost(kitCheckoutId: number): Promise<void> | void;
/** One more or one less in the count of a kit that comes back */
declare function kitReconStep(button: HTMLElement, by: number): void;
/** Looks for the items that can be put into the kit. */
declare function onKitSearchInput(): void;
declare function addKitMember(componentItemId: number): Promise<void>;
declare function removeKitMember(componentItemId: number): Promise<void>;
declare function changeKitMemberQty(componentItemId: number, value: string): Promise<void>;

/** What the form of a kit sends to hand it out. */
interface KitOut {
    quantity: number;
    checkedOutBy: string;
    clientId: number | null;
    jobNumber: string;
    serviceId?: number;
    /** It may go out with what is there. */
    allowPartialFallback?: true;
}
