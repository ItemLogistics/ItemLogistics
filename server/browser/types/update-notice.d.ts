/** How an update ended, in words for sayUpdate; an UpdaterRun fits as well. version: the one that runs now */
declare function updateResult(last: UpdaterAnswer, version: string | undefined): UpdateSaid;
/** Writes it into a place, and only when it changed. */
declare function sayUpdate(place: HTMLElement, said: UpdateSaid): void;
