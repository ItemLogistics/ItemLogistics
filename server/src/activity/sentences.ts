// The sentences the activity log stores (ActivityLogs.Details), by action: always in English, as bookings read some of them back
// (stock/reopen.ts, stock/unit-places.ts). text.ts reads the values out of a stored sentence and says it in the language of the page.
//
// Whoever writes a new sentence into the log adds it here; test/activity-text.test.ts compares this list with the source, the tails too.
// Their order says nothing. Sentences only the app with .NET wrote are not in it and stay English.
const N = (text: string): string => text;

/** What can stand behind a sentence. */
export const TAILS = {
    job: N(' (job {0})'),
    qty: N(', quantity is now {0}'),
    notOut: N(', which was not checked out'),
    gone: N(', the piece is gone'),
    without: N(', without S/N {0}'),
    until: N(', until then S/N {0}'),
    role: N(', role changed from {0} to {1}'),
} as const;
export type Tail = keyof typeof TAILS;

export interface Sentence {
    /** Its values stand in the order of their numbers */
    readonly text: string;
    /** In the order in which they can stand there */
    readonly tails: readonly Tail[];
}
const say = (text: string, ...tails: Tail[]): Sentence => ({ text, tails });

export const SENTENCES: Readonly<Record<string, readonly Sentence[]>> = {
    CheckOut: [say(N("'{0}' checked out {1}x '{2}'"), 'job')],
    CheckIn: [say(N("'{0}' checked in {1}x '{2}'"))],
    CheckInUndone: [say(N("{0}x '{1}' in check again at '{2}'"), 'without'), say(N("'{0}' has {1}x '{2}' again"), 'without')],
    CheckStart: [say(N("{0}x '{1}' put into check at '{2}'"))],
    CheckDone: [say(N("{0}x '{1}' checked and back in stock"))],
    Lost: [say(N("{0}x '{1}' marked as lost (checked out by '{2}')"))],
    Found: [say(N("{0}x '{1}' marked as found (was checked out by '{2}')"))],
    WriteOff: [
        say(N("{0}x '{1}' written off (lost by '{2}')"), 'qty'),
        say(N("{0}x '{1}' written off from check at '{2}'"), 'qty'),
        say(N("{0}x '{1}' written off from check"), 'qty'),
        say(N("{0}x '{1}' written off from the shelf"), 'qty'),
    ],
    PartIn: [say(N("{0}x '{1}' installed in '{2}'"), 'job')],
    PartOut: [say(N("{0}x '{1}' taken out of '{2}'"))],
    Consume: [say(N("Consumed {0}x '{1}' for '{2}'"), 'job'), say(N("Consumed {0}x '{1}'"), 'job')],
    Restock: [say(N("Restocked {0}x '{1}'"))],
    Created: [say(N("Created Consumable item '{0}'")), say(N("Created Reusable item '{0}'")), say(N("Created Kit item '{0}'")), say(N("User '{0}' created"))],
    Updated: [say(N("Updated item '{0}'")), say(N("User '{0}' updated"), 'role')],
    Deleted: [say(N("Deleted item '{0}'")), say(N("User '{0}' deleted"))],
    TypeConverted: [say(N("Converted '{0}' from Reusable to Consumable")), say(N("Converted '{0}' from Consumable to Reusable"))],
    LocationChanged: [
        say(N("'{0}' location changed from 'none' to '{1}'")),
        say(N("'{0}' location changed from '{1}' to 'none'")),
        say(N("'{0}' location changed from '{1}' to '{2}'")),
    ],
    CategoryChanged: [
        say(N("'{0}' category changed from 'none' to '{1}'")),
        say(N("'{0}' category changed from '{1}' to 'none'")),
        say(N("'{0}' category changed from '{1}' to '{2}'")),
    ],
    TagAdded: [say(N("'{0}' tag '{1}' added"))],
    TagRemoved: [say(N("'{0}' tag '{1}' removed"))],
    UnitAdded: [say(N("Added serial number '{0}' to '{1}'"), 'qty', 'notOut')],
    UnitRestored: [say(N("Added removed serial number '{0}' to '{1}' again"), 'qty', 'notOut')],
    UnitRenamed: [say(N("Changed serial number '{0}' of '{1}' to '{2}'"))],
    UnitRemoved: [say(N("Removed serial number '{0}' from '{1}'"), 'gone', 'qty')],
    UnitLinked: [say(N("'{0}' is the piece held by '{1}'"), 'until'), say(N("'{0}' is the piece lost by '{1}'"), 'until')],
    UnitMoved: [say(N("'{0}' moved from 'none' to '{1}'")), say(N("'{0}' moved from '{1}' to '{2}'"))],
    AssetNumberChanged: [
        say(N("Added additional number '{0}' to '{1}'")),
        say(N("Changed additional number '{0}' of '{1}' to '{2}'")),
        say(N("Removed additional number '{0}' from '{1}'")),
    ],
    ConditionChanged: [
        say(N("Added condition '{0}' to '{1}'")),
        say(N("Changed condition '{0}' of '{1}' to '{2}'")),
        say(N("Removed condition '{0}' from '{1}'")),
    ],
    SealPut: [say(N("'{0}' sealed with '{1}'"))],
    SealBroken: [say(N("Seal '{0}' of '{1}' is broken"))],
    SealOpened: [say(N("Seal '{0}' of '{1}' opened"))],
    SealIntactAgain: [say(N("Seal '{0}' of '{1}' is intact after all"))],
    SealWrongNumber: [say(N("Seal number '{0}' of '{1}' was wrong and is free again"))],
    SetAside: [say(N("{0}x '{1}' set aside in '{2}'"))],
    PutBack: [say(N("{0}x '{1}' put back from '{2}'"))],
    HandedOver: [say(N("{0}x '{1}' handed over from '{2}'"))],
    OrderCreated: [say(N("'{0}' created"))],
    OrderChanged: [say(N("'{0}' changed"))],
    OrderReady: [say(N("'{0}' is ready to hand over")), say(N("'{0}' is in preparation again"))],
    OrderEnded: [say(N("'{0}' handed over")), say(N("'{0}' cancelled")), say(N("'{0}' finished"))],
    LocationCreated: [say(N("Location '{0}' created"))],
    LocationRenamed: [say(N("Location '{0}' renamed to '{1}'"))],
    LocationMerged: [say(N("Location '{0}' merged into '{1}'"))],
    LocationDeleted: [say(N("Location '{0}' deleted"))],
    LocationMoved: [
        say(N("Location '{0}' with {1} items moved from 'none' to '{2}'")),
        say(N("Location '{0}' with {1} items moved from '{2}' to 'none'")),
        say(N("Location '{0}' with {1} items moved from '{2}' to '{3}'")),
        say(N("Location '{0}' with 1 item moved from 'none' to '{1}'")),
        say(N("Location '{0}' with 1 item moved from '{1}' to 'none'")),
        say(N("Location '{0}' with 1 item moved from '{1}' to '{2}'")),
        say(N("Location '{0}' moved from 'none' to '{1}'")),
        say(N("Location '{0}' moved from '{1}' to 'none'")),
        say(N("Location '{0}' moved from '{1}' to '{2}'")),
    ],
    CheckPlaceOn: [say(N("Location '{0}' is now a check place"))],
    CheckPlaceOff: [say(N("Location '{0}' is no longer a check place"))],
    MachineAdded: [say(N("Added machine '{0}' of '{1}'"))],
    MachineChanged: [say(N("Changed machine '{0}' of 'none' to '{1}' of '{2}'")), say(N("Changed machine '{0}' of '{1}' to '{2}' of '{3}'"))],
    MachineDeleted: [say(N("Deleted machine '{0}' of 'none'")), say(N("Deleted machine '{0}' of '{1}'"))],
    KitComponentLinked: [say(N("Linked {0}x '{1}' to kit '{2}'"))],
    KitComponentUnlinked: [say(N("Removed '{0}' from kit '{1}'"))],
    KitComponentQuantity: [say(N("Set '{0}' to {1} per kit in '{2}'"))],
    KitCheckOut: [say(N("'{0}' checked out {1}x kit '{2}'"), 'job')],
    KitCheckIn: [say(N("'{0}' checked in kit '{1}'"))],
    KitLost: [say(N("Kit '{0}' (checked out by '{1}') marked as lost"))],
    KitReconcile: [say(N("Reconciled consumables for kit '{0}' (checked out by '{1}')"))],
    MaintenanceSchedule: [say(N("Updated maintenance schedule for '{0}'"))],
    MaintenanceOut: [say(N("Sent {0}x '{1}' out for maintenance to '{2}'")), say(N("Sent {0}x '{1}' out for maintenance"))],
    MaintenanceReturn: [say(N("Returned {0}x '{1}' from maintenance"))],
    Suspended: [say(N("User '{0}' suspended"))],
    Unsuspended: [say(N("User '{0}' reactivated"))],
    PasswordReset: [say(N("Password reset for user '{0}'")), say(N('Admin password reset on the server'))],
    PasswordResetRequested: [say(N('Password reset link emailed'))],
    PasswordResetCompleted: [say(N('Password reset via emailed link'))],
    Login: [say(N('User logged in'))],
    System: [say(N('Initial admin account created'))],
};
