// The switches of the lookup services: the forms of the modules lookup and sds (their manifests), saved by SaveModule
// (settings/module-screen.ts). A service is on unless its switch is stored as "false". Whether its module is on is asked
// before, by the guard of the routes (lib/module-guard.ts).
import type { Service } from '../../lib/outbound/get.ts';
import type { Db } from '../../db/sqlite.ts';
import { read, type Switch } from '../manifest.ts';
import { sds } from '../sds/module.ts';
import { lookup } from './module.ts';

const SETTINGS: Readonly<Record<Service, Switch>> = { ...lookup.form, ...sds.form };

export const serviceOn = (db: Db, service: Service): boolean => read(db, SETTINGS[service]);
