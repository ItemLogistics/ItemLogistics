/** Opens the window of a client. */
declare function openClientView(id: number): void;
/** Opens the window to change a client; null: to add one. */
declare function openClientEdit(id: number | null): void;
declare function saveClient(): void;
/** Asks before a client is deleted. */
declare function confirmDeleteClient(id: number, name: string): void;
/** Deletes the one that was asked about. */
declare function deleteClient(): void;

/** What the page writes for the script (described at its top). */
interface ClientsPage {
    mapLinks: boolean;
    open: number | null;
    /** Only while there are prepared orders to show */
    orders?: true;
}
