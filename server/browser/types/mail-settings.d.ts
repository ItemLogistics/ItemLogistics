/** A sheet of the mail settings. */
interface MailSheet extends HTMLElement {
    /** What stands below its name */
    body: HTMLElement;
}
/** What a POST of the mail settings is answered: saved, the result of the test mail, or why not. */
interface MailSettingsAnswer extends Partial<MailTested> {
    error?: string;
}
