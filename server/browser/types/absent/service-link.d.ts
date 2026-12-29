declare var serviceLink: {
    button(out: CheckoutRecord | KitCheckout, kind: 'record' | 'kit'): string;
    ask(button: HTMLElement, kind: 'record' | 'kit', id: number): Promise<void> | void;
} | undefined;
