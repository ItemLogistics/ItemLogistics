// What comes from outside is unknown until the script says what it is: text read as JSON, and the answer of a server.
// These come before the declarations of the browser, which give "any".
interface JSON {
    parse(text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown): unknown;
}
interface Response {
    json(): Promise<unknown>;
}
