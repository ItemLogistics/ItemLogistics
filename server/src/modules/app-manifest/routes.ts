// /manifest.webmanifest and /terminal.webmanifest, answered as the .NET app answered them until #65 step 3g deleted its
// handlers (recorded in tests/contract/expected/ and tests/fixtures/moved-routes.json). Open to everyone, because the browser
// asks for the manifest on the login page too. The link in the page asks with the sign-in cookie, so the front
// knows the language and the role and passes both on (visitor.ts).

import type { Context, Hono } from 'hono';
import { toJson, type Json } from '../../lib/dotnet-json.ts';
import type { Assets } from '../../pages/assets.ts';
import type { Texts } from '../texts/catalog.ts';
import { language, roles } from '../../visitor.ts';
import { CONTENT_TYPE, mainManifest, terminalAllowed, terminalManifest } from './manifest.ts';

// Asked again on every visit, so a change of language reaches the installed app.
function answer(c: Context, manifest: Json): Response {
    return c.body(toJson(manifest, 'relaxed'), 200, {
        'Content-Type': `${CONTENT_TYPE}; charset=utf-8`,
        'Cache-Control': 'no-cache',
        Vary: 'Cookie, Accept-Language',
    });
}

export function registerManifestRoutes(app: Hono, texts: Texts, assets: Pick<Assets, 'asset'>): void {
    app.get('/manifest.webmanifest', (c) => {
        const lang = language(c);
        return answer(c, mainManifest(texts.translator(lang), lang, terminalAllowed(roles(c)), assets));
    });
    app.get('/terminal.webmanifest', (c) => {
        const lang = language(c);
        return answer(c, terminalManifest(texts.translator(lang), lang, assets));
    });
}
