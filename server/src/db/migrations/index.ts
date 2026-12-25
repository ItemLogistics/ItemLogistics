// Every migration, in the order they run. An applied migration never changes (db-schema-file.test.ts pins their texts);
// a change of the tables is a new migration at the end.
import { m0001 } from './m0001-adopt.ts';
import { m0002 } from './m0002-normalize.ts';
import { m0003 } from './m0003-signin.ts';
import { m0004 } from './m0004-notify.ts';
import { m0005 } from './m0005-no-usage-id.ts';
import { m0006 } from './m0006-no-assistant.ts';
import { m0007 } from './m0007-lookup-cache.ts';
import { m0008 } from './m0008-activity-timestamp.ts';
import { m0009 } from './m0009-check-places.ts';
import { m0010 } from './m0010-no-tunnels.ts';
import { m0011 } from './m0011-item-units.ts';
import { m0012 } from './m0012-audit.ts';
import { m0013 } from './m0013-accent-color.ts';
import { m0014 } from './m0014-location-parent.ts';
import { m0015 } from './m0015-search.ts';
import { m0016 } from './m0016-installed-parts.ts';
import { m0017 } from './m0017-audit-erased.ts';
import { m0018 } from './m0018-installed-for.ts';
import type { Migration } from './types.ts';

export const MIGRATIONS: readonly Migration[] = [m0001, m0002, m0003, m0004, m0005, m0006, m0007, m0008, m0009, m0010, m0011, m0012, m0013, m0014, m0015, m0016, m0017, m0018];
