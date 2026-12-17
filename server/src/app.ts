// The HTTP app. In this first step it only answers /internal/health; the .NET app forwards nothing yet (#65 step 3).

import { Hono } from 'hono';
import { keyCheck } from './key.ts';
import { errorText, log as writeLog } from './log.ts';

export const KEY_HEADER = 'X-Internal-Key';

// log is replaceable for the in-process tests.
export function createApp(key: string, log: typeof writeLog = writeLog): Hono {
    const hasKey = keyCheck(key);
    const app = new Hono();

    // Every request needs the key, also one for an unknown path: other local programs learn nothing.
    app.use('*', async (c, next) => {
        if (!hasKey(c.req.header(KEY_HEADER))) {
            log('warn', 'request without the right internal key', { method: c.req.method, path: c.req.path });
            return c.body(null, 401);
        }
        await next();
    });

    app.get('/internal/health', (c) => c.text('ok'));

    app.notFound((c) => c.body(null, 404));
    app.onError((error, c) => {
        log('error', 'request failed', { method: c.req.method, path: c.req.path, error: errorText(error) });
        return c.body(null, 500);
    });
    return app;
}
