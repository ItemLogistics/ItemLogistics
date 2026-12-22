// Phase B, first area (#65 steps 8 and 10f): the dashboard, the public page, the Clients page and the Terminal on the rows of lib/data-fixtures.mjs, added when
// the area starts and removed when it ends (setUp), so no other area sees them and they see no other area: the
// dashboard shows global state (every low-stock item, every open and lost checkout, the newest 10 activity rows), so
// this area runs before any other changes stock. The pages are recorded as fingerprints with the times masked
// (maskTimes, the rows are relative to the clock); they write nothing. The fixed dates of the fixtures (UTC_TIMES) are
// kept unmasked as well (times, lib/writes.mjs), so the formats of the dates the pages write are on record. The hostile
// texts are read back in the frame (signed in as the hostile user), on the dashboard and on the public page: what .NET
// shows is what Node must show. The hostile cost currency is set only for the two hostile cases (setting), as the frame
// writes it into its app-config: the other dashboards keep the frame of phase A.
import { HOSTILE_CURRENCY, setUpPagesData } from '../lib/data-fixtures.mjs';

export const setUp = setUpPagesData;

const page = (name, path, identity, lang, fingerprint = { maskTimes: true }, more = {}) =>
    ({ name, method: 'GET', path, identity, lang, fingerprint, ...more });

export default [
    // The admin's dashboards keep the fixed dates too: the formats "date" (lost) and "datetime-short" (activity)
    ...['admin', 'staff', 'viewer'].flatMap(identity => ['en', 'de'].map(lang =>
        page(`dashboard-${identity}${lang === 'de' ? '-de' : ''}`, '/', identity, lang, undefined,
            identity === 'admin' ? { times: true } : {}))),
    // The format "datetime": the last sign-in in the user list of Settings, which stays .NET's (its answer as status only)
    { name: 'utc-times-datetime', method: 'GET', path: '/Settings?tab=users', identity: 'admin', lang: 'en', statusOnly: true, times: true },
    // Settings on rows the base seed has not: suspended users (lib/page-fixtures.mjs), a category whose items need a
    // location, and the hostile texts; before the hostile user signs in
    ...['users', 'categories'].flatMap(tab => ['en', 'de'].map(lang =>
        page(`settings-${tab}${lang === 'de' ? '-de' : ''}`, `/Settings?tab=${tab}`, 'admin', lang))),
    page('public', '/Public', 'anonymous', 'en', { whole: true, maskTimes: true }),
    page('public-de', '/Public', 'anonymous', 'de', { whole: true, maskTimes: true }),
    page('hostile-frame', '/Error', 'd-hostile', 'en', undefined, { setting: HOSTILE_CURRENCY }),
    // The Clients page and the Terminal (step 10f): the list with every field filled, hostile texts too, and without the map link
    page('clients-rows', '/Clients', 'viewer', 'en'),
    page('clients-rows-de', '/Clients', 'manager', 'de'),
    page('clients-no-maps', '/Clients', 'staff', 'en', undefined, { setting: { 'privacy.maps': 'false' } }),
    page('hostile-clients', '/Clients?q=C-%22%3E', 'd-hostile', 'de'),
    page('hostile-terminal', '/Terminal', 'd-hostile', 'de', { whole: true }),
    page('hostile-dashboard', '/', 'd-hostile', 'de', undefined, { setting: HOSTILE_CURRENCY }),
];
