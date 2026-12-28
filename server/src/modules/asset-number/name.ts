// Whether pieces have an additional number (#457) and what it is called: the one place that asks for either.
import type { Db } from '../../db/db.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { read } from '../manifest.ts';
import { isOn } from '../registry.ts';
import type { Translate } from '../texts/catalog.ts';
import { assetNumber } from './module.ts';

/** While the module is off the numbers stay in the database, and nothing shows, finds or changes one. */
export const hasAssetNumbers = (db: Db): boolean => isOn(db, 'asset-number');

/** The name an admin chose for the number, '' for the one of the app; null while the module is off. */
export const assetNumberName = (db: Db): string | null => (hasAssetNumbers(db) ? trimNet(read(db, assetNumber.form.name)) : null);

/** That name as a page shows it: a chosen one as it is, the one of the app in the language of the page. */
export const shownAssetNumberName = (t: Translate, name: string | null): string | null => (name === '' ? t('Inventory number') : name);

/** The heading of its column in a CSV file: a chosen name as it is, else an English one, as every other heading has. The file quotes it. */
export const headedAssetNumberName = (name: string): string => name || 'InventoryNumber';
