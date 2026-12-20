// The OpenAPI document of the Public API (#65 step 7h, 11.6): GET /api/docs/v1/openapi.json. The .NET app forwards it
// after its docs gate (404 without a body while the api module is off) and still serves the Swagger UI under /api/docs,
// which reads this document. openapi.json is the document Swashbuckle made for the .NET app, taken once from its answer
// and edited by hand since: 7h added the 429 RATE_LIMITED answer of each operation and one sentence about it. Change it
// with the API.
//
// It is sent as Swashbuckle wrote it: two spaces of indentation and an empty list as "[ ]", with its content type, so a
// client that compares the text sees the same document (the file itself is kept shorter).
import type { Hono } from 'hono';
import document from './openapi.json' with { type: 'json' };

export const OPENAPI_PATH = '/api/docs/v1/openapi.json';
const TYPE = 'application/json;charset=utf-8';

/** The document as Swashbuckle (Microsoft.OpenApi) writes it. */
export const openApiText = (doc: unknown = document): string =>
    JSON.stringify(doc, null, 2).replace(/(: |^ *)\[\](,?)$/gm, '$1[ ]$2').replace(/(: |^ *)\{\}(,?)$/gm, '$1{ }$2');

export function registerOpenApiRoute(app: Hono): void {
    const text = openApiText();
    app.get(OPENAPI_PATH, (c) => c.body(text, 200, { 'Content-Type': TYPE }));
}
