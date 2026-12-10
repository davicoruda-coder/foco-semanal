import type { SupabaseClient } from "@supabase/supabase-js";
import { createDefaultData } from "@/lib/demo-store";
import type {
  AppData,
  FocusTimer,
  NoteColumn,
  Reminder,
  SessionSettings,
  StickyNote,
  StudySession,
  Subject,
  ThemePref,
  WeekBlock,
} from "@/lib/types";
import { normalizeStudyDays, normalizeExclusiveDays, normalizeRotation, normalizeSidebarTimerName, normalizeSidebarTimerMinutes, normalizeRecursos, normalizeProgress, resetDailyStatusIfNeeded } from "@/lib/utils";
import { parseSubjectIcon } from "@/lib/subject-icons";

type Client = SupabaseClient;

export type SaveCloudOptions = {
  /**
   * Soft-delete de TODAS as coleções do usuário e grava o payload.
   * Só use no botão explícito “Apagar dados na nuvem”.
   */
  allowEmptyWipe?: boolean;
};

export type SoftDeleteTable =
  | "subjects"
  | "week_blocks"
  | "reminders"
  | "note_columns"
  | "sticky_notes"
  | "focus_timers"
  | "questoes_caderno"
  | "flashcards";

function normalizeFontSize(value: unknown): 0 | 1 | 2 {
  const n = typeof value === "number" ? value : Number(value);
  if (n === 1 || n === 2) return n;
  return 0;
}

function normalizeStudyMinutes(value: unknown, fallback = 25): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(999, Math.floor(n));
}

function asTheme(v: string | null | undefined): ThemePref {
  return v === "dark" || v === "auto" ? v : "light";
}

function assertOk(label: string, error: { message: string } | null) {
  if (error) {
    throw new Error(`[foco] ${label}: ${error.message}`);
  }
}

/** Conta nova / sem dados na nuvem (seguro para seed a partir do local). */
export function isCloudDataEmpty(data: AppData): boolean {
  return (
    data.subjects.length === 0 &&
    data.week_blocks.length === 0 &&
    data.reminders.length === 0 &&
    data.study_sessions.length === 0 &&
    data.sticky_notes.length === 0 &&
    data.note_columns.length === 0
  );
}

function contentFingerprint(data: AppData): string {
  return [
    data.subjects.length,
    data.week_blocks.length,
    data.reminders.length,
    data.note_columns.length,
    data.sticky_notes.length,
    data.timers.length,
  ].join(":");
}

const LIVE = { deleted_at: null as null };

export async function loadCloudData(
  supabase: Client,
  userId: string,
): Promise<{
  data: AppData;
  theme: ThemePref;
  displayName: string | null;
  dbHasWeight?: boolean;
  dbHasCycleDone?: boolean;
  dbHasProgress?: boolean;
  didDailyReset?: boolean;
  didSanitizeStatus?: boolean;
}> {
  const [
    profileRes,
    subjectsRes,
    blocksRes,
    settingsRes,
    timersRes,
    sessionsRes,
    remindersRes,
    columnsRes,
    stickiesRes,
  ] = await Promise.all([
    supabase.from("profiles").select("display_name, theme").eq("id", userId).maybeSingle(),
    supabase
      .from("subjects")
      .select("*")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .order("cycle_order"),
    supabase
      .from("week_blocks")
      .select("*")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .order("sort_order"),
    supabase.from("session_settings").select("*").eq("user_id", userId).maybeSingle(),
    supabase
      .from("focus_timers")
      .select("*")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .order("sort_order"),
    supabase
      .from("study_sessions")
      .select("*")
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .limit(100),
    supabase
      .from("reminders")
      .select("*")
      .eq("user_id", userId)
      .is("deleted_at", null),
    supabase
      .from("note_columns")
      .select("*")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .order("sort_order"),
    supabase
      .from("sticky_notes")
      .select("*")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .order("sort_order"),
  ]);

  assertOk("profiles", profileRes.error);
  assertOk("subjects", subjectsRes.error);
  assertOk("week_blocks", blocksRes.error);
  assertOk("session_settings", settingsRes.error);
  assertOk("focus_timers", timersRes.error);
  assertOk("study_sessions", sessionsRes.error);
  assertOk("reminders", remindersRes.error);
  assertOk("note_columns", columnsRes.error);
  assertOk("sticky_notes", stickiesRes.error);

  const defaults = createDefaultData();

  let didSanitizeStatus = false;
  for (const s of (subjectsRes.data ?? []) as Record<string, unknown>[]) {
    const w = typeof s.weight === "number" && s.weight >= 1 ? Math.floor(s.weight) : 1;
    const cd = typeof s.cycle_done === "number" && s.cycle_done >= 0 ? Math.floor(s.cycle_done) : 0;
    if (w > 1 && cd < w && (s.status === "ok" || s.exclusive_status === "ok")) {
      didSanitizeStatus = true;
      break;
    }
  }

  const subjectsRaw: Subject[] = (subjectsRes.data ?? []).map((s) => {
    const weight =
      typeof s.weight === "number" && s.weight >= 1
        ? Math.min(10, Math.floor(s.weight))
        : 1;
    const cycle_done =
      typeof s.cycle_done === "number" && s.cycle_done >= 0
        ? Math.floor(s.cycle_done)
        : 0;
    const rawStatus = s.status === "ok" ? "ok" : "prox";
    const rawExclusiveStatus = s.exclusive_status === "ok" ? "ok" : "prox";
    // Matéria com peso > 1 que não cumpriu todos os ciclos não pode estar Concluída
    const status = weight > 1 && cycle_done < weight ? "prox" : rawStatus;
    const exclusive_status =
      weight > 1 && cycle_done < weight ? "prox" : rawExclusiveStatus;

    return {
      id: s.id,
      name: s.name,
      status,
      notes: s.notes ?? "",
      cycle_order: s.cycle_order ?? 0,
      active: s.active ?? true,
      study_days: normalizeStudyDays(s.study_days as number[] | null | undefined),
      exclusive_days: normalizeExclusiveDays(
        s.exclusive_days as number[] | null | undefined,
      ),
      exclusive_status,
      study_minutes: normalizeStudyMinutes(s.study_minutes, 25),
      is_free: Boolean(s.is_free),
      rotation: normalizeRotation(s.rotation),
      icon: parseSubjectIcon(s.icon),
      recursos: normalizeRecursos(s.recursos),
      progress: normalizeProgress(s.progress),
      weight,
      cycle_done,
    };
  });
  const sorted: Subject[] = [...subjectsRaw]
    .sort((a, b) => {
      const byOrder = a.cycle_order - b.cycle_order;
      if (byOrder !== 0) return byOrder;
      return a.name.localeCompare(b.name, "pt-BR");
    })
    .map((s, i) => ({ ...s, cycle_order: i }));
  // Reset status on day change so subjects don't carry over "ok" from yesterday
  const { subjects, didReset: didDailyReset } = resetDailyStatusIfNeeded(sorted);

  const week_blocks: WeekBlock[] = (blocksRes.data ?? []).map((b) => ({
    id: b.id,
    day: b.day,
    label: b.label,
    type: b.type,
    sort_order: b.sort_order ?? 0,
    color: b.color ?? undefined,
  }));

  const session_settings: SessionSettings = settingsRes.data
    ? {
        focus_minutes: settingsRes.data.focus_minutes,
        break_short_minutes: settingsRes.data.break_short_minutes,
        break_long_minutes: settingsRes.data.break_long_minutes,
        sidebar_timer_name: normalizeSidebarTimerName(
          settingsRes.data.sidebar_timer_name,
        ),
        sidebar_timer_minutes: normalizeSidebarTimerMinutes(
          settingsRes.data.sidebar_timer_minutes,
        ),
      }
    : defaults.session_settings;

  const timers: FocusTimer[] = (timersRes.data ?? []).length
    ? (timersRes.data ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        minutes: t.minutes,
        accent: t.accent ?? "var(--signal)",
        sort_order: t.sort_order ?? 0,
      }))
    : defaults.timers;

  const study_sessions: StudySession[] = (sessionsRes.data ?? []).map((s) => ({
    id: s.id,
    subject_id: s.subject_id,
    subject_name: s.subject_name ?? "",
    started_at: s.started_at,
    ended_at: s.ended_at,
    duration_minutes: s.duration_minutes ?? 0,
    mode: s.mode === "unica" ? "unica" : s.mode === "intensivo" ? "intensivo" : "ciclo",
    completed: Boolean(s.completed),
  }));

  const reminders: Reminder[] = (remindersRes.data ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    notes: r.notes ?? "",
    notify_at: r.notify_at,
    remind_minutes_before: r.remind_minutes_before ?? 10,
    done_at: r.done_at,
    active: r.active ?? true,
    has_alarm: r.has_alarm ?? false,
    color: r.color ?? "#FDE68A",
    font_size: normalizeFontSize(r.font_size),
  }));

  const note_columns: NoteColumn[] = (columnsRes.data ?? []).map((c) => ({
    id: c.id,
    title: c.title,
    color: c.color ?? "#FDE68A",
    sort_order: c.sort_order ?? 0,
  }));

  const sticky_notes: StickyNote[] = (stickiesRes.data ?? []).map((n) => ({
    id: n.id,
    column_id: n.column_id,
    text: n.text ?? "",
    color: n.color ?? "#FDE047",
    sort_order: n.sort_order ?? 0,
  }));

  const firstSubject = (subjectsRes.data ?? [])[0] as
    | Record<string, unknown>
    | undefined;
  const dbHasWeight = Boolean(firstSubject && "weight" in firstSubject);
  const dbHasCycleDone = Boolean(firstSubject && "cycle_done" in firstSubject);
  const dbHasProgress = Boolean(firstSubject && "progress" in firstSubject);

  return {
    data: {
      subjects,
      week_blocks,
      reminders,
      note_columns,
      sticky_notes,
      study_sessions,
      session_settings,
      timers,
    },
    theme: asTheme(profileRes.data?.theme),
    displayName: profileRes.data?.display_name ?? null,
    dbHasWeight,
    dbHasCycleDone,
    dbHasProgress,
    didDailyReset,
    didSanitizeStatus,
  };
}

/** Soft-delete explícito por id (nunca via save geral). */
export async function softDeleteCloudRows(
  supabase: Client,
  table: SoftDeleteTable,
  userId: string,
  ids: string[],
): Promise<void> {
  const clean = ids.filter(Boolean);
  if (clean.length === 0) return;
  const { error } = await supabase
    .from(table)
    .update({ deleted_at: new Date().toISOString() })
    .eq("user_id", userId)
    .in("id", clean)
    .is("deleted_at", null);
  assertOk(`${table} soft-delete`, error);
}

async function softWipeUserTable(
  supabase: Client,
  table: SoftDeleteTable,
  userId: string,
): Promise<void> {
  const { error } = await supabase
    .from(table)
    .update({ deleted_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("deleted_at", null);
  assertOk(`${table} soft-wipe`, error);
}

/**
 * Wipe do módulo Revisão (Caderno de Erros + Flashcards).
 * Soft-delete quando a migração de soft-delete já foi aplicada;
 * senão hard delete — mesma resiliência do revisao-store.
 */
async function wipeRevisaoTables(
  supabase: Client,
  userId: string,
): Promise<void> {
  const stamp = new Date().toISOString();
  for (const table of ["questoes_caderno", "flashcards"] as const) {
    const { error } = await supabase
      .from(table)
      .update({ deleted_at: stamp })
      .eq("user_id", userId)
      .is("deleted_at", null);
    if (!error) continue;
    if (
      error.code === "PGRST204" ||
      error.code === "42703" ||
      /deleted_at/i.test(error.message ?? "")
    ) {
      const hard = await supabase.from(table).delete().eq("user_id", userId);
      assertOk(`${table} hard-wipe fallback`, hard.error);
      continue;
    }
    assertOk(`${table} soft-wipe`, error);
  }
}

function extractMissingColumn(message?: string | null): string | null {
  if (!message) return null;
  const m1 = message.match(/Could not find the '([^']+)' column/i);
  if (m1) return m1[1];
  const m2 = message.match(/column ["']?([^"'\s]+)["']? of relation/i);
  if (m2) return m2[1];
  const m3 = message.match(/Could not find the (\w+) column/i);
  if (m3) return m3[1];
  return null;
}

/** Só UPSERT — nunca apaga órfãos. Soft-delete é caminho separado. */
async function upsertCollection(
  supabase: Client,
  table: string,
  rows: Record<string, unknown>[],
  label: string,
): Promise<void> {
  if (rows.length === 0) return;
  let currentRows = rows;
  const droppedCols = new Set<string>();

  for (let attempt = 0; attempt < 5; attempt++) {
    const { error } = await supabase
      .from(table)
      .upsert(currentRows, { onConflict: "id" });

    if (!error) return;

    const isMissingColError =
      error.code === "PGRST204" ||
      error.code === "42703" ||
      error.message?.includes("schema cache") ||
      error.message?.includes("column");

    if (isMissingColError) {
      let missingCol = extractMissingColumn(error.message);
      if (!missingCol && table === "subjects") {
        const candidate = ["cycle_done", "weight", "recursos", "progress"].find(
          (c) => !droppedCols.has(c) && currentRows.some((r) => c in r),
        );
        if (candidate) missingCol = candidate;
      }

      if (missingCol && !droppedCols.has(missingCol)) {
        droppedCols.add(missingCol);
        console.warn(
          `[foco] Coluna '${missingCol}' ausente na tabela '${table}' do Supabase. Salvando sem esse campo para garantir persistência de anotações e status.`,
        );
        currentRows = currentRows.map((r) => {
          const copy = { ...r };
          delete copy[missingCol!];
          return copy;
        });
        continue;
      }
    }

    assertOk(`${label} upsert`, error);
    return;
  }
}

/**
 * Persiste o estado do usuário (UPSERT-ONLY).
 * Não remove linhas remotas que o cliente não conhece — evita wipe multi-device.
 */
export async function saveCloudData(
  supabase: Client,
  userId: string,
  data: AppData,
  theme: ThemePref,
  options: SaveCloudOptions = {},
): Promise<void> {
  const allowEmptyWipe = Boolean(options.allowEmptyWipe);

  const { error: themeError } = await supabase
    .from("profiles")
    .upsert({ id: userId, theme }, { onConflict: "id" });
  if (themeError) {
    console.warn("[foco] falha ao salvar tema na nuvem:", themeError.message);
  }

  let settingsPayload: Record<string, unknown> = {
    user_id: userId,
    focus_minutes: data.session_settings.focus_minutes,
    break_short_minutes: data.session_settings.break_short_minutes,
    break_long_minutes: data.session_settings.break_long_minutes,
    sidebar_timer_name: data.session_settings.sidebar_timer_name,
    sidebar_timer_minutes: data.session_settings.sidebar_timer_minutes,
  };
  const droppedSettingsCols = new Set<string>();
  for (let attempt = 0; attempt < 4; attempt++) {
    const { error: settingsError } = await supabase
      .from("session_settings")
      .upsert(settingsPayload);
    if (!settingsError) break;

    const isMissingColError =
      settingsError.code === "PGRST204" ||
      settingsError.code === "42703" ||
      settingsError.message?.includes("schema cache") ||
      settingsError.message?.includes("column");

    if (isMissingColError) {
      const missingCol = extractMissingColumn(settingsError.message);
      if (missingCol && !droppedSettingsCols.has(missingCol) && missingCol in settingsPayload) {
        droppedSettingsCols.add(missingCol);
        const copy = { ...settingsPayload };
        delete copy[missingCol];
        settingsPayload = copy;
        continue;
      }
    }
    assertOk("session_settings upsert", settingsError);
    break;
  }

  // Bloqueio: estado vazio nunca sobrescreve nuvem cheia (exceto wipe explícito).
  if (!allowEmptyWipe && isCloudDataEmpty(data)) {
    const remote = await loadCloudData(supabase, userId);
    if (!isCloudDataEmpty(remote.data)) {
      console.warn(
        "[foco] save vazio bloqueado — nuvem ainda tem dados:",
        contentFingerprint(remote.data),
      );
      return;
    }
  }

  if (allowEmptyWipe) {
    await softWipeUserTable(supabase, "sticky_notes", userId);
    await softWipeUserTable(supabase, "note_columns", userId);
    await softWipeUserTable(supabase, "subjects", userId);
    await softWipeUserTable(supabase, "week_blocks", userId);
    await softWipeUserTable(supabase, "reminders", userId);
    await softWipeUserTable(supabase, "focus_timers", userId);
    // Módulo Revisão: questões do Caderno + flashcards
    await wipeRevisaoTables(supabase, userId);
  }

  await upsertCollection(
    supabase,
    "subjects",
    data.subjects.map((s) => ({
      id: s.id,
      user_id: userId,
      name: s.name,
      status: s.status,
      notes: s.notes,
      cycle_order: s.cycle_order,
      active: s.active,
      study_days: normalizeStudyDays(s.study_days),
      exclusive_days: normalizeExclusiveDays(s.exclusive_days),
      exclusive_status: s.exclusive_status === "ok" ? "ok" : "prox",
      study_minutes: normalizeStudyMinutes(s.study_minutes, 25),
      is_free: Boolean(s.is_free),
      rotation: normalizeRotation(s.rotation),
      icon: parseSubjectIcon(s.icon),
      recursos: normalizeRecursos(s.recursos),
      progress: normalizeProgress(s.progress) ?? null,
      weight:
        typeof s.weight === "number" && s.weight >= 1
          ? Math.min(10, Math.floor(s.weight))
          : 1,
      cycle_done:
        typeof s.cycle_done === "number" && s.cycle_done >= 0
          ? Math.floor(s.cycle_done)
          : 0,
      ...LIVE,
    })),
    "subjects",
  );

  await upsertCollection(
    supabase,
    "week_blocks",
    data.week_blocks.map((b) => ({
      id: b.id,
      user_id: userId,
      day: b.day,
      label: b.label,
      type: b.type,
      sort_order: b.sort_order,
      color: b.color ?? null,
      ...LIVE,
    })),
    "week_blocks",
  );

  await upsertCollection(
    supabase,
    "reminders",
    data.reminders.map((r) => ({
      id: r.id,
      user_id: userId,
      title: r.title,
      notes: r.notes,
      notify_at: r.notify_at,
      remind_minutes_before: r.remind_minutes_before,
      done_at: r.done_at,
      active: r.active,
      has_alarm: r.has_alarm,
      color: r.color,
      font_size: r.font_size ?? 0,
      ...LIVE,
    })),
    "reminders",
  );

  await upsertCollection(
    supabase,
    "note_columns",
    data.note_columns.map((c) => ({
      id: c.id,
      user_id: userId,
      title: c.title,
      color: c.color,
      sort_order: c.sort_order,
      ...LIVE,
    })),
    "note_columns",
  );

  await upsertCollection(
    supabase,
    "sticky_notes",
    data.sticky_notes.map((n) => ({
      id: n.id,
      user_id: userId,
      column_id: n.column_id,
      text: n.text,
      color: n.color,
      sort_order: n.sort_order,
      ...LIVE,
    })),
    "sticky_notes",
  );

  await upsertCollection(
    supabase,
    "focus_timers",
    data.timers.map((t) => ({
      id: t.id,
      user_id: userId,
      name: t.name,
      minutes: t.minutes,
      accent: t.accent,
      sort_order: t.sort_order,
      ...LIVE,
    })),
    "focus_timers",
  );

  if (data.study_sessions.length) {
    let { error } = await supabase.from("study_sessions").upsert(
      data.study_sessions.slice(0, 100).map((s) => ({
        id: s.id,
        user_id: userId,
        subject_id: s.subject_id,
        subject_name: s.subject_name,
        started_at: s.started_at,
        ended_at: s.ended_at,
        duration_minutes: s.duration_minutes,
        mode: s.mode,
        completed: s.completed,
      })),
      { onConflict: "id" },
    );
    if (error && (error.message?.includes("study_sessions_mode_check") || error.code === "23514")) {
      const fallbackResult = await supabase.from("study_sessions").upsert(
        data.study_sessions.slice(0, 100).map((s) => ({
          id: s.id,
          user_id: userId,
          subject_id: s.subject_id,
          subject_name: s.subject_name,
          started_at: s.started_at,
          ended_at: s.ended_at,
          duration_minutes: s.duration_minutes,
          mode: s.mode === "intensivo" ? "ciclo" : s.mode,
          completed: s.completed,
        })),
        { onConflict: "id" },
      );
      error = fallbackResult.error;
    }
    assertOk("study_sessions upsert", error);
  }
}
