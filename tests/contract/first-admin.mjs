// first-admin.mjs: creates the first admin (c-admin) on a fresh server through the first-run page /Auth/Setup, with
// fetch and no browser. Needs BASE_URL. Exits 1 if the server does not answer as a fresh server does.
import { Jar, afToken, send } from './lib/http.mjs';
import { PASSWORD, USERS } from './lib/fixtures.mjs';

const baseUrl = process.env.BASE_URL;
if (!baseUrl) {
    console.error('BASE_URL must be set');
    process.exit(2);
}
const jar = new Jar();
const page = await send(baseUrl, { path: '/Auth/Setup', jar });
const token = afToken(page.text);
if (page.status !== 200 || !token) {
    console.error(`GET /Auth/Setup: ${page.status}, token ${token ? 'found' : 'missing'}; is the database fresh?`);
    process.exit(1);
}
const res = await send(baseUrl, {
    method: 'POST', path: '/Auth/Setup', jar,
    form: {
        'Input.FirstName': 'Contract', 'Input.LastName': 'Admin', 'Input.Username': USERS.admin.username,
        'Input.Email': 'c-admin@example.test', 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD,
        __RequestVerificationToken: token,
    },
});
if (res.status !== 302) {
    console.error(`POST /Auth/Setup: ${res.status} ${res.text.slice(0, 300)}`);
    process.exit(1);
}
console.log(`first admin ${USERS.admin.username} created`);
