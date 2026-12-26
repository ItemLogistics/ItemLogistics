// How a page waits for the updater and says how it ended (update-notice.js, update-wait.js), also for settings-certificates.js on
// a server without them.

type UpdateTone = 'success' | 'info' | 'warning' | 'danger';
/** A sentence, a command for the server's terminal, lines to fold out, or addresses of this app. */
type UpdatePart = string | {
    command?: string;
    details?: string[];
    links?: string[];
};
/** What is said about an update or a certificate. */
interface UpdateSaid {
    /** The colour; without one the place keeps its own */
    tone?: UpdateTone | null;
    parts: UpdatePart[];
}

/** An answer about the updater: code 0 without one; data and now (the time of the server) only with 200, and then both. */
type UpdateAnswer = { code: number; data: UpdaterStatus; now: number } | { code: number; data?: undefined; now?: undefined };

/** What waitForUpdates does. */
interface UpdateWaiting {
    /** False: another one waits now, and this one ends. */
    mine(): boolean;
    /** True when it is over. passed: ms since the last answer */
    step(answer: UpdateAnswer, passed: number): boolean | void;
    /** Without a sign-in (401) or the role (403) */
    stop(code: 401 | 403): void;
    tooLong(): void;
    /** The most it waits, in ms */
    most: number;
}
