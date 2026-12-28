// The tabs of the Settings page (#65 step 11): who gets which, and the file that writes it. The navigation is in nav.ts.
import type { ModuleMap } from '../registry.ts';
import { accountTab } from './account.ts';
import { categoriesTab } from './categories.ts';
import { certificatesTab } from './certificates.ts';
import { conditionsTab } from './conditions.ts';
import { databaseTab } from './database.ts';
import { generalTab } from './general.ts';
import { infoTab } from './info.ts';
import { locationsTab } from './locations.ts';
import { modulesTab } from './modules.ts';
import { networkTab } from './network.ts';
import { notificationsTab } from './notifications.ts';
import { numbersTab } from '../numbers/tab.ts';
import { publicViewTab } from './public-view.ts';
import { isAdmin, isWriter } from './roles.ts';
import { tagsTab } from './tags.ts';
import type { Tab, Visitor } from './types.ts';
import { usersTab } from './users.ts';
import { vendorsTab } from '../maintenance/vendors/tab.ts';

const everybody = (): boolean => true;
const writersWith = (module: string) => (v: Visitor, modules: ModuleMap): boolean => isWriter(v) && modules[module] === true;

/** ?tab= when the address has none */
export const DEFAULT_TAB = 'account';

export const TABS: readonly Tab[] = [
    { key: 'account', shown: everybody, ...accountTab },
    { key: 'general', shown: isAdmin, ...generalTab },
    { key: 'users', shown: isAdmin, ...usersTab },
    { key: 'network', shown: isAdmin, ...networkTab },
    { key: 'certificates', shown: isAdmin, ...certificatesTab },
    { key: 'publicview', shown: isAdmin, ...publicViewTab },
    { key: 'database', shown: isAdmin, ...databaseTab },
    { key: 'notifications', shown: isAdmin, ...notificationsTab },
    { key: 'modules', shown: isAdmin, ...modulesTab },
    { key: 'categories', shown: isWriter, ...categoriesTab },
    { key: 'tags', shown: isWriter, ...tagsTab },
    { key: 'conditions', shown: isWriter, ...conditionsTab },
    { key: 'locations', shown: isWriter, ...locationsTab },
    { key: 'numbers', shown: writersWith('numbers'), ...numbersTab },
    { key: 'vendors', shown: writersWith('maintenance'), ...vendorsTab },
    { key: 'info', shown: everybody, ...infoTab },
];
