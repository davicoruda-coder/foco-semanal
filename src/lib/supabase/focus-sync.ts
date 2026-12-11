import type { SupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured } from "@/lib/env";
import {
  commitFocusDisplaySnapshot,
  loadFocusLog,
  mergeFocusLogs,
  saveFocusLog,
  type FocusLog,
} from "@/lib/focus-log";

type FocusDayRow = {
  day: string;
  seconds: number;
  by_hour: number[] | null;
};

function normalizeHours(raw: number[] | null | undefined): number[] {
  return Array.from({ length: 24 }, (_, i) =>
    Math.max(0, Math.floor(Number(raw?.[i] ?? 0) || 0)),
  );
}

function rowsToLog(rows: FocusDayRow[]): FocusLog {
  const days: FocusLog["days"] = {};
  for (const row of rows) {
    const key = String(row.day).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const byHour = normalizeHours(row.by_hour);
    days[key] = {
      byHour,
      seconds: Math.max(
        0,
        Math.floor(row.seconds) || byHour.reduce((s, n) => s + n, 0),
      ),
    };
  }
  return { version: 1, days };
}

async function getAuthedClient(): Promise<{
  supabase: SupabaseClient;
  userId: string;
} | null> {
  if (!isSupabaseConfigured()) return null;
  const { createClient } = await import("@/lib/supabase/client");
  const supabase = createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { supabase, userId: data.user.id };
}

async function fetchRemoteLog(
  supabase: SupabaseClient,
  userId: string,
): Promise<FocusLog> {
  const { data, error } = await supabase
    .from("focus_days")
    .select("day, seconds, by_hour")
    .eq("user_id", userId);
  if (error) throw new Error(`[foco] focus_days: ${error.message}`);
  return rowsToLog((data ?? []) as FocusDayRow[]);
}

async function upsertLog(
  supabase: SupabaseClient,
  userId: string,
  log: FocusLog,
) {
  const rows = Object.entries(log.days).map(([day, d]) => ({
    user_id: userId,
    day,
    seconds: Math.max(0, Math.floor(d.seconds)),
    by_hour: normalizeHours(d.byHour),
    updated_at: new Date().toISOString(),
  }));
  if (!rows.length) return;
  const { error } = await supabase.from("focus_days").upsert(rows, {
    onConflict: "user_id,day",
  });
  if (error) throw new Error(`[foco] focus_days upsert: ${error.message}`);
}

/**
 * Cooldown compartilhado do sync de nuvem do focus log: alt-tab em rajada
 * dispara visibilitychange a cada volta à aba e cada consumidor
 * (FocusTodayCard, TimerRuntimeProvider, Estatísticas) re-bateria em
 * focus_days com fetch + upsert. Saves/sessões que acabaram de encerrar
 * localmente passam `immediate: true` para subir na hora.
 */
const CLOUD_SYNC_COOLDOWN_MS = 30_000;
let lastCloudSyncAt = 0;
let cloudSyncInFlight = false;

/** Opções do sync do focus log com a nuvem. */
export type SyncFocusOptions = {
  /** Bypass do cooldown: um save/sessão acabou de encerrar localmente. */
  immediate?: boolean;
};

/**
 * Mescla local + nuvem, grava no aparelho (log + snapshot Foco hoje) e envia de volta.
 * Usar ao abrir Estatísticas ou ao pausar/finalizar Sessão/Cronômetro.
 * Fora da janela de 30 s (ou com um sync em andamento) devolve o log local
 * consolidado sem tocar na rede.
 */
export async function syncFocusLogWithCloud(
  options: SyncFocusOptions = {},
): Promise<FocusLog> {
  if (
    !options.immediate &&
    (cloudSyncInFlight || Date.now() - lastCloudSyncAt < CLOUD_SYNC_COOLDOWN_MS)
  ) {
    // Rajada de visibilitychange / consumidor duplicado: fica no local.
    return commitFocusDisplaySnapshot(loadFocusLog());
  }

  cloudSyncInFlight = true;
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      const local = loadFocusLog();
      return commitFocusDisplaySnapshot(local);
    }

    const remote = await fetchRemoteLog(auth.supabase, auth.userId);
    // Sempre relê o log local após o await da rede para não sobrescrever segundos flushados enquanto a rede respondia
    const freshLocal = loadFocusLog();
    const merged = mergeFocusLogs(freshLocal, remote);
    saveFocusLog(merged);
    commitFocusDisplaySnapshot(merged);
    await upsertLog(auth.supabase, auth.userId, merged);
    // Renova a janela só no sucesso: falha de rede não bloqueia a próxima tentativa.
    lastCloudSyncAt = Date.now();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("foco-focus-log"));
    }
    return merged;
  } catch (err) {
    console.warn("[foco] sync focus_days falhou", err);
    return commitFocusDisplaySnapshot(loadFocusLog());
  } finally {
    cloudSyncInFlight = false;
  }
}

/** Apaga o histórico de foco na nuvem (após reset local). */
export async function clearFocusLogCloud(): Promise<void> {
  const auth = await getAuthedClient();
  if (!auth) return;
  const { error } = await auth.supabase
    .from("focus_days")
    .delete()
    .eq("user_id", auth.userId);
  if (error) {
    console.warn("[foco] clear focus_days falhou", error.message);
  }
}
