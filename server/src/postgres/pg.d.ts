// What postgres/worker.ts uses of the package pg, which brings no types along.
declare module 'pg' {
    import type { EventEmitter } from 'node:events';
    import type { Socket } from 'node:net';
    import type { ConnectionOptions } from 'node:tls';

    export interface Result {
        readonly command: string | null;
        readonly rowCount: number | null;
        readonly fields: readonly { readonly name: string; readonly dataTypeID: number }[];
        readonly rows: (string | null)[][];
    }
    export interface Config {
        host: string;
        port: number;
        database: string;
        user: string;
        password: () => string;
        ssl: false | ConnectionOptions;
        stream: () => Socket;
        connectionTimeoutMillis: number;
        application_name: string;
        client_encoding: string;
        types: { getTypeParser(oid: number): (text: string) => unknown };
    }
    export class Client {
        constructor(config: Config);
        /** Which statements the server has under a name. */
        readonly connection: EventEmitter & { readonly parsedStatements: Record<string, string> };
        /** Whether the last answer is there to its end; the connection has an event of the same name. */
        readonly readyForQuery: boolean;
        connect(): Promise<unknown>;
        /** Several results for a text of several statements. */
        query(query: { text: string; name?: string; values?: (string | null)[]; rowMode: 'array' }): Promise<Result | Result[]>;
        /** Of the last answer: I outside a transaction, T in one, E in one in which a statement has failed. */
        getTransactionStatus(): 'I' | 'T' | 'E' | null;
        on(event: 'error' | 'end', listener: (error?: unknown) => void): this;
        end(): Promise<void>;
    }
    const pg: { readonly Client: typeof Client };
    export default pg;
}
