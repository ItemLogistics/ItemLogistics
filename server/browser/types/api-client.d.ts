// What the server says about clients and their machines (server/src/modules/clients, server/src/modules/machines).

/** GET /api/clients/search */
interface ClientRow {
    id: number;
    displayName: string;
    firstName: string;
    lastName: string | null;
    phone: string | null;
    /** The customer number */
    number: string | null;
}

/** GET /api/clients/{id} */
interface ClientDetails extends ClientRow {
    email: string | null;
    dateOfBirth: string | null;
    address: string | null;
    notes: string | null;
    createdAt: string;
    updatedAt: string;
}

/** How a checkout of a client stands, in English. What is in check or in a machine is nobody's. */
type ClientStanding = 'Checked out' | 'Returned' | 'Lost' | 'Written off' | 'Used';

/** A checkout in the window of a client, also one that ended. */
interface ClientCheckout {
    id: number;
    inventoryItemId: number;
    itemName: string;
    itemLocation: string | null;
    sku: string | null;
    kitName: string | null;
    checkedOutBy: string;
    clientId: number | null;
    clientName: string | null;
    quantity: number;
    checkedOutAt: string;
    checkedInAt: string | null;
    writtenOffAt: string | null;
    writtenOffBy: string | null;
    jobNumber: string | null;
    notes: string | null;
    standing: ClientStanding;
    daysOut: number;
    endedAt: string | null;
    isOverdue: boolean;
    serialNumber?: string;
    service?: ServiceNamed;
}

/** A machine that belongs to a client. */
interface ClientMachine {
    id: number;
    name: string;
    number: string;
    client: { id: number; name: string } | null;
    /** What goes into it is asked whether it comes back. */
    asks?: true;
    /** How many parts are in it: in what a scan finds */
    parts?: number;
    /** What is in it: in the window of the client, and on the card of the machine */
    inside?: MachinePart[];
}

/** GET /api/clients/{id}/machines */
interface ClientMachines {
    client: ClientMachine[];
    /** The own machines the client has now */
    lent: { unitId: number; itemId: number; name: string; serialNumber: string; inside: MachinePart[] }[];
}
