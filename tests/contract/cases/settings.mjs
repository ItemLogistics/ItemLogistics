// The Settings page with each tab and module section (the default tab "account" is in smoke), its JSON handlers, and
// the database backup, which is recorded without its body: it is the whole database.
import { FIXTURES as F } from '../lib/fixtures.mjs';

const TABS = ['general', 'users', 'network', 'publicview', 'database', 'notifications', 'modules', 'categories', 'tags',
    'locations', 'numbers', 'vendors', 'info'];
const SECTIONS = ['sds', 'cost', 'maintenance', 'forecast', 'kits', 'ai', 'email', 'webhooks', 'api'];

export default [
    ...TABS.map(tab => ({ name: `settings-${tab}`, path: `/Settings?tab=${tab}` })),
    ...SECTIONS.map(section => ({ name: `settings-modules-${section}`, path: `/Settings?tab=modules&section=${section}` })),
    { name: 'category-items-json', path: `/Settings?handler=CategoryItemsJson&categoryId=${F.category.tools}` },
    { name: 'location-items-json', path: `/Settings?handler=LocationItemsJson&location=${encodeURIComponent(F.location)}` },
    { name: 'locations-json', path: '/Settings?handler=LocationsJson' },
    { name: 'tag-items-json', path: `/Settings?handler=TagItemsJson&tagId=${F.tag}` },
    { name: 'download-backup', path: '/Settings?handler=DownloadBackup', statusOnly: true },
];
