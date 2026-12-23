// Whose entries of the activity log a provider-hosted site (PROFESSIONAL_SERVICES_HOSTED=true, ignoring case, as
// HostingMode reads it) keeps to itself: those of the first admin (the admin with the lowest Id). The entries are read in
// activity/log.ts.
import { get, type Db } from '../db/sqlite.ts';
import { equalsIgnoreCase } from '../lib/dotnet-case.ts';
import { int32 } from '../stock/items.ts';

/** HostingMode.IsProfessionalServicesHosted: the variable is "true", in any case. Node inherits it from the .NET app. */
export const isHosted = (env: NodeJS.ProcessEnv = process.env): boolean => equalsIgnoreCase(env['PROFESSIONAL_SERVICES_HOSTED'] ?? '', 'true');

/** UserRepository.GetAdminAsync: the admin (Role 0) with the lowest Id, or null. */
export function firstAdmin(db: Db): number | null {
    const row = get(db, 'SELECT "u"."Id" FROM "Users" AS "u" WHERE "u"."Role" = 0 ORDER BY "u"."Id" LIMIT 1');
    return row === undefined ? null : int32(row['Id'], 'Id');
}
