/** How an update ended, in words for sayUpdate; an UpdaterRun fits as well. version: the one that runs now */
declare function updateResult(last: UpdaterAnswer, version: string | undefined): UpdateSaid;
/** Writes it into a place, and only when it changed. */
declare function sayUpdate(place: HTMLElement, said: UpdateSaid): void;

// top level: goes when the script is TypeScript
/** The command that says how the last update ended */
declare const UPDATE_STATUS: string;
/** The reason for the code of an answer; null: the result says it all. status: the command that says more */
declare function updateReason(last: UpdaterAnswer, status?: string): UpdatePart[] | null;
