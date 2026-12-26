/** The form of Settings > Database that sends a backup */
interface DatabaseBackupForm extends HTMLFormElement {
    readonly elements: HTMLFormControlsCollection & {
        readonly backupFile: HTMLInputElement;
        readonly __RequestVerificationToken: HTMLInputElement;
    };
}
