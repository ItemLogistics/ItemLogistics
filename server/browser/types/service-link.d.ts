/** "Assign entry" at what is out (#461); described at the top of its script. */
declare var serviceLink: {
    /** The button for the row of it, '' where there is nothing to assign */
    button(out: CheckoutRecord | KitCheckout, kind: 'record' | 'kit'): string;
    /** The question below its row, or away with it */
    ask(button: HTMLElement, kind: 'record' | 'kit', id: number): Promise<void> | void;
};
