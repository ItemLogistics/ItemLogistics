// The intended changes of the Reports page (#65 step 9), part of the list in changes.mjs, which holds the rules. All of
// them are decided for step 9 (the owner's decision O2: the bugs found while the page moves are fixed in the move).
//
// The new body of a page is a part file in expected/fragments/, written by hand: the recorded one with exactly the fix
// applied, so a diff of the two files is the change (page and written below take its hash). A page that turns into
// one recorded elsewhere is taken from that record (like), and so are the texts of a file, a list of tabs, alerts or
// buttons: the recorded value with the change applied, which throws when the record no longer holds what it changes.
// Where one record shows several fixes of one pull request, one entry covers it with all of them.
import { whole } from './lib/changes.mjs';
import { readExpected } from './lib/cases.mjs';

const LANGS = ['de', 'en'], READERS = ['admin', 'manager', 'viewer'];
const files = new Map();
// The recorded answer of a record address "<file>|<key>"
function recorded(address) {
    const at = address.indexOf('|'), file = address.slice(0, at), key = address.slice(at + 1);
    if (!files.has(file)) files.set(file, readExpected(file));
    const record = files.get(file)[key];
    if (!record) throw new Error(`changes-reports.mjs: no record ${address}`);
    return record.answer ?? record;
}
// changed(address, value, change): the recorded value with the change applied; it has to change something
function changed(address, value, change) {
    const now = change(value);
    if (JSON.stringify(now) === JSON.stringify(value)) throw new Error(`changes-reports.mjs: nothing to change in ${address}`);
    return now;
}
// each(addresses, expect): the answers of an entry, one for each address
const each = (addresses, expect) => Object.fromEntries(addresses.map(address => [address, expect(address)]));

// Pages: the hash of the new body, for a record of phase A (page) and one of the write areas (written)
const page = body => ({ fingerprint: { body } });
const written = body => ({ answer: page(body) });
// The body, the scripts and the title of another recorded page
const like = address => {
    const { body, scripts, page: { title } } = recorded(address).fingerprint;
    return { fingerprint: { body, scripts, page: { title } } };
};
// A list of the page digest (lib/digest.mjs)
const digest = (field, change) => address => ({ body: { [field]: changed(address, recorded(address).body[field], change) } });

// Files: the recorded text with each of the fixes applied
const file = (...fixes) => address =>
    ({ answer: { body: fixes.reduce((text, fix) => changed(address, text, fix), recorded(address).body) } });
const csv = (lang, ...names) => names.map(name => `writes-reports-csv|rc-${name}-${lang}|admin|${lang}`);
// A cell that starts with a carriage return or a line feed and is no number gets the apostrophe of the other formula cells
const guardBreaks = text => text.replace(/"([\r\n]x)"/g, '"\'$1"');
// The job of which nothing was used leaves the file
const withoutUnusedJob = text => text.replace(/^Q-81[,;].*\n/gm, '');
const germanDeletedItem = text => text.replaceAll('Deleted item', 'Gelöschter Artikel');
// A cell with a carriage return is quoted
const quoteReturns = text => text.replace(/(?<=[,\n])([^",\n]*\r[^",\n]*)(?=[,\n])/g, '"$1"');

// The sentence over the list of what is out, in the page digest
const outSentence = alerts => alerts.map(text => text
    .replace(/^(\d+) Artikel derzeit ausgeliehen \(Anzahl Ausleihen: (\d+)\)\.$/, '$1 Stück derzeit ausgeliehen (Ausleihen: $2).')
    .replace(/^1 items currently checked out across (\d+) records\.$/, '1 piece currently checked out (checkouts: $1).'));

// The odd ways to ask for the checkout report that show the list of what is out, as asked for plainly
const SAME_LIST = 'show-lower,show-twice-empty,show-number-unknown,show-space,client-text,client-twice,overdue-upper,overdue-twice';

const step9 = (id, summary, answers, note) => ({ id, issue: 65, summary, level: 'must', step: 9, answers, note });

export default [
    // With the page itself (9d)
    step9('reports-unknown-tab', 'A tab is found in any case, and an unknown one shows the stock report', {
        ...Object.fromEntries(LANGS.flatMap(lang => [
            [`reports-odd|tab-{unknown,plural,title-case,empty,space,leading-space,twice-empty}|admin|${lang}`,
                like(`fingerprints|reports|admin|${lang}`)],
            [`reports-odd|tab-upper|admin|${lang}`, like(`fingerprints|reports-checkout|admin|${lang}`)],
            ...READERS.flatMap(who => [
                [`writes-reports-data|rd-jobs-upper-off-${who}-${lang}|${who}|${lang}`,
                    { answer: like(`writes-reports-data|rd-jobs-off-${who}-${lang}|${who}|${lang}`) }],
                [`writes-reports-data|rd-valuation-upper-${who}-${lang}|${who}|${lang}`,
                    { answer: like(`writes-reports-data|rd-valuation-${who}-${lang}|${who}|${lang}`) }],
            ]),
        ])),
    }, 'O2: today such a tab shows the menu without a report, titled "Reports". The module and the role are checked on the '
        + 'name found, so a tab behind them falls back to the stock report as in its own spelling.'),
    step9('reports-show-list', 'A show with a comma, or given twice, falls back to the default of the report', {
        ...Object.fromEntries(LANGS.flatMap(lang => [
            [`reports-odd|checkout-show-{list,twice}|admin|${lang}`, like(`fingerprints|reports-checkout|admin|${lang}`)],
            [`reports-odd|jobs-show-list|admin|${lang}`, like(`fingerprints|reports-jobs|admin|${lang}`)],
        ])),
    }, 'O2: today the names are added up as flags and give a state nobody asked for.'),
    step9('reports-post', 'POST /Reports, which no handler takes, answers 405, and 400 without a valid token', {
        'reports-odd|post|{anonymous,apikey,tray}|en': whole({ status: 400, type: '' }),
        'reports-odd|post|{admin,manager,viewer}|en': { status: 405, type: '' },
        'reports-odd|post|staff|en': whole({ status: 405, type: '' }),
        'reports-odd|post-no-csrf|staff|en': whole({ status: 400, type: '' }),
    }, 'Decided for step 9: the moved page has no POST route, so the answers are those of the pages moved in step 8 (POST / '
        + 'and POST /UserGuide give exactly these). Today the page is shown, or the sign-in page for whom it refuses.'),

    // With the fixes (9e)
    step9('reports-reconcile-viewer', 'A viewer sees the kits that wait for a count without the Action column', {
        'fingerprints|reports-reconcile|viewer|de': page('e0f5fe4d4856'),
        'fingerprints|reports-reconcile|viewer|en': page('475e005db0a2'),
        ...each(LANGS.map(lang => `reports|reports-reconcile|viewer|${lang}`),
            digest('buttons', list => list.filter(text => !['Reconcile', 'Abgleichen'].includes(text)))),
        'writes-reports-data|rd-reconcile-viewer-de|viewer|de': written('49c1644e5b18'),
        'writes-reports-data|rd-reconcile-viewer-en|viewer|en': written('b9a6ef1c028f'),
    }, 'O2: the button of a viewer only ever answers "Could not load the kit."'),
    step9('reports-jobs-used', 'The jobs report lists only what was used, and no job of which nothing is left to show', {
        'writes-reports-data|rd-jobs-{admin,manager}-en|{admin,manager}|en': written('0873b8912817'),
        'writes-reports-data|rd-jobs-viewer-en|viewer|en': written('6fff6a3436d9'),
        'writes-reports-data|rd-jobs-consumed-admin-en|admin|en': written('f873c6ea8fd2'),
        'writes-reports-data|rd-jobs-client-admin-en|admin|en': written('5d1fcbd1d3b0'),
        'writes-reports-data|rd-jobs-unused-admin-de|admin|de': written('8154fdbe0925'),
        'writes-reports-data|rd-jobs-unused-admin-en|admin|en': written('a0e81bcfbf8e'),
        ...each([...csv('de', 'jobs-unused'), ...csv('en', 'jobs-unused', 'jobs-used', 'jobs-client')], file(withoutUnusedJob)),
    }, 'O2: a used item of which everything came back stands there with 0 or less (job Q-81). The German reports of several '
        + 'jobs are in reports-jobs-9e.'),
    step9('reports-plurals', 'What is out and what is lost is counted in pieces, with a singular', {
        'writes-reports-data|{rd-lost-admin-de,rd-lost-manager-de}|{admin,manager}|de': written('a2e69f339dff'),
        'writes-reports-data|rd-lost-viewer-de|viewer|de': written('ddb050a11afd'),
        'writes-reports-data|{rd-lost-admin-en,rd-lost-manager-en}|{admin,manager}|en': written('ee20219c8c66'),
        'writes-reports-data|rd-lost-viewer-en|viewer|en': written('7931e2a3d31f'),
        'fingerprints|reports-checkout|{admin,manager}|de': page('8b22d5bcba6c'),
        [`reports-odd|checkout-{${SAME_LIST}}|admin|de`]: page('8b22d5bcba6c'),
        'fingerprints|reports-checkout|{admin,manager}|en': page('41eebb22d0ab'),
        [`reports-odd|checkout-{${SAME_LIST}}|admin|en`]: page('41eebb22d0ab'),
        'fingerprints|reports-checkout|viewer|de': page('79ade8623417'),
        'fingerprints|reports-checkout|viewer|en': page('ea93a6d8db13'),
        'reports-odd|checkout-{client-space,client-plus}|admin|de': page('cf9084f428ff'),
        'reports-odd|checkout-{client-space,client-plus}|admin|en': page('6d7cc60389c7'),
        'writes-reports-data|rd-checkout-{admin,manager,out-admin,used-admin}-de|{admin,manager}|de': written('9a2fb71e78db'),
        'writes-reports-data|rd-checkout-{admin,manager,out-admin,used-admin}-en|{admin,manager}|en': written('d019871f0147'),
        'writes-reports-data|rd-checkout-viewer-de|viewer|de': written('27ec8a75fd6d'),
        'writes-reports-data|rd-checkout-viewer-en|viewer|en': written('e2f83960c5e9'),
        'writes-reports-data|rd-checkout-client-admin-de|admin|de': written('ed5be9ae743f'),
        'writes-reports-data|rd-checkout-client-admin-en|admin|en': written('d03bb2198e07'),
        'writes-reports-data|rd-checkout-text-admin-de|admin|de': written('f91dc15a5b5d'),
        'writes-reports-data|rd-checkout-text-admin-en|admin|en': written('361dc832504f'),
        'writes-reports-data|rd-checkout-text-job-admin-de|admin|de': written('42e66ec0948a'),
        'writes-reports-data|rd-checkout-text-job-admin-en|admin|en': written('ed3b30e4ced9'),
        'writes-reports-data|rd-checkout-text-signs-admin-de|admin|de': written('ec1cf7c467ca'),
        'writes-reports-data|rd-checkout-text-signs-admin-en|admin|en': written('b301ec00d882'),
        'writes-reports-data|rd-checkout-overdue-admin-de|admin|de': written('c440b38403b5'),
        'writes-reports-data|rd-checkout-overdue-admin-en|admin|en': written('9401cf7f3a46'),
        ...each(LANGS.flatMap(lang => READERS.flatMap(who => ['reports-checkout', 'reports-checkout-client']
            .map(name => `reports|${name}|${who}|${lang}`))), digest('alerts', outSentence)),
    }, 'O2: "1 piece currently checked out (checkouts: 1)." instead of "1 items currently checked out across 1 records."'),
    step9('reports-csv-cr', 'A cell of a report file that starts with a carriage return or a line feed is guarded like a formula',
        each([
            ...LANGS.flatMap(lang => csv(lang, 'checkouts-all', 'checkouts-returned', 'checkouts-lost', 'checkouts-written-off',
                'checkouts-client', 'jobs-job', 'jobs-item', 'lost-all', 'lost-written-off', 'lost-written-off-october')),
            ...csv('en', 'jobs-reusable', 'jobs-returned'),
        ], file(guardBreaks)),
        'O2: they get the apostrophe that cells with =, +, -, @ or a tab in front already get; before a whole number they stay '
        + 'as they are.'),
    step9('reports-deleted-item', 'An item that is gone is called "Gelöschter Artikel" in German', {
        'writes-reports-data|rd-jobs-gone-admin-de|admin|de': written('e04de15d3ea4'),
        'writes-reports-data|rd-jobs-reusable-admin-de|admin|de': written('7d66b1f09197'),
        'writes-reports-data|rd-jobs-returned-admin-de|admin|de': written('c149ce215162'),
        'writes-reports-data|rd-jobs-item-gone-admin-de|admin|de': written('c76575e1e78e'),
        ...each(csv('de', 'jobs-gone'), file(germanDeletedItem)),
    }, 'O2. The filter compares the name shown, so a search for "deleted" finds nothing on the German page any more.'),
    step9('reports-jobs-9e', 'The jobs reports that show several of these fixes at once', {
        'writes-reports-data|rd-jobs-{admin,manager}-de|{admin,manager}|de': written('abb4fd62da36'),
        'writes-reports-data|rd-jobs-viewer-de|viewer|de': written('86650f7adaaf'),
        'writes-reports-data|rd-jobs-consumed-admin-de|admin|de': written('ce36745e5b24'),
        'writes-reports-data|rd-jobs-client-admin-de|admin|de': written('a5dd58ae6de3'),
        ...each(csv('de', 'jobs-all'), file(withoutUnusedJob, germanDeletedItem, guardBreaks)),
        ...each(csv('en', 'jobs-all'), file(withoutUnusedJob, guardBreaks)),
        ...each(csv('de', 'jobs-used', 'jobs-client'), file(withoutUnusedJob, germanDeletedItem)),
        ...each(csv('de', 'jobs-reusable', 'jobs-returned'), file(germanDeletedItem, guardBreaks)),
    }, 'reports-jobs-used, reports-deleted-item and reports-csv-cr together, as a record belongs to one entry only.'),
    step9('reports-dashboard-staff', 'The dashboard links the reports only for who may open them', {
        'fingerprints|dashboard|staff|de': page('c25ca74fba42'),
        'fingerprints|dashboard|staff|en': page('871a540b66c0'),
        'writes-pages-data|dashboard-staff-de|staff|de': written('91654c28a08a'),
        'writes-pages-data|dashboard-staff|staff|en': written('0a5c3815adc8'),
        ...each(LANGS.flatMap(lang => [`pages|dashboard|staff|${lang}`, `heads|alias-index|staff|${lang}`,
            `modules-off-lookup|pages/dashboard|staff|${lang}|off:lookup`]),
        digest('tabs', list => list.filter(href => !href.startsWith('/Reports?tab=')))),
    }, 'O2: the links send staff to the sign-in page. The two cards that are links stay as plain cards, without the hand '
        + 'cursor and the title.'),
    step9('reports-kit-reason', 'Incomplete Kits names a member without a quantity and lists a kit below zero', {
        'writes-reports-data|rd-kits-{admin,manager}-de|{admin,manager}|de': written('5d1a884299e0'),
        'writes-reports-data|rd-kits-viewer-de|viewer|de': written('8c9170f7227a'),
        'writes-reports-data|rd-kits-{admin,manager}-en|{admin,manager}|en': written('d8bf495e9bf5'),
        'writes-reports-data|rd-kits-viewer-en|viewer|en': written('1618c9ab757c'),
    }, 'O2, for data the app itself never writes: each member with 0 per kit gets the line "Quantity per kit is not set" '
        + 'instead of any missing amount, in the order of the names; a kit that comes out below zero is listed with that number; '
        + 'the counts follow the lines.'),
    step9('reports-inventory-cr', 'The inventory file quotes a cell that holds a carriage return',
        each(LANGS.flatMap(lang => csv(lang, 'inventory-all')), file(quoteReturns)),
        'O2: a spreadsheet splits the row there; the other files quote such a cell already.'),

    // With the history of a client (9g)
    step9('history-csv-cr',
        "A cell of a client's history file that starts with a carriage return or a line feed is guarded like a formula",
        each(LANGS.flatMap(lang => csv(lang, 'history-all', 'history-show-all', 'history-returned', 'history-lost',
            'history-written-off', 'history-number')), file(guardBreaks)),
        'O2, as reports-csv-cr.'),
    step9('history-show-list', "A show with a comma, or given twice, is refused by a client's history file", {
        'reports-odd|history-csv-{list,list-out,twice}|admin|*': whole({ status: 400, type: '', body: '' }),
        'writes-reports-csv|rc-history-{list,list-returned,twice}-{de,en}|admin|*':
            { answer: whole({ status: 400, type: '', body: '' }) },
    }, 'O2: 400, as an undefined number answers today; now the names are added up as flags and the file holds another list.'),
];
