// What a software or a licence (#459) is called: "Debian 13", its name and its version.
import { toLowerNet, trimNet } from '../lib/dotnet-case.ts';

export const labelOf = (name: string, version: string | null): string => (version === null ? name : `${name} ${version}`);

/** A label as it is compared: the same with other spaces and in another case. */
export const folded = (label: string): string => toLowerNet(trimNet(label).replace(/\s+/g, ' '));
export const sameLabel = (a: string, b: string): boolean => folded(a) === folded(b);
