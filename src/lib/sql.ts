import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getDbPool } from "@/lib/db";

export type SqlConnection = PoolConnection;

export async function withTransaction<T>(
  fn: (conn: SqlConnection) => Promise<T>,
): Promise<T> {
  const pool = getDbPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (error) {
    try {
      await conn.rollback();
    } catch {
    }
    throw error;
  } finally {
    conn.release();
  }
}

export async function queryOne<T extends RowDataPacket>(
  conn: SqlConnection,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const [rows] = await conn.query<T[]>(sql, params);
  return rows[0] ?? null;
}

export async function queryMany<T extends RowDataPacket>(
  conn: SqlConnection,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const [rows] = await conn.query<T[]>(sql, params);
  return rows;
}
