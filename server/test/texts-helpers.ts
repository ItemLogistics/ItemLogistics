// The translations of the repository for the in-process tests, and the app on them with the internal key.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Hono } from 'hono';
import { createApp, KEY_HEADER } from '../src/app.ts';
import { MODULES } from '../src/modules/registry.ts';
import { loadTexts, type Texts } from '../src/modules/texts/catalog.ts';

export const REPOSITORY_TEXTS = fileURLToPath(new URL('../texts', import.meta.url));
const CONTRACT = new URL('../../tests/contract/expected/', import.meta.url);

let texts: Texts | undefined;
export function repositoryTexts(): Texts {
    texts ??= loadTexts(REPOSITORY_TEXTS, MODULES);
    return texts;
}

const KEY = 'test-key-'.padEnd(43, 'k');

// Sends a GET to the app as the front does: with the key and the given internal headers.
export function forwarded(options: Parameters<typeof createApp>[3] = {}): (path: string, headers?: Record<string, string>) => Promise<Response> {
    const app: Hono = createApp(KEY, repositoryTexts(), () => {}, options);
    return async (path, headers = {}) => app.request(path, { headers: { [KEY_HEADER]: KEY, ...headers } });
}

// A file of the contract test's records (tests/contract/expected), recorded from the .NET app.
export function contractRecords(name: string): Record<string, { status: number; type: string; body?: unknown }> {
    return JSON.parse(readFileSync(new URL(`${name}.json`, CONTRACT), 'utf8')) as Record<string, { status: number; type: string; body?: unknown }>;
}
