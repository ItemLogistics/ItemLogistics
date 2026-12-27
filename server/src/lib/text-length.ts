/**
 * The most characters of a text that a person enters and that has an index: the name of a tag, category or location, a SKU, a customer
 * number, a user name (test/postgres-index-length.test.ts has every one). PostgreSQL refuses an entry over 2,704 bytes in an index, and a character
 * takes up to 3 there; with SQLite it is the same limit. A longer one that is there already stays until somebody changes it.
 */
export const INDEXED_MAX = 600;
