import type { AppData } from "./types";
import { normalizeRotation, normalizeExclusiveDays, normalizeSidebarTimerName, normalizeSidebarTimerMinutes, normalizeRecursos, normalizeProgress, resetDailyStatusIfNeeded } from "./utils";
import { parseSubjectIcon } from "./subject-icons";

function id(_prefix: string) {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${_prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createDefaultData(): AppData {
  return {
    subjects: [],
    week_blocks: [],
    reminders: [],
    note_columns: [],
    sticky_notes: [],
    study_sessions: [],
    session_settings: {
      focus_minutes: 40,
      break_short_minutes: 5,
      break_long_minutes: 20,
      sidebar_timer_name: "Temporizador",
      sidebar_timer_minutes: 40,
    },
    timers: [
      {
        id: id("tmr"),
        name: "Bloco",
        minutes: 40,
        accent: "var(--signal)",
        sort_order: 0,
      },
      {
        id: id("tmr"),
        name: "Estudo",
        minutes: 10,
        accent: "var(--accent-2)",
        sort_order: 1,
      },
    ],
  };
}

const STORAGE_KEY = "foco_semanal_data_v1";
const AUTH_KEY = "foco_semanal_demo_user";
const GUEST_KEY = "foco_semanal_guest";
/** Após magic link, sobe os dados locais para a nuvem uma vez. */
export const MIGRATE_LOCAL_KEY = "foco_semanal_migrate_local";

export function isGuestMode() {
  if (typeof window === "undefined") return false;
  return localStorage.getItem(GUEST_KEY) === "1";
}

export function setGuestMode(enabled: boolean) {
  if (typeof window === "undefined") return;
  if (enabled) localStorage.setItem(GUEST_KEY, "1");
  else localStorage.removeItem(GUEST_KEY);
}

export function markMigrateLocalOnNextCloudLogin() {
  if (typeof window === "undefined") return;
  localStorage.setItem(MIGRATE_LOCAL_KEY, "1");
}

export function consumeMigrateLocalFlag(): boolean {
  if (typeof window === "undefined") return false;
  const on = localStorage.getItem(MIGRATE_LOCAL_KEY) === "1";
  if (on) localStorage.removeItem(MIGRATE_LOCAL_KEY);
  return on;
}

export function loadDemoData(): AppData {
  if (typeof window === "undefined") return createDefaultData();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const data = createDefaultData();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return data;
    }
    const data = JSON.parse(raw) as AppData;
    // Migra status antigo "aguard" → "prox"; study_days ausente = todos os dias;
    // reindexa cycle_order para corrigir duplicatas legadas.
    const subjectsRaw = (data.subjects ?? []).map((s) => {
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
      const status = weight > 1 && cycle_done < weight ? "prox" : rawStatus;
      const exclusive_status =
        weight > 1 && cycle_done < weight ? "prox" : rawExclusiveStatus;

      return {
        ...s,
        status: status as typeof s.status,
        study_days: Array.isArray(s.study_days)
          ? s.study_days.filter((d): d is number => typeof d === "number")
          : null,
        exclusive_days: normalizeExclusiveDays(
          Array.isArray(s.exclusive_days)
            ? s.exclusive_days.filter((d): d is number => typeof d === "number")
            : null,
        ),
        exclusive_status: exclusive_status as typeof s.status,
        study_minutes:
          typeof s.study_minutes === "number" && s.study_minutes >= 1
            ? Math.min(999, Math.floor(s.study_minutes))
            : 25,
        is_free: Boolean(s.is_free),
        rotation: normalizeRotation(s.rotation),
        icon: parseSubjectIcon(s.icon),
        recursos: normalizeRecursos(s.recursos),
        weight,
        cycle_done,
        progress: normalizeProgress(s.progress),
      };
    });
    const sorted = [...subjectsRaw]
      .sort((a, b) => {
        const byOrder = (a.cycle_order ?? 0) - (b.cycle_order ?? 0);
        if (byOrder !== 0) return byOrder;
        return String(a.name).localeCompare(String(b.name), "pt-BR");
      })
      .map((s, i) => ({ ...s, cycle_order: i }));
    // Reset status on day change so subjects don't carry over "ok" from yesterday
    const { subjects: resetted } = resetDailyStatusIfNeeded(sorted);
    data.subjects = resetted;
    const colors = ["#FDE68A", "#A7F3D0", "#FBCFE8", "#BFDBFE", "#FECACA"];
    data.reminders = (data.reminders ?? []).map((r, i) => ({
      ...r,
      has_alarm: r.has_alarm ?? true,
      color: r.color ?? colors[i % colors.length],
      font_size:
        r.font_size === 1 || r.font_size === 2 ? r.font_size : 0,
    }));
    if (!data.timers?.length) {
      const s = data.session_settings ?? {
        focus_minutes: 40,
        break_short_minutes: 5,
        break_long_minutes: 20,
        sidebar_timer_name: "Temporizador",
        sidebar_timer_minutes: 40,
      };
      data.timers = [
        {
          id: id("tmr"),
          name: "Bloco",
          minutes: s.focus_minutes ?? 40,
          accent: "var(--signal)",
          sort_order: 0,
        },
        {
          id: id("tmr"),
          name: "Estudo",
          minutes: s.break_long_minutes ?? 10,
          accent: "var(--accent-2)",
          sort_order: 1,
        },
      ];
    }
    data.session_settings = {
      focus_minutes: data.session_settings?.focus_minutes ?? 40,
      break_short_minutes: data.session_settings?.break_short_minutes ?? 5,
      break_long_minutes: data.session_settings?.break_long_minutes ?? 20,
      sidebar_timer_name: normalizeSidebarTimerName(
        data.session_settings?.sidebar_timer_name,
      ),
      sidebar_timer_minutes: normalizeSidebarTimerMinutes(
        data.session_settings?.sidebar_timer_minutes,
      ),
    };
    const main = (data.timers ?? []).find((t) => t.sort_order === 0);
    if (main?.name === "Sessão") {
      data.timers = data.timers.map((t) =>
        t.sort_order === 0 ? { ...t, name: "Bloco" } : t,
      );
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    }
    return data;
  } catch {
    return createDefaultData();
  }
}

/**
 * Grava o espelho local do dataset. `serialized` aceita a string já pronta de
 * JSON.stringify(data) para quem grava os dois destinos de uma vez — ver
 * persistLocalSnapshot em local-recovery.
 */
export function saveDemoData(data: AppData, serialized?: string) {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, serialized ?? JSON.stringify(data));
}

export function getDemoUser(): { id: string; email: string; name: string } | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(AUTH_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setDemoUser(user: { id: string; email: string; name: string } | null) {
  if (typeof window === "undefined") return;
  if (!user) localStorage.removeItem(AUTH_KEY);
  else localStorage.setItem(AUTH_KEY, JSON.stringify(user));
}

export function newId(prefix: string) {
  return id(prefix);
}
