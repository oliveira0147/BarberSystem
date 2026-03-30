import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserBarberIdForTenant,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type PatchAppointmentBody = {
  startAt?: string;
  endAt?: string;
  status?: "scheduled" | "confirmed" | "completed" | "canceled" | "no_show";
  notes?: string | null;
  cancelReason?: string | null;
};

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; appointmentId: string }> },
) {
  const { tenantId: tenantIdRaw, appointmentId: appointmentIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const appointmentId = Number(appointmentIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(appointmentId)) return jsonError(400, "appointmentId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchAppointmentBody;
  const notes = body.notes !== undefined ? (body.notes?.trim() || null) : undefined;
  const cancelReason =
    body.cancelReason !== undefined ? (body.cancelReason?.trim() || null) : undefined;
  const status = body.status;
  const startAtStr = body.startAt;
  const endAtStr = body.endAt;

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const appt = await queryOne<
      RowDataPacket & {
        id: number;
        barber_id: number;
        status: string;
        start_at: Date;
        end_at: Date;
        cancel_reason: string | null;
      }
    >(
      conn,
      "SELECT id, barber_id, status, start_at, end_at, cancel_reason FROM appointments WHERE id = ? AND tenant_id = ? LIMIT 1",
      [appointmentId, tenantId],
    );
    if (!appt) return { ok: false as const, error: "Agendamento não encontrado." };

    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId) return { ok: false as const, error: "Barbeiro não vinculado." };
      if (Number(appt.barber_id) !== myBarberId) return { ok: false as const, error: "Sem permissão." };
    }

    const currentStatus = appt.status as
      | "scheduled"
      | "confirmed"
      | "completed"
      | "canceled"
      | "no_show";
    if (
      !["scheduled", "confirmed", "completed", "canceled", "no_show"].includes(currentStatus)
    ) {
      return { ok: false as const, error: "Status inválido do agendamento." };
    }

    const nextStatus = status ?? currentStatus;
    const hasTimeChange = Boolean(startAtStr || endAtStr);
    const hasStatusChange = status !== undefined && status !== currentStatus;

    const isFinal = (s: typeof currentStatus) =>
      s === "completed" || s === "canceled" || s === "no_show";

    if (isFinal(currentStatus) && (hasTimeChange || hasStatusChange)) {
      return { ok: false as const, error: "Agendamento finalizado não pode ser alterado." };
    }
    if (hasTimeChange && isFinal(nextStatus)) {
      return { ok: false as const, error: "Não é possível alterar horário ao finalizar/cancelar." };
    }
    if (
      cancelReason !== undefined &&
      nextStatus !== "canceled" &&
      currentStatus !== "canceled"
    ) {
      return { ok: false as const, error: "cancelReason só pode ser informado ao cancelar." };
    }
    if (hasStatusChange && status === "canceled" && !cancelReason) {
      return { ok: false as const, error: "cancelReason é obrigatório ao cancelar." };
    }

    const newStart = startAtStr ? new Date(startAtStr) : appt.start_at;
    const newEnd = endAtStr ? new Date(endAtStr) : appt.end_at;
    if (Number.isNaN(newStart.getTime()) || Number.isNaN(newEnd.getTime()) || newEnd <= newStart) {
      return { ok: false as const, error: "Período inválido." };
    }

    if (startAtStr || endAtStr) {
      const sameDay =
        newStart.getFullYear() === newEnd.getFullYear() &&
        newStart.getMonth() === newEnd.getMonth() &&
        newStart.getDate() === newEnd.getDate();
      if (!sameDay) return { ok: false as const, error: "Agendamento deve iniciar e terminar no mesmo dia." };

      const conflictCount = await queryOne<RowDataPacket & { cnt: number }>(
        conn,
        `
          SELECT COUNT(*) AS cnt
          FROM appointments
          WHERE tenant_id = ?
            AND barber_id = ?
            AND id <> ?
            AND status <> 'canceled'
            AND start_at < ?
            AND end_at > ?
        `,
        [tenantId, appt.barber_id, appointmentId, newEnd, newStart],
      );
      if ((conflictCount?.cnt ?? 0) > 0) return { ok: false as const, error: "Conflito com outro agendamento." };

      const whOk = await queryOne<RowDataPacket & { cnt: number }>(
        conn,
        `
          SELECT COUNT(*) AS cnt
          FROM barber_working_hours
          WHERE tenant_id = ?
            AND barber_id = ?
            AND weekday = WEEKDAY(?)
            AND start_time <= TIME(?)
            AND end_time >= TIME(?)
        `,
        [tenantId, appt.barber_id, newStart, newStart, newEnd],
      );
      if ((whOk?.cnt ?? 0) === 0) return { ok: false as const, error: "Fora do horário de trabalho." };

      const offCount = await queryOne<RowDataPacket & { cnt: number }>(
        conn,
        `
          SELECT COUNT(*) AS cnt
          FROM barber_time_off
          WHERE tenant_id = ?
            AND barber_id = ?
            AND end_at > ?
            AND start_at < ?
        `,
        [tenantId, appt.barber_id, newStart, newEnd],
      );
      if ((offCount?.cnt ?? 0) > 0) return { ok: false as const, error: "Barbeiro indisponível (folga/ausência)." };
    }

    await conn.execute<ResultSetHeader>(
      `
        UPDATE appointments
        SET
          start_at = COALESCE(?, start_at),
          end_at = COALESCE(?, end_at),
          status = COALESCE(?, status),
          notes = COALESCE(?, notes),
          cancel_reason = COALESCE(?, cancel_reason)
        WHERE id = ? AND tenant_id = ?
      `,
      [
        startAtStr ? new Date(startAtStr) : null,
        endAtStr ? new Date(endAtStr) : null,
        status ?? null,
        notes ?? null,
        cancelReason ?? null,
        appointmentId,
        tenantId,
      ],
    );

    return { ok: true as const };
  });

  if (!result.ok) {
    const map: Record<string, number> = {
      "Sessão inválida.": 401,
      "Sem permissão.": 403,
      "Barbeiro não vinculado.": 403,
      "Agendamento não encontrado.": 404,
      "Status inválido do agendamento.": 409,
      "Agendamento finalizado não pode ser alterado.": 409,
      "Não é possível alterar horário ao finalizar/cancelar.": 409,
      "cancelReason só pode ser informado ao cancelar.": 400,
      "cancelReason é obrigatório ao cancelar.": 400,
      "Período inválido.": 400,
      "Agendamento deve iniciar e terminar no mesmo dia.": 400,
      "Conflito com outro agendamento.": 409,
      "Fora do horário de trabalho.": 409,
      "Barbeiro indisponível (folga/ausência).": 409,
    };
    const status = map[result.error] ?? 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ appointment: { id: appointmentId } });
}
