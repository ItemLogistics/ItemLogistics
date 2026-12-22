// The main pages behind sign-in and the open pages without data: the dashboard, the inventory and client lists (also
// filtered and with an item opened), the Terminal, the user guide frame, the public view and the error and offline
// pages. The Settings and Reports pages have their own areas.
import { FIXTURES as F } from '../lib/fixtures.mjs';

export default [
    { name: 'dashboard', path: '/' },
    { name: 'inventory', path: '/Inventory' },
    { name: 'inventory-search', path: '/Inventory?q=cable' },
    { name: 'inventory-category', path: `/Inventory?category=${F.category.tools}` },
    { name: 'inventory-open', path: `/Inventory?open=${F.item.tester}` },
    // The old edit page only redirects to the list with the item opened.
    { name: 'inventory-edit', path: `/Inventory/Edit?id=${F.item.tester}` },
    { name: 'clients', path: '/Clients' },
    { name: 'clients-search', path: '/Clients?q=ada' },
    { name: 'terminal', path: '/Terminal' },
    { name: 'user-guide', path: '/UserGuide' },
    { name: 'account', path: '/Account' },
    { name: 'public', path: '/Public' },
    { name: 'error', path: '/Error' },
    { name: 'offline', path: '/Offline' },
];
