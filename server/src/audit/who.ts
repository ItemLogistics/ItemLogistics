// Who made a change, and from where, as an entry of the audit history says it (#236).

export type Origin = 'page' | 'terminal' | 'api' | 'cli' | 'server';

export interface Who {
    /** The account; null, like its name, for the server itself and for somebody who is not signed in */
    readonly id: number | null;
    readonly username: string | null;
    readonly origin: Origin;
    /** The key of the public API that was used */
    readonly key?: { readonly id: number; readonly name: string };
}
