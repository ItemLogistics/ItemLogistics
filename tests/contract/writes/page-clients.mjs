// Phase B, the client import (/Clients?handler=ImportCsv) as Manager, each with a CSV file of its own. The page keeps
// its message in TempData (a cookie) for the next view of /Clients, so each case shows the list once right after
// (show) and keeps its alerts (shown); the rows it writes do not depend on the language, so it is sent in both. The
// numbers come from a client template made here first (the seed cannot add one: a second client template would take
// the number of /api/clients/quick-create in writes/people.mjs), so the two cases with numbers name it in after. The
// refusals are in cases/unsafe-pages-stock.mjs.
const TEMPLATE = 'add-client-template';
const post = (name, form, rows, more = {}) => ({
    name, path: '/Clients?handler=ImportCsv', form, owner: '/Clients', identity: 'manager', show: '/Clients',
    files: { csvFile: { name: `${name}.csv`, type: 'text/csv', content: [...rows, ''].join('\n') } }, ...more,
});
const numbered = { giveNumbers: 'true', numberTemplateId: `<${TEMPLATE}:NumberTemplates:1>` };

export default [
    // One new client, one whose name is on file (skipped), a customer number that belongs to Ada Example and a date
    // of birth that is none (two problems)
    post('clients-import-en', {}, [
        'Name,Phone,Email,DateOfBirth,CustomerNumber,Notes',
        'Pia Import,+49 30 7777777,pia@example.test,1985-02-03,P-100,First row',
        'Ada Example,,,,,',
        'Paul Import,,,,C-0001,',
        'Peter Import,,,2/30/1990,,',
    ]),
    post('clients-import-de', {}, ['FirstName,LastName,Address', 'Petra,Importiert,Hauptstr. 1'], { lang: 'de' }),
    { name: TEMPLATE, path: '/Settings?handler=AddNumberTemplate', form: { kind: '0', next: 'PK-0001' }, owner: '/Settings', identity: 'manager' },
    // Each row without a number takes the next one of the template
    post('clients-import-numbered', numbered, ['Name', 'Paula Numbered', 'Peer Numbered'], { after: TEMPLATE }),
    // The same with the numbers module off: no numbers, the template is not touched
    post('clients-import-numbers-off', numbered, ['Name', 'Phil Plain'], { after: TEMPLATE, moduleOff: 'numbers' }),
];
