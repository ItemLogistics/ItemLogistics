// Values the database keeps in English and a page translates where it shows them: t(entry.action), t(row.action), t(name).
// No call names them, so they are listed here; test/texts-used.test.ts asks for a translation of each. Whoever stores a new
// one adds it.
const N = (text: string): string => text;

export const STORED_TEXTS: readonly string[] = [
    // Item types, roles, units of a maintenance interval, state of a checkout
    N('Consumable'), N('Reusable'), N('Kit'), N('Admin'), N('Manager'), N('Viewer'), N('Staff'), N('Days'), N('Months'), N('Years'),
    N('Lost'), N('Written off'), N('Returned'), N('Checked out'), N('Installed'),
    // Actions of the activity log
    N('CategoryChanged'), N('CheckIn'), N('CheckInUndone'), N('CheckOut'), N('Consume'), N('Created'), N('Deleted'), N('Found'), N('LocationChanged'),
    N('LocationCleared'), N('LocationCreated'), N('LocationDeleted'), N('LocationMerged'), N('LocationMoved'), N('LocationRenamed'), N('Login'),
    N('PasswordReset'), N('PasswordResetCompleted'), N('PasswordResetRequested'), N('Restock'), N('System'), N('TypeConverted'), N('Updated'), N('KitCheckIn'),
    N('KitCheckOut'), N('KitComponentLinked'), N('KitComponentQuantity'), N('KitComponentUnlinked'), N('KitLost'), N('KitReconcile'),
    N('MaintenanceOut'), N('MaintenanceReturn'), N('MaintenanceSchedule'), N('TagAdded'), N('TagRemoved'), N('Suspended'), N('Unsuspended'),
    N('WriteOff'), N('SealPut'), N('SealBroken'), N('SealOpened'), N('SealIntactAgain'), N('SealWrongNumber'),
    // Events of the audit history (audit/events.ts), and what a failed sign-in is about (signin/failures.ts)
    N('SignedOut'), N('SignInFailed'), N('Exported'), N('BackupDownloaded'), N('BackupRestored'), N('ItemsImported'), N('ClientsImported'),
    N('CertificateChanged'), N('TestSent'), N('RestartRequested'), N('LookupCacheCleared'), N('LicenceKeyShown'), N('NotificationsPaused'), N('NotificationsResumed'),
    N('ServerUpdated'), N('ValuesErased'), N('HistoryStarted'), N('unknown name'), N('{0} more failed sign-ins'),
    // Notes of its entry of a restore (audit/carry.ts); the first one also says where such an entry comes from
    N('Taken over from the data before the restore'), N('The history since the backup could not be taken over.'),
    // Its entries about itself, and what the first one says (audit/head-note.ts); the check by hand (modules/audit/check-now.ts)
    N('HistoryChecked'), N('HistoryGap'), N('HistoryUnprotected'), N('HistoryShortened'), N('Entries up to {0} were expected, the last one here is {1}.'),
    // Actions of the jobs of an item
    N('Used'), N('Returned unused'),
    // Signal words and pictogram names of safety data
    N('Danger'), N('Warning'), N('Explosive'), N('Flammable'), N('Oxidizer'), N('Compressed Gas'), N('Corrosive'), N('Acute Toxic'), N('Irritant'),
    N('Health Hazard'), N('Environmental Hazard'),
];
