/** The pieces with a serial number in the view of an item (#10). */
declare var itemUnits: {
    /** Chooses the piece the item was scanned as. */
    scanned(item: ItemDetails): void;
    /** The piece with this id (of the piece, not of the item) was handed out: that it is out then is no news to say. */
    booked(unitId: number): void;
};
