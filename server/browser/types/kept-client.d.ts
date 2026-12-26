// It also puts its own apiSend in the place of that of site.js, which is declared there.

/** The one client kept in this tab. */
declare var keptClient: KeptClient;

/** The form of an item or of a kit: the id of the field of its borrower, that field, and the hidden one of the client. */
interface KeptClientForm {
    name: string;
    by: HTMLInputElement;
    /** A field writes the number as text. */
    id: { value: string | number };
}
