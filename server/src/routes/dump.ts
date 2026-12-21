// npm run routes: writes the route table of forwarded.ts to server/forwarded-routes.json, the file the .NET app embeds
// (#65 step 8c). Commit the file with the change of the table; test/routes-table.test.ts fails while the two differ.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { routesJson } from './forwarded.ts';

const ROUTES_FILE = fileURLToPath(new URL('../../forwarded-routes.json', import.meta.url));

writeFileSync(ROUTES_FILE, routesJson());
process.stdout.write(`written: ${ROUTES_FILE}\n`);
