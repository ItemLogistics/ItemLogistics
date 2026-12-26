// Lists bound as one JSON text, so that any number of values fits: the right side of IN for both databases (#50).
// PostgreSQL gives the values of a list as text, so Ids need their type; for SQLite the type changes nothing.

/** The Ids of a list; param: where its JSON text is bound, as '?' or '?2'. */
export const idsIn = (param = '?'): string => `(SELECT CAST("value" AS BIGINT) FROM json_each(${param}))`;

/** The same for a list of texts. */
export const textsIn = (param = '?'): string => `(SELECT "value" FROM json_each(${param}))`;
