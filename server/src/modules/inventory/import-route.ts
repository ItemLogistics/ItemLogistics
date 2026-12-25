// POST /api/inventory/import (#65 step 10i): the CSV import of the Inventory page, for Admin and Manager. A form with the
// file csvFile and giveNumbers (true: rows without a SKU get a number of their category's template). It answers {result}:
// ok:, warn: or error: and the text, which the page shows for ?importResult=. A file refused as a whole is such a result too
// (import.ts). {error}: 400 for a body that is no form, 413 for a file over the limit, 503 when the database stayed busy or
// the time for a booking was over (guard.ts bookingTime: 12 s after the front sent the request on, or the client left);
// nothing was imported then.
import type { Hono } from 'hono';
import { importedFile, recordEvent } from '../../audit/events.ts';
import { whoOf } from '../../audit/who.ts';
import { empty, jsonError, ok } from '../../lib/answers.ts';
import { fileText } from '../../lib/csv-read.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { bookingTime, refused } from '../../lib/guard.ts';
import { readUpload } from '../../lib/upload.ts';
import { errorText } from '../../log.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { bookStock, Refused } from '../../stock/change.ts';
import { language, user } from '../../visitor.ts';
import type { Texts } from '../texts/catalog.ts';
import { bookImport, readImport, resultText } from './import.ts';

/** inventory-import.js knows it too and does not send a larger file. */
export const MAX_MB = 2;

export function registerItemImportRoute(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    app.post('/api/inventory/import', async (c) => {
        const stop = refused(c, db, ['Admin', 'Manager']);
        if (stop !== null) return stop;
        const visitor = user(c);
        if (visitor === null) {
            log('error', 'an import of items without a readable user was not made', { path: c.req.path });
            return empty(c, 503);
        }
        const t = texts.translator(language(c)), tn = texts.plural(language(c));
        const nothing = (status: 413 | 503, why: string): Response => jsonError(c, status, `${why} ${t('Nothing was imported.')}`);
        const upload = await readUpload(c, 'csvFile', MAX_MB * 1024 * 1024);
        if (upload === 400) return jsonError(c, 400, t('The request is not valid.'));
        if (upload === 413) return nothing(413, t('The file is larger than {0} MB.', MAX_MB));
        if (upload.file === null) return ok(c, { result: `error:${t('No file selected.')}` });
        const giveNumbers = trimNet(upload.form('giveNumbers')[0] ?? '').toLowerCase() === 'true';
        try {
            const file = await readImport(fileText(upload.file), t);
            const booked = file.rows.length === 0 ? { imported: 0, errors: [] }
                : await bookStock(db!, whoOf(c), t, now, (change) => {
                    const result = bookImport(change, file, giveNumbers);
                    if (result.imported > 0)
                        recordEvent(change.db, importedFile('ItemsImported', upload.name, result.imported, file.errors.length + result.errors.length));
                    return result;
                }, { request: bookingTime(c, upload.waitedAt), many: true });
            const errors = [...file.errors, ...booked.errors];
            log('info', 'items imported from a file', { imported: booked.imported, refused: errors.length });
            return ok(c, { result: resultText(booked.imported, errors, file.columns, t, tn) });
        } catch (error) {
            if (error instanceof Refused) {
                log('info', 'a file with items was refused, nothing was imported', { path: c.req.path });
                return ok(c, { result: `error:${error.message}` });
            }
            if (!isBusy(error)) throw error;
            log('warn', 'an import of items was not made in time', { path: c.req.path, error: errorText(error) });
            return nothing(503, t('The data is in use right now. Try again.'));
        }
    });
}
