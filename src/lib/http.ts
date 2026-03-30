import { NextResponse } from "next/server";

export function jsonError(
  status: number,
  message: string,
  details?: Record<string, unknown>,
) {
  return NextResponse.json(
    { ok: false, error: message, ...(details ? { details } : {}) },
    { status },
  );
}

export function jsonOk(data: Record<string, unknown>, status = 200) {
  return NextResponse.json({ ok: true, ...data }, { status });
}

