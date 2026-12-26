/** Asks GET /api/updates/status once. */
declare function askUpdates(): Promise<UpdateAnswer>;
/** The time between two questions */
declare function pauseUpdates(): Promise<void>;
/** How long ago the last request was begun, in ms */
declare function updateAge(last: UpdaterAnswer | null | undefined, now: number): number;
/** Whether the updater works at a request of this kind. */
declare function updateRuns(kind: 'update' | 'cert', status: UpdaterStatus, now: number): boolean;
/** Asks until it is over. */
declare function waitForUpdates(waiting: UpdateWaiting): Promise<void>;
/** Sends a request; status 0: there was no answer. */
declare function postUpdates(address: string, body?: BodyInit | null, type?: string): Promise<{ status: number; text: string }>;
/** The sentence of an answer that is an error; null: it is none of ours. */
declare function errorOfUpdates(status: number, text: string): string | null;
/** Says that the sign-in has ended, with the link to a new one. */
declare function sayUpdateSignIn(place: HTMLElement, text: string): void;

// top level: goes when the script is TypeScript
/** The command that lets the updater begin */
declare const UPDATE_START: string;
