// What a printed seal label says to whoever finds the seal (#460).
import type { Db } from '../../db/db.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { read } from '../manifest.ts';
import type { Translate } from '../texts/catalog.ts';
import { seals } from './module.ts';

/** The note an admin wrote as it is, else the one of the app in the language of the page. */
export const sealNote = (db: Db, t: Translate): string => trimNet(read(db, seals.form.note)) || t('When broken, check it. Never re-seal.');
