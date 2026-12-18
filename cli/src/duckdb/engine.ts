import { DuckDBInstance, DuckDBConnection } from '@duckdb/node-api';

let instance: DuckDBInstance | null = null;
let connection: DuckDBConnection | null = null;

export async function getConnection(): Promise<DuckDBConnection> {
  if (connection) return connection;
  instance = await DuckDBInstance.create(':memory:');
  connection = await instance.connect();
  return connection;
}

/**
 * Close for real: dropping the references leaves the native instance (its
 * tables, buffer pool and one thread per core) alive until V8 happens to
 * finalize it, which it rarely does since the JS heap stays small. The agent
 * queries once per model_query, so that leaked ~85 MB per call until the
 * sandbox could no longer spawn a process (spawn ENOMEM).
 */
export async function closeConnection(): Promise<void> {
  connection?.closeSync();
  instance?.closeSync();
  connection = null;
  instance = null;
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
}

export async function runQuery(conn: DuckDBConnection, sql: string): Promise<QueryResult> {
  const reader = await conn.runAndReadAll(sql);
  const columns = reader.columnNames();
  const rows = reader.getRowObjects();
  return { columns, rows };
}
