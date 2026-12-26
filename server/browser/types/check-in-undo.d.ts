/** What can be taken back of a return, null if it cannot be. typed: the note sent with it; before: the note the page showed until then */
declare function undoOffer(answer: CheckedInRecord | null | undefined, how: { name: string; check: boolean; typed?: string | null; before?: string | null }): UndoOffer | null;
/** Offers it for a piece with a serial number. isLinked: the return said that it was this piece. */
declare function offerPieceUndo(record: CheckedInRecord, name: string, check: boolean, isLinked?: boolean): void;
/** Shows the message with "Undo". isSaid: the page has said it already; stays: ms */
declare function offerUndo(offer: UndoOffer, isSaid?: boolean, stays?: number): void;
/** Takes the return back; refused with a sentence. */
declare function undoCheckIn(offer: UndoOffer): Promise<void>;

interface UndoOffer {
    recordId: number;
    itemId: number;
    checkedInAt: string;
    /** The note from before the return */
    notes: string | null;
    name: string;
    /** They were in check. */
    check: boolean;
    unlink?: true;
}
