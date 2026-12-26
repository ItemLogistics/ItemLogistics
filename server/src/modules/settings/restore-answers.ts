// The answers of restores that were refused, for the page that sent the file (browser/settings-database.ts). A server that says
// no while a large file is still on its way closes the connection, and the browser then knows only that the sending broke off, as
// when the network is gone. So the page gives each sending a name (&sending=) and asks for the answer to it afterwards
// (?handler=RestoreAnswer&sending=). Without one the transmission really broke off. In memory only, the newest few. A browser may
// send the same request once more by itself when its connection breaks: only the answer to the latest one counts, and while that
// one is at work there is none.
const MOST = 20;
const NAME = /^[a-z0-9]{8,40}$/;

export class RestoreAnswers {
    readonly #kept = new Map<string, { location: string | null }>();

    /** Only the account that sent the file gets the answer: it names a folder of the server. */
    #key(account: string, sending: string | undefined): string | null {
        return sending !== undefined && NAME.test(sending) ? `${account} ${sending}` : null;
    }

    /** At the start of a request, whose answer the returned function keeps. */
    begin(account: string, sending: string | undefined): (location: string) => void {
        const key = this.#key(account, sending);
        if (key === null) return () => {};
        const own: { location: string | null } = { location: null };
        const put = (): void => {
            this.#kept.delete(key);
            this.#kept.set(key, own);
            if (this.#kept.size > MOST) this.#kept.delete(this.#kept.keys().next().value!);
        };
        put();
        return (location) => {
            if ((this.#kept.get(key) ?? own) !== own) return;
            own.location = location;
            put();
        };
    }

    /** The address with the message; null when there is none. */
    get(account: string, sending: string | undefined): string | null {
        return this.#kept.get(this.#key(account, sending) ?? '')?.location ?? null;
    }
}
