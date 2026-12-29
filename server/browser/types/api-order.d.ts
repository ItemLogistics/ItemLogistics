// What the server says about a prepared order (server/src/modules/orders).

/** How every booking names a line of an order: one piece with a serial number, or all pieces of an item without one. */
interface OrderLineName {
    itemId: number;
    unitId: number | null;
    quantity: number;
}
/** condition, installed and expiry only while it is set aside; at only of a reusable piece that was handed over */
interface OrderLine extends OrderLineName {
    name: string;
    sku: string | null;
    consumable: boolean;
    serialNumber: string | null;
    condition?: PieceCondition;
    /** How many parts are installed in it */
    installed?: number;
    /** yyyy-MM-dd */
    expiry?: string;
    at?: string;
}

/** GET /api/orders: one that waits, or with ?show=ended one that has ended */
interface OrderBrief extends Pick<OrderFull, 'id' | 'forName' | 'jobNumber' | 'reviewOn' | 'isOverdue' | 'isDueToday' | 'locationIn' | 'state' | 'endedAt'> {
    location: string | null;
    pieces: number;
}

/** GET /api/orders/{id} */
interface OrderFull {
    id: number;
    forName: string;
    /** null: only a name, or a client who was deleted */
    client: { id: number; name: string } | null;
    wanted: string | null;
    jobNumber: string | null;
    location: { id: number; name: string } | null;
    /** The places it is in, the nearest first; only when there are some */
    locationIn?: string[];
    /** yyyy-MM-dd */
    reviewOn: string;
    isOverdue: boolean;
    /** It is overdue since today; only then */
    isDueToday?: true;
    state: 'preparation' | 'ready' | 'handedOver' | 'cancelled';
    readyAt: string | null;
    readyBy: string | null;
    createdAt: string;
    createdBy: string;
    /** When something of it was first handed over */
    handedOverAt: string | null;
    endedAt: string | null;
    endedBy: string | null;
    /** What is set aside now; empty once it has ended */
    lines: OrderLine[];
    handedOver: OrderLine[];
    /** Empty while it is open */
    wentBack: OrderLine[];
}

/** POST /api/orders/{id}/add: the line with all that is set aside of it now */
interface OrderAdded {
    id: number;
    line: OrderLine;
    /** The check place the piece was at */
    wasInCheckAt: string | null;
}
