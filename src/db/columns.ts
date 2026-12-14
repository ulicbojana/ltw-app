/**
 * Compile-time link between Kysely table types and the column lists that tests compare with
 * the migrated database. If a column is added to a type but not to the list (or the other
 * way round), `npm run typecheck` fails; if the SQL differs from the list, the tests fail.
 */

export type ColumnsOf<DB> = { [T in keyof DB]: readonly (keyof DB[T] & string)[] };

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** `true` only when every table lists exactly the columns of its type. */
export type ColumnsComplete<DB, C extends ColumnsOf<DB>> = {
  [T in keyof DB]: Same<C[T][number], keyof DB[T] & string>;
}[keyof DB] extends true
  ? true
  : false;
