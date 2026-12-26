/** Which locations were scanned one directly after the other (#23). */
declare function placeTrail(): BoxTrail;
/** The offer to put the location scanned before into this one; null: there is none. second: another offer stands above it. */
declare function boxOffer(location: LocationFound, look: BoxLook, on: BoxHandlers, second: boolean): HTMLElement | null;
/** The boxes in a location; null: it has none. */
declare function boxList(location: LocationFound, look: BoxLook, on: BoxHandlers): HTMLElement | null;

interface BoxTrail {
    /** The label of a location was scanned; find: what it leads to. */
    scanned(code: string, find: Promise<Found | null>): void;
    /** Something else was scanned or searched. */
    end(): void;
    /** The offer for this location is being booked. */
    used(location: LocationFound): void;
    /** What is where was changed by the page. */
    changed(): void;
    /** Calls draw with the location scanned directly before, or null, once that is known. */
    show(location: LocationFound, draw: (before: LocationFound | null) => void): void;
}
/** A label that was scanned */
interface BoxTrailStep {
    /** Its code without what can be written in more than one way */
    key: string;
    /** What it stands for; null: no location */
    place: Promise<LocationFound | null>;
}
interface BoxLook {
    /** The classes of the button for the only offer, for one below another, and for a row */
    move: string;
    second: string;
    row: string;
}
interface BoxHandlers {
    /** The location scanned directly before */
    box?: LocationFound | null;
    openBox(box: LocationBox): void;
    sending(): void;
    boxMoved(message: string): void;
    failed(message?: string): void;
}
