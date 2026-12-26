/** The machines of a client in the client's window (#11). */
declare function clientMachines(box: HTMLElement, id: number, on: { mayChange: boolean; open: OpenItem }): Promise<void>;
