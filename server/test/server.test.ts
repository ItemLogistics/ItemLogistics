// The server from its TypeScript sources, run by Node's type stripping as in development.
import { fileURLToPath } from 'node:url';
import { serverTests } from './server-suite.ts';

serverTests(fileURLToPath(new URL('../src/main.ts', import.meta.url)));
