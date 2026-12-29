// What the module is called on the pages (#461): the one place that asks for it. A name an admin chose stands for the many and for one, is the
// same in every language and is never translated.
import type { Db } from '../../db/db.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { hasServices, showsServices } from '../../stock/service-read.ts';
import { read } from '../manifest.ts';
import type { Translate } from '../texts/catalog.ts';
import { services } from './module.ts';

/** The name an admin chose, '' for the one of the app; null while the module is off. */
export const servicesName = (db: Db): string | null => (hasServices(db) ? trimNet(read(db, services.form.name)) : null);

/** The heading of a column in a CSV file: a chosen name as it is, else an English one, as every other heading has. The file quotes it. */
export const headedService = (name: string): string => name || 'Contract';

/** The heading of the last column of a file with checkouts; null: there is none, as the module is off or nothing is agreed with anybody. */
export const serviceColumn = (db: Db): string | null => (showsServices(db) ? headedService(servicesName(db) ?? '') : null);

/** all: in the menu, of the page and of a list; one: the label of a single one. */
export interface ServiceNames { readonly all: string; readonly one: string }

/** The names as a page shows them; null while the module is off. */
export const shownServices = (t: Translate, name: string | null): ServiceNames | null => (name === null ? null : name === '' ? { all: t('Contracts'), one: t('Contract') } : { all: name, one: name });
