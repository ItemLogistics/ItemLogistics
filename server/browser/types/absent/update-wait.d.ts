declare var askUpdates: (() => Promise<UpdateAnswer>) | undefined;
declare var pauseUpdates: (() => Promise<void>) | undefined;
declare var updateAge: ((last: UpdaterAnswer | null | undefined, now: number) => number) | undefined;
declare var updateRuns: ((kind: 'update' | 'cert', status: UpdaterStatus, now: number) => boolean) | undefined;
declare var waitForUpdates: ((waiting: UpdateWaiting) => Promise<void>) | undefined;
declare var postUpdates: ((address: string, body?: BodyInit | null, type?: string) => Promise<{ status: number; text: string }>) | undefined;
declare var errorOfUpdates: ((status: number, text: string) => string | null) | undefined;
declare var sayUpdateSignIn: ((place: HTMLElement, text: string) => void) | undefined;
declare const UPDATE_START: string | undefined;
