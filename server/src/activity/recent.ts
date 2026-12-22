// The newest rows of the activity log (#65 step 8g, read only), as ActivityLogRepository.GetRecentAsync and
// ReportService read them for the dashboard: the newest `count` by Timestamp, then, on a provider-hosted site
// (PROFESSIONAL_SERVICES_HOSTED=true, ignoring case, as HostingMode reads it), without the rows of the first admin
// (the admin with the lowest Id), so fewer can show. The activity report reads its rows in activity/log.ts.
import { all, get, int, type Db } from '../db/sqlite.ts';
import { equalsIgnoreCase } from '../lib/dotnet-case.ts';
import { int32 } from '../stock/items.ts';

export interface ActivityRow {
    readonly id: number;
    readonly username: string;
    readonly details: string | null;
    /** The Timestamp column as stored (EF's text) */
    readonly timestamp: string;
}

/** HostingMode.IsProfessionalServicesHosted: the variable is "true", in any case. Node inherits it from the .NET app. */
export const isHosted = (env: NodeJS.ProcessEnv = process.env): boolean => equalsIgnoreCase(env['PROFESSIONAL_SERVICES_HOSTED'] ?? '', 'true');

/** UserRepository.GetAdminAsync: the admin (Role 0) with the lowest Id, or null. */
export function firstAdmin(db: Db): number | null {
    const row = get(db, 'SELECT "u"."Id" FROM "Users" AS "u" WHERE "u"."Role" = 0 ORDER BY "u"."Id" LIMIT 1');
    return row === undefined ? null : int32(row['Id'], 'Id');
}

export function recentActivity(db: Db, count: number, hosted: boolean): ActivityRow[] {
    const hidden = hosted ? firstAdmin(db) : null;
    return all(db, `SELECT "a"."Id", "a"."UserId", "a"."Username", "a"."Details", "a"."Timestamp" FROM "ActivityLogs" AS "a"
        ORDER BY "a"."Timestamp" DESC LIMIT ?`, int(count))
        .filter((r) => hidden === null || r['UserId'] === null || int32(r['UserId'], 'UserId') !== hidden)
        .map((r) => ({
            id: int32(r['Id'], 'Id'), username: String(r['Username']),
            details: r['Details'] === null ? null : String(r['Details']), timestamp: String(r['Timestamp']),
        }));
}
