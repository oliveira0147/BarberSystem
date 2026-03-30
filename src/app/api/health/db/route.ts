import { NextResponse } from "next/server";
import { getDbPool } from "@/lib/db";
import type { RowDataPacket } from "mysql2";

export const runtime = "nodejs";

export async function GET() {
  try {
    const pool = getDbPool();

    type VersionRow = RowDataPacket & { v: string };
    const [rows] = await pool.query<VersionRow[]>("SELECT VERSION() as v");

    return NextResponse.json({
      ok: true,
      mysqlVersion: rows[0]?.v ?? null,
      time: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro desconhecido";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
