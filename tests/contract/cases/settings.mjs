// The Settings page with each tab and module section (the default tab "account" is in smoke), its JSON handlers, and
// the database backup, which is recorded by its headers and first bytes: it is the whole database. The JSON handlers
// also with an id that does not exist and without one.
import { FIXTURES as F } from '../lib/fixtures.mjs';

const TABS = ['general', 'users', 'network', 'certificates', 'publicview', 'database', 'notifications', 'modules', 'categories', 'tags',
    'conditions', 'locations', 'numbers', 'vendors', 'info'];
const SECTIONS = ['sds', 'cost', 'maintenance', 'forecast', 'kits', 'email', 'webhooks', 'api', 'numbers', 'services', 'asset-number', 'machines', 'seals', 'scan-views', 'lookup', 'search', 'audit'];

const MANAGERS = ['admin', 'manager'], READERS = ['admin', 'manager', 'viewer'];

export default [
    ...TABS.map(tab => ({ name: `settings-${tab}`, path: `/Settings?tab=${tab}` })),
    ...SECTIONS.map(section => ({ name: `settings-modules-${section}`, path: `/Settings?tab=modules&section=${section}` })),
    { name: 'category-items-json', path: `/Settings?handler=CategoryItemsJson&categoryId=${F.category.tools}` },
    { name: 'location-items-json', path: `/Settings?handler=LocationItemsJson&location=${encodeURIComponent(F.location)}` },
    { name: 'locations-json', path: '/Settings?handler=LocationsJson' },
    // No file was refused on its way: the answers to those are in server/test/settings-database.test.ts
    { name: 'restore-answer', path: '/Settings?handler=RestoreAnswer' },
    { name: 'tag-items-json', path: `/Settings?handler=TagItemsJson&tagId=${F.tag}` },
    { name: 'category-items-json-missing', path: `/Settings?handler=CategoryItemsJson&categoryId=${F.missing}`, identities: MANAGERS },
    { name: 'category-items-json-none', path: '/Settings?handler=CategoryItemsJson', identities: MANAGERS },
    { name: 'tag-items-json-missing', path: `/Settings?handler=TagItemsJson&tagId=${F.missing}`, identities: MANAGERS },
    { name: 'tag-items-json-none', path: '/Settings?handler=TagItemsJson', identities: MANAGERS },
    // An address no tab or section answers, and the messages of an answer, shown as text
    { name: 'settings-tab-unknown', path: '/Settings?tab=nothing', identities: READERS },
    { name: 'settings-section-unknown', path: '/Settings?tab=modules&section=nothing', identities: ['admin'] },
    { name: 'settings-messages', path: `/Settings?tab=general&success=${encodeURIComponent('<b>a</b>')}&error=${encodeURIComponent('<i>b</i>')}`, identities: ['admin'] },
    { name: 'download-backup', path: '/Settings?handler=DownloadBackup', firstBytes: 16 },
];
