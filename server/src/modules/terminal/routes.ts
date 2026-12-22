// GET /Terminal (alias /Terminal/Index), the touch-first screen of the front desk (#65 step 10f, view.ts): for Admin, Manager
// and Staff. The page holds the sign-in's token (its sign-out form), so tokenHeaders; it reads the modules only.
import type { Context, Hono } from 'hono';
import { refused } from '../../lib/guard.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { pageResponse } from '../../pages/html.ts';
import { terminalPage } from './view.ts';

export function registerTerminalPage(app: Hono, deps: PageDeps): void {
    app.get('/Terminal', (c: Context) => {
        const stop = refused(c, deps.db, ['Admin', 'Manager', 'Staff']);
        if (stop !== null) return stop;
        markPage(c, (failed) => pageContext(failed, deps));
        const page = terminalPage(pageContext(c, deps));
        tokenHeaders(c);
        return pageResponse(c, page);
    });
}
