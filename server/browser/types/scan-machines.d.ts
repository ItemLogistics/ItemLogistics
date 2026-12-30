/** Machines in "Scan several" (#11). */
declare var scanMachines: {
    /** The same text for the same machine */
    key(machine: { unitId?: number; clientMachineId?: number }): string;
    /** In "Where to": the machine and who has it */
    title(machine: ScanMachine): string;
    /** Why the machine of a client is no row. */
    noRow(machine: ClientMachine): string;
    /** place: where it belongs from then on */
    outOf(record: ScanGroup | CheckoutRecord, place?: string | null): string;
    /** Whom or what the pieces come from */
    holder(record: ScanGroup | CheckoutRecord): string;
    /** view: in Parts (#462), where the machine can be scanned after its parts */
    meaning(row: ScanRow, machine: ScanMachine | null, view?: ScanView | null): ScanMeaning;
    /** How many without a number are in machines the row does not mean; in Parts also in check */
    apart(row: ScanRow, machine: ScanMachine | null | undefined, view?: ScanView | null): number;
    buttonText(n: number, machine: ScanMachine): string;
    doneText(n: number, machine: ScanMachine): string;
    /** What the request says about the machine */
    into(machine: ScanMachine): Pick<ScanRequest, 'intoUnitId' | 'intoClientMachineId' | 'comesBack'>;
};
