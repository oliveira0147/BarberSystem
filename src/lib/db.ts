import type { Pool } from "mysql2/promise";
import { createPool } from "mysql2/promise";

type DbConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
};

function getDbConfig(): DbConfig {
  const host = process.env.DB_HOST;
  const portRaw = process.env.DB_PORT;
  const user = process.env.DB_USER;
  const password = process.env.DB_PASSWORD ?? "";
  const database = process.env.DB_NAME;

  if (!host || !user || !database) {
    throw new Error("Banco não configurado. Defina DB_HOST, DB_USER, DB_NAME.");
  }

  const port = portRaw ? Number(portRaw) : 3306;
  if (!Number.isFinite(port)) {
    throw new Error("DB_PORT inválido.");
  }

  return { host, port, user, password, database };
}

declare global {
  var __dbPool: Pool | undefined;
}

export function getDbPool(): Pool {
  if (globalThis.__dbPool) return globalThis.__dbPool;

  const config = getDbConfig();
  const pool = createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    connectionLimit: 10,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
  });

  globalThis.__dbPool = pool;
  return pool;
}
