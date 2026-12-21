import assert from "node:assert/strict";
import { getTableColumns, getTableName } from "drizzle-orm";
import postgres from "postgres";
import { payments, publishers, resources, verifications } from "../src/db/schema.js";

const databaseUrl = process.env.DATABASE_URL;
assert(databaseUrl, "DATABASE_URL must point to a migrated test database");

const sql = postgres(databaseUrl, { max: 1 });
try {
  const columns = await sql<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
  `;
  for (const table of [publishers, resources, verifications, payments]) {
    const name = getTableName(table);
    const actual = columns.filter((column) => column.table_name === name).map((column) => column.column_name);
    const expected = Object.values(getTableColumns(table)).map((column) => column.name);
    assert.deepEqual(actual.sort(), expected.sort(), `Migrated columns in ${name}`);
  }
} finally {
  await sql.end();
}
