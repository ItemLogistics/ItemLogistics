// What db.mjs changes in the statements of the browser tests for PostgreSQL (#50).

/** What makes a row a double one, for the tables the tests write with "insert or replace". */
const KEYS = { AppSettings: 'Key', ItemCosts: 'InventoryItemId' };
const quoted = names => names.map(name => `"${name}"`).join(', ');
/** "insert or replace into T (A, B) values (...)" with ON CONFLICT; any other statement as it is. */
export function orReplace(sql) {
  const [, table, list] = /^\s*insert or replace into\s+(\w+)\s*\(([^)]*)\)/i.exec(sql) ?? [], key = KEYS[table];
  if (table === undefined) return sql;
  if (key === undefined) throw new Error(`db.mjs has no key for ${table}: ${sql}`);
  const others = list.split(',').map(name => name.trim()).filter(name => name !== key);
  return `${sql.replace(/insert or replace/i, 'INSERT').replace(/[;\s]+$/, '')} ON CONFLICT ("${key}") DO UPDATE SET ${others.map(name => `${quoted([name])} = excluded.${quoted([name])}`).join(', ')}`;
}

/** a like 'x%' with lower() around both sides. */
export const likeBoth = sql => sql.replace(/([\w.]+) (not )?like ('[^']*'|\?)/gi, (_, column, not = '', value) => `lower(${column}) ${not}LIKE lower(${value})`);
