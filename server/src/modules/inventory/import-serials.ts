// The serial numbers in a row of an item import (#10): the last column, a cell with the numbers of the pieces. The rules of
// a number are those of the item window (stock/unit-edit.ts); only its questions are not asked, as the file is taken as
// meant. A new item has no pieces yet, so everything is known before the stock change begins.
import { trimNet } from '../../lib/dotnet-case.ts';
import { Refused } from '../../stock/change.ts';
import { codeForms } from '../../stock/code-forms.ts';
import type { StockItem } from '../../stock/item-row.ts';
import { refuseTaken, refuseUnlessReusable, serialText } from '../../stock/unit-edit.ts';
import { serialKey } from '../../stock/units.ts';
import type { Translate } from '../texts/catalog.ts';

/** The numbers of a cell. Only a semicolon separates them: a number may have a comma, but no semicolon. */
export const serialsIn = (cell = ''): string[] => cell.split(';').map(trimNet).filter((serial) => serial !== '');

/**
 * From which place on no column has a name any more. In a file with semicolons a cell with several numbers needs quotation marks;
 * without them the numbers move the cells behind them on, and what then stands there would be lost, wherever the column is.
 */
export const behindNames = (header: readonly string[]): number => header.findLastIndex((name) => name !== '') + 1;

/** What is wrong with the numbers of a new item; null when nothing is. */
export function wrongSerials(line: number, serials: readonly string[], item: Pick<StockItem, 'type' | 'quantity' | 'sku'>, t: Translate): string | null {
    try {
        refuseUnlessReusable({ t }, item);
        if (serials.length > item.quantity) {
            return serials.length === 1 ? t('Row {0}: {1} serial number for a quantity of {2}.', line, serials.length, item.quantity)
                : t('Row {0}: {1} serial numbers for a quantity of {2}.', line, serials.length, item.quantity);
        }
        const known = new Set<string>();
        for (const serial of serials) {
            refuseTaken({ t }, item, [], serialText({ t }, serial));
            // In either form of a UPC-A, as for two pieces in the item window
            const keys = codeForms(serial).map(serialKey);
            if (keys.some((key) => known.has(key))) return t('Row {0}: Serial number {1} is there twice.', line, serial);
            known.add(keys[0]!);
        }
        return null;
    } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return t('Row {0}: {1}', line, error.message);
    }
}
