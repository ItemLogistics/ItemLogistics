// top level: goes when the script is TypeScript
/** The whole number in a field; null: it has none. */
declare function wholeNumber(id: string): number | null;
/** An id from a field, null for an empty one */
declare function idOrNull(value: string): number | null;
/** Opens the edit window of an item. */
declare function openEditModal(id: number): Promise<void>;
/** The pieces were changed in the window: own are the quantities that may stand there without having been typed. */
declare function editPiecesChanged(quantity: number, active: number, own: number[]): void;
/** Marks the location as required when the category says so. */
declare function updateLocationRequired(prefix: 'edit' | 'add'): void;
declare function showEditAlert(message: string, type: string): void;
declare let _editModal: BootstrapPart | null;
/** The item in the window */
declare let _editItemId: number | null;
