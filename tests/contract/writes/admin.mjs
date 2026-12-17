// Phase B, last: the reset of the admin password through the local API (/api/local/reset-admin). It ends the admin's
// sign-in (a new security stamp), so nothing runs after it. The new hash is masked, so checks records that the admin
// signs in with the new password and no longer with the old one. The refusals are in cases/unsafe-admin.mjs.
import { W } from '../lib/write-fixtures.mjs';

export default [
    { name: 'reset-admin', path: '/api/local/reset-admin', identity: 'tray', json: { newPassword: W.newAdminPassword },
        verify: 'password-reset' },
];
