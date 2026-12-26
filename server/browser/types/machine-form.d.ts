/** The form for a machine that has no entry yet (#11). */
declare var machineForm: MachineForm;

/** What the form for the machine of a client is told. */
interface MachineFormSet {
    look: MachineLook;
    /** What is filled in */
    number?: string;
    /** A line above it */
    note?: string;
    client: { id: number; name?: string } | null;
    /** That client and no other */
    isFixed?: boolean;
    saved(machine: ClientMachine): void;
    /** Left without saving */
    left(): void;
    /** Another place was scanned while it was sent: a refusal is said in the corner. */
    isGone?(): boolean;
    /** The client was changed by hand. */
    byHand?(): void;
}
/** That form */
interface MachineFormOpen {
    el: HTMLElement;
    focus(): void;
    /** The id of the client the machine is being saved for */
    sendsFor(): number | null;
    setClient(client: { id: number; name?: string }): void;
}
