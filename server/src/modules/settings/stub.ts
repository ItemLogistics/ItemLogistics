// The place of a tab or handler that is not built yet (#65 step 11): an empty tab, and 501 from a handler. Until the .NET app
// forwards the Settings page nobody reaches them (index.ts).
import { html } from '../../pages/html.ts';
import type { Run, TabContent } from './types.ts';

export const emptyTab: TabContent = { body: () => html`` };
export const notBuilt: Run = () => new Response(null, { status: 501, headers: { 'Content-Length': '0' } });
