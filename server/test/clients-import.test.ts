// The import of clients (src/modules/clients/import.ts, #65 step 10f): the cases of ClientImportServiceTests,
// ClientNumberTests and NumberTemplateTests of the .NET app, on a database file.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { isDay } from '../src/lib/date-input.ts';
import { birthDate, clientColumns, clientRecords, importClients } from '../src/modules/clients/import.ts';
import type { StockChange } from '../src/stock/change.ts';
import { CLIENT_NUMBER, ITEM_NUMBER } from '../src/stock/numbers.ts';
import { setting } from './step7-helpers.ts';
import { english, refusal, rows, stock, watched } from './stock-helpers.ts';
import { add } from './stock-read-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

/** The records of a file whose quotation marks are in order. */
function records(csv: string): Exclude<ReturnType<typeof clientRecords>, string> {
    const found = clientRecords(csv, english);
    if (typeof found === 'string') assert.fail(found);
    return found;
}

function fixture(t: TestContext) {
    const s = stock(t);
    const clients = () => rows(s.file, 'SELECT * FROM Clients ORDER BY Id');
    return {
        ...s, clients,
        run: (csv: string, template: number | null = null) => s.book((change) => importClients(change, records(csv), template)),
        known: (first: string, last: string | null = null, number: string | null = null) => s.client(clients().length + 1, number, first, last),
        template: (id: number, kind: number, prefix: string, next = 1) => add(s.file, 'NumberTemplates', { Id: id, Kind: kind, Prefix: prefix, NextNumber: next, Digits: 1 }),
        numbers: () => clients().map((c) => c['Number']),
        next: (id: number) => rows(s.file, 'SELECT NextNumber FROM NumberTemplates WHERE Id = ?', id)[0]!['NextNumber'],
    };
}

test('every column is read, whatever the spelling and order of the header', async (t) => {
    const f = fixture(t);
    const csv = 'Email,First Name,last_name,Phone,Date of Birth,Address,Notes,Number\nsam@example.test, Sam ,Reed,555-0101,1990-04-02,1 Main St,VIP,K-1\n';
    assert.deepEqual(await f.run(csv), { imported: 1, skipped: 0, errors: [], unused: [] });
    const { Id, CreatedAt, UpdatedAt, ...client } = f.clients()[0]!;
    assert.deepEqual({ ...client }, {
        FirstName: 'Sam', LastName: 'Reed', Phone: '555-0101', Email: 'sam@example.test', DateOfBirth: '1990-04-02', Address: '1 Main St', Notes: 'VIP', Number: 'K-1',
    });
    assert.deepEqual([Id, CreatedAt, UpdatedAt], [1, '2026-12-15 12:00:00', '2026-12-15 12:00:00']);
});

test('the German names, whatever their case, spaces, hyphens and a trailing colon; a column nobody knows is named', async (t) => {
    const f = fixture(t);
    const csv = 'E-Mail:;VOR-NAME;nach name;Telefon ;Lieblingsfarbe;Geburts-Datum;Adresse;Notizen;Kundennummer;\nsam@example.test;Sam;Reed;555-0101;rot;2.4.1990;Hauptstr. 1;VIP;K-1;x\n';
    assert.deepEqual(await f.run(csv), { imported: 1, skipped: 0, errors: [], unused: ['Lieblingsfarbe'] });
    const { Id, CreatedAt, UpdatedAt, ...client } = f.clients()[0]!;
    assert.deepEqual({ ...client }, {
        FirstName: 'Sam', LastName: 'Reed', Phone: '555-0101', Email: 'sam@example.test', DateOfBirth: '1990-04-02', Address: 'Hauptstr. 1', Notes: 'VIP', Number: 'K-1',
    });
    const texts = repositoryTexts().translator('de');
    for (const [english, column] of [['First Name', 'firstname'], ['Last Name', 'lastname'], ['Customer number', 'customernumber'], ['Phone', 'phone'], ['Email', 'email'],
        ['Date of Birth', 'dateofbirth'], ['Address', 'address'], ['Notes', 'notes']] as const)
        assert.equal(clientColumns(['Vorname', texts(english)]).columns.get(column), column === 'firstname' ? 0 : 1, `the pages call it ${texts(english)}`);
});

test('of two columns for the same field the first wins and the second is named', async (t) => {
    const unused = (header: string): readonly string[] => clientColumns(header.split(',')).unused;
    assert.deepEqual(unused('Vorname,First Name,Last_Name,Nachname,Telefon,Phone,Phone,Email,E-Mail'), ['First Name', 'Nachname', 'Phone', 'Phone', 'E-Mail']);
    assert.deepEqual([unused('Name,Number,Kundennummer'), unused('Name,Nummer,Customer Number')], [['Kundennummer'], ['Customer Number']]);
    // Without a first name the last name is not used; a column without a name cannot be named
    assert.deepEqual([unused('Name,LastName'), unused('Name,,Phone,')], [['LastName'], []]);
    const f = fixture(t);
    await f.run('Vorname,FirstName,Number,Kundennummer\nSam,Wrong,K-1,K-2\n');
    // Both names of the customer number in one language: a row uses the first of them it has, as ever
    assert.deepEqual((await f.run('Name,Number,CustomerNumber\nAlex,N-1,C-1\nKim,N-2,\n')).unused, []);
    assert.deepEqual((await f.run('Name,Nummer,Kundennummer\nMia,N-3,C-3\nBo,N-4,\n')).unused, []);
    assert.deepEqual(f.clients().map((c) => [c['FirstName'], c['Number']]), [['Sam', 'K-1'], ['Alex', 'C-1'], ['Kim', 'N-2'], ['Mia', 'C-3'], ['Bo', 'N-4']]);
});

test('"Name" beside "Vorname" is the last name; in English it stays the whole name', async (t) => {
    const f = fixture(t);
    assert.deepEqual((await f.run('Name;Vorname\nMüller;Hans\nNora Example;\n')).unused, []);
    await f.run('Name;Vorname;Nachname\nHans Weiß;Hans;Weiß\n');
    await f.run('FirstName,Name\nPia,Pia Example\n,Jo Reed\n');
    assert.deepEqual(f.clients().map((c) => [c['FirstName'], c['LastName']]), [['Hans', 'Müller'], ['Nora', 'Example'], ['Hans', 'Weiß'], ['Pia', null], ['Jo', 'Reed']]);
});

test('a "Name" that has the first name in it is the whole name also beside "Vorname"', async (t) => {
    const f = fixture(t);
    f.known('Mia', 'Example');
    const csv = 'Name;Vorname\nHans Weiß;Hans\nMia Example;mia\nPeter Hans Groß;Peter Hans\nReed, Jo;Jo\nCher;Cher\nHansen;Hans\n';
    assert.deepEqual(await f.run(csv), { imported: 5, skipped: 1, errors: [], unused: [] });
    assert.deepEqual(f.clients().slice(1).map((c) => [c['FirstName'], c['LastName']]), [['Hans', 'Weiß'], ['Peter', 'Hans Groß'], ['Reed,', 'Jo'], ['Cher', null], ['Hans', 'Hansen']]);
});

test('a single Name column is cut at the first space; empty values are stored as none', async (t) => {
    const f = fixture(t);
    await f.run('Name,Phone\nMary Jane Watson,\nCher,\n');
    assert.deepEqual(f.clients().map((c) => [c['FirstName'], c['LastName'], c['Phone']]), [['Mary', 'Jane Watson', null], ['Cher', null, null]]);
});

test('clients on file and repeats in the file are skipped, ignoring case and where the name is cut', async (t) => {
    const f = fixture(t);
    f.known('Sam', 'Reed');
    f.known('Hans Peter', 'Müller');
    f.known('Özgür', 'Ärger');
    assert.deepEqual(await f.run('Name\nsam reed\nAlex Poe\nAlex Poe\nhans peter müller\nözgür ärger\n'), { imported: 1, skipped: 4, errors: [], unused: [] });
    assert.equal(f.clients().length, 4);
});

for (const header of ['Number', 'Customer number'])
    test(`a customer number that is taken is a problem, the rest is imported: ${header}`, async (t) => {
        const f = fixture(t);
        f.known('Sam', null, 'K-1');
        assert.deepEqual(await f.run(`Name,${header}\nAlex, k-1\nKim,K-2\nMia,k-2\nJo,\nBo,\n`), {
            imported: 3, skipped: 0, unused: [],
            errors: ['Row 2: the customer number k-1 already belongs to Sam.', 'Row 4: the customer number k-2 already belongs to Kim.'],
        });
        assert.deepEqual(f.numbers(), ['K-1', 'K-2', null, null]);
    });

test('one number twice on file, from before numbers belonged to one client, stops no import', async (t) => {
    const f = fixture(t);
    f.known('Sam', null, 'K-1');
    f.known('Kim', null, 'k-1 ');
    assert.deepEqual(await f.run('Name,Number\nAlex,K-9\n'), { imported: 1, skipped: 0, errors: [], unused: [] });
});

test('a bad row is named by its place in the file, the rest is imported', async (t) => {
    const f = fixture(t);
    assert.deepEqual(await f.run('Name,DateOfBirth\nSam,not-a-date\n,2000-01-01\n\nAlex,4/2/1990\n'), {
        imported: 1, skipped: 0, unused: [], errors: ['Row 2: date of birth must look like 1990-04-02 or 4/2/1990.', 'Row 3: no name.'],
    });
});

test('a quotation mark inside a cell is a character of it, and the rows behind it are imported', async (t) => {
    const f = fixture(t);
    assert.deepEqual(await f.run('Name,Notes\nAnna,Monitor 27"\nBen,\nCarl,TV 40"\nDora,\n'), { imported: 4, skipped: 0, errors: [], unused: [] });
    assert.deepEqual(f.clients().map((c) => [c['FirstName'], c['Notes']]), [['Anna', 'Monitor 27"'], ['Ben', null], ['Carl', 'TV 40"'], ['Dora', null]]);
    // An address over two lines is one row, and a problem names the line its row starts on
    assert.deepEqual((await f.run('sep=;\r\nName;Address;DateOfBirth\r\nEve;"Main St 1;\r\nSpringfield ""West""";\r\nFinn;;soon\r\n')).errors,
        ['Row 5: date of birth must look like 1990-04-02 or 4/2/1990.']);
    assert.equal(f.clients()[4]!['Address'], 'Main St 1;\nSpringfield "West"');
});

test('a quotation mark that is missing or in the wrong place refuses the file with its row', () => {
    const refused = (row: number): string => `Row ${row}: A quotation mark is missing or in the wrong place. Nothing was imported.`;
    assert.equal(clientRecords('Name,Notes\nAnna,\nBen,"Monitor\nCarl,\nDora,\n', english), refused(3));
    assert.equal(clientRecords('Name,Notes\nAnna,"Monitor" 27\nBen,\n', english), refused(2));
    assert.equal(clientRecords('Name, Address\nAnna, "Main St 1, Berlin"\n', english), refused(2), 'with a space before it the address would fall apart');
});

test('a file without a name column imports nothing', async (t) => {
    const f = fixture(t);
    for (const csv of ['', 'Phone,Email\n555,a@example.test\n'])
        assert.deepEqual(await f.run(csv), { imported: 0, skipped: 0, errors: ['The first row must be a header with a Name or FirstName column.'], unused: [] });
    assert.equal(f.clients().length, 0);
});

test('dates of birth in their three forms; a day that is none, or a short year, is refused', () => {
    for (const text of ['1990-04-02', '1990-4-2', '4/2/1990', '04/02/1990', '2.4.1990', '02.04.1990']) assert.equal(birthDate(text), '1990-04-02', text);
    for (const text of ['1990-02-30', '2/29/1991', '31.4.1990', '4/2/90', '0000-01-01', '13/1/1990', '1990/04/02', '1990-04-02 ', '٤/2/1990', '']) assert.equal(birthDate(text), null, text);
    assert.equal(birthDate('29.2.2000'), '2000-02-29');
    assert.deepEqual(['0001-01-01', '9999-12-31', '0000-12-31', '2026-1-1', '2026-02-29', '2026-13-01'].map(isDay), [true, true, false, false, false, false]);
});

test('numbers are given only when asked for, typed ones stay and are left out', async (t) => {
    const f = fixture(t);
    setting(f.file, 'module.numbers.enabled', 'true');
    f.template(1, CLIENT_NUMBER, 'X-');
    await f.run('Name,Number\nAnna,\n');
    assert.equal((await f.run('Name,Number\nBen,\nCarla,x-1\nDora,\n', 1)).imported, 3);
    assert.deepEqual(f.clients().map((c) => `${String(c['FirstName'])} ${String(c['Number'])}`), ['Anna null', 'Ben X-2', 'Carla x-1', 'Dora X-3']);
    assert.equal(f.next(1), 4);
    // Nobody without a number: the template is not touched
    await f.run('Name,Number\nEve,E-1\n', 1);
    assert.equal(f.next(1), 4);
});

test('a template that is gone or numbers items is refused and nothing is imported; with the module off no number is given', async (t) => {
    const f = fixture(t);
    f.template(1, ITEM_NUMBER, 'I-');
    setting(f.file, 'module.numbers.enabled', 'true');
    for (const id of [1, 99]) assert.equal(await refusal(f.run('Name\nAnna\n', id)), 'This number template no longer exists. Choose another one or type a number.');
    assert.equal(f.clients().length, 0);
    setting(f.file, 'module.numbers.enabled', 'false');
    f.template(2, CLIENT_NUMBER, 'X-');
    await f.run('Name\nAnna\n', 2);
    assert.deepEqual([f.numbers(), f.next(2)], [[null], 1]);
});

// Everybody else has to wait while it runs, so it reads the clients and the numbers once, not for each row
async function reads(f: ReturnType<typeof fixture>, csv: string): Promise<{ imported: number; selects: string[] }> {
    let selects: string[] = [];
    const { imported } = await f.book((change) => {
        const { db, statements } = watched(change.db);
        const result = importClients(Object.create(change, { db: { value: db } }) as StockChange, records(csv), 1);
        selects = statements.filter((text) => /^\s*SELECT/i.test(text));
        return result;
    });
    return { imported, selects };
}

test('an import of 3,000 rows is one change with a handful of reads', async (t) => {
    const f = fixture(t);
    setting(f.file, 'module.numbers.enabled', 'true');
    f.template(1, CLIENT_NUMBER, 'X-');
    const { imported, selects } = await reads(f, `Name,Number\n${Array.from({ length: 3000 }, (_, i) => `Client ${i + 1},${i % 2 === 0 ? `N-${i + 1}` : ''}`).join('\n')}`);
    assert.equal(imported, 3000);
    assert.ok(selects.length < 20, `${selects.length} reads`);
    assert.deepEqual([f.numbers().slice(0, 4), f.next(1)], [['N-1', 'X-1', 'N-3', 'X-2'], 1501]);
});

test('a long run of typed numbers the template would give next is passed over without a read for each look', async (t) => {
    const f = fixture(t);
    setting(f.file, 'module.numbers.enabled', 'true');
    f.template(1, CLIENT_NUMBER, 'X-');
    const { imported, selects } = await reads(f, `Name,Number\nNobody yet,\n${Array.from({ length: 3000 }, (_, i) => `Client ${i + 1},x-${i + 1}`).join('\n')}`);
    assert.equal(imported, 3001);
    assert.ok(selects.length < 20, `${selects.length} reads`);
    assert.deepEqual(selects.filter((text) => /"(Number|SKU)" IS NOT NULL/.test(text)), [], 'no look at every number');
    assert.deepEqual([f.numbers()[0], f.next(1)], ['X-3001', 3002]);
});
