/** Shows the vendors with the text of the search. */
declare function filterVendorRows(): void;
/** Opens the window to change a vendor; null: to add one. */
declare function openVendorEdit(id: number | null): void;
declare function saveVendor(): void;
/** Asks before a vendor is deleted. */
declare function confirmDeleteVendor(id: number, name: string): void;
/** Deletes the one that was asked about. */
declare function deleteVendor(): void;
