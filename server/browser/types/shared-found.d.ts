// What a search or a scan leads to in the browser: the answers of findItems, findItemsByName and findLocation (site.js), and of
// partsInto.numbered (install.js). What it is, is seen by the mark it has: displayName is a client, contents a location, machine a
// machine of a client, length a list to choose from, unknown a number nobody has, else id an item. Each kind also names the marks
// of the others, as undefined, so that a script can ask for one before it knows the kind.

interface FoundMarks {
    id?: undefined;
    sku?: undefined;
    name?: undefined;
    displayName?: undefined;
    contents?: undefined;
    check?: undefined;
    machine?: undefined;
    length?: undefined;
    similar?: undefined;
    unknown?: undefined;
    unit?: undefined;
    serials?: undefined;
}
type FoundAs<Thing> = Thing & Omit<FoundMarks, keyof Thing>;

type FoundItem = FoundAs<ItemStatus>;
type FoundClient = FoundAs<{ id: number; displayName: string; number: string | null }>;
type FoundLocation = FoundAs<LocationFound>;
type FoundMachine = FoundAs<{ machine: ClientMachine }>;
/** The code is no item, and the number of no machine and no client. */
type FoundNothing = FoundAs<{ unknown: string }>;
/** One of several to choose from. */
type FoundChoice = FoundAs<ItemRow> | FoundItem | FoundClient | FoundLocation | FoundMachine;
/** first: how many there are when the server left some out. */
type FoundChoices = FoundAs<FoundChoice[]> & { first?: number };
type Found = FoundItem | FoundClient | FoundLocation | FoundMachine | FoundChoices;

/** A hit of the desk field: one of the four. */
interface DeskHit {
    /** Of a row of a list only the id is known */
    item?: ItemRow | { id: number; unit?: undefined };
    client?: ClientChosen & { phone?: string | null };
    location?: LocationFound;
    machine?: ClientMachine;
    /** Of a scanned client: how often the client kept was changed by hand before (keptClient.hand) */
    since?: number;
}

/** What opens an item: unit is the piece it is about. */
type OpenItem = (id: number, unit?: { id: number; serialNumber?: string }) => void;
