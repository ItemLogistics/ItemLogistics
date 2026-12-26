/** Opens the window that counts what came back of a kit. */
declare function openReconcile(kitCheckoutId: number): Promise<void>;
/** One more or one less of a consumable, by the button beside its number */
declare function recStep(button: HTMLElement, by: number): void;
/** Books the count of the window. */
declare function submitReconcile(): Promise<void>;

/** The kit the window is open for */
interface KitToCount {
    id: number;
    /** What has to be counted; null until the server has said so */
    lines: KitCountLine[] | null;
}
