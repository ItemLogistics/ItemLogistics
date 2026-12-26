/** The machines of a client in the client's window (#11). */
declare function clientMachines(box: HTMLElement, id: number, on: ClientMachinesOn): Promise<void>;

interface ClientMachinesOn {
    /** Whether the visitor may change and delete them */
    mayChange: boolean;
    /** A part or a lent machine was chosen. */
    open: OpenItem;
}
/** What a form about a machine sends, and what is said then. */
interface ClientMachineSend {
    url: string;
    done: string;
    /** null: not yet, something is missing */
    body(): object | null;
    /** Shows a message in the form; there once the form is */
    failed?(message: unknown): void;
}
