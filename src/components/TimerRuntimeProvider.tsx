"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useApp } from "@/components/AppProvider";
import { ensureNotificationPermission, notify, playAlarmTone } from "@/lib/audio";
import {
  heartbeatIsStale,
  patchInterruptNames,
  readHeartbeat,
  recoverStaleClocks,
  writeHeartbeat,
} from "@/lib/clock-interrupt";
import { addFocusSeconds, commitFocusDisplaySnapshot } from "@/lib/focus-log";
import { readPersistedStudyFlow } from "@/lib/study-flow-persist";
import { syncFocusLogWithCloud } from "@/lib/supabase/focus-sync";
import { emitSubjectComplete, emitCycleComplete } from "@/lib/study-flow-events";
import {
  cycleSubjectsOnDay,
  nextCycleSubjectId,
  normalizeSidebarTimerMinutes,
  subjectUsesStopwatch,
  todayIndex,
} from "@/lib/utils";
import {
  getTabId,
  broadcastTabMessage,
  subscribeTabMessages,
  isCurrentTabLeader,
  claimLeadership,
  renewLeadership,
  releaseLeadership,
  claimTimerCompletion,
  readLeaderRecord,
  type TabSyncMessage,
} from "@/lib/tab-sync";

function usesStopwatchToday(
  sub: { id: string; is_free: boolean; exclusive_days: number[] | null },
  all: Parameters<typeof subjectUsesStopwatch>[2],
) {
  return subjectUsesStopwatch(sub, todayIndex(), all);
}

export type TimerRuntime = {
  secondsLeft: number;
  running: boolean;
  /** Timestamp (ms) em que chega a zero, se estiver rodando */
  endsAt: number | null;
  startedAt: string | null;
  /** Ajuda a remarcar o estado se o id do timer mudar (local → nuvem). */
  sortOrder?: number;
  /** Indica se esta execução é uma extensão de tempo extra (+2m, +5m, etc.) */
  isExtension?: boolean;
  /** Minutos extras que foram adicionados para esta extensão */
  extensionMinutes?: number;
  /** Minutos customizados para a sessão (ex: Modo Intensivo com tempo personalizado) */
  customMinutes?: number;
};

type FlashKind = "play" | "pause";

export type ClockMode = "timers" | "stopwatch";

export type StopwatchState = {
  running: boolean;
  /** início do segmento atual (ms), se rodando */
  segmentStartedAt: number | null;
  /** tempo acumulado em ms (pausas) */
  accumulatedMs: number;
};

export type ActiveTimerInfo = {
  id: string;
  name: string;
  type: "timer" | "stopwatch";
};

export type RequestPlayParams = {
  targetId?: string;
  targetName: string;
  onPlay: () => void;
};

type TimerRuntimeContextValue = {
  mode: ClockMode;
  setMode: (mode: ClockMode) => void;
  runtime: Record<string, TimerRuntime>;
  flash: { id: string; kind: FlashKind; key: number } | null;
  toggleTimer: (id: string) => void;
  resetTimer: (id: string) => void;
  secondsFor: (id: string) => number;
  /** Chave de runtime: `sub:{subjectId}` */
  subjectTimerKey: (subjectId: string) => string;
  toggleSubjectTimer: (subjectId: string) => void;
  resetSubjectTimer: (subjectId: string, overrideMinutes?: number) => void;
  /** Adiciona tempo extra (em segundos) e coloca o timer da matéria para rodar. */
  addSubjectTimerSeconds: (subjectId: string, seconds: number) => void;
  secondsForSubject: (subjectId: string) => number;
  /** Cronômetros das matérias Livre (sobe o tempo). */
  subjectStopwatches: Record<string, StopwatchState>;
  stopwatch: StopwatchState;
  stopwatchSeconds: number;
  toggleStopwatch: () => void;
  resetStopwatch: () => void;
  toggleSidebarTimer: () => void;
  resetSidebarTimer: () => void;
  secondsForSidebar: number;
  sidebarTimerName: string;
  sidebarTimerMinutes: number;
  /** Relógios já lidos do aparelho. */
  clocksReady: boolean;
  getActiveRunningTimer: (excludeId?: string) => ActiveTimerInfo | null;
  requestPlay: (params: RequestPlayParams) => void;
};

const STORAGE_KEY = "foco_semanal_timer_runtime_v1";
const MODE_KEY = "foco_semanal_clock_mode";
const STOPWATCH_KEY = "foco_semanal_stopwatch_v1";
/** Cronômetros por matéria Livre (sobe o tempo). */
const SUBJECT_SW_KEY = "foco_semanal_subject_stopwatch_v1";
/** Backup no aparelho enquanto roda — a tela usa o relógio, não este intervalo. */
const PERSIST_MS = 5000;
export const SUBJECT_TIMER_PREFIX = "sub:";
/** Temporizador da lateral (Hoje) — countdown que não mexe no ciclo. */
export const SIDEBAR_TIMER_ID = "sidebar";

export function subjectTimerKey(subjectId: string) {
  return `${SUBJECT_TIMER_PREFIX}${subjectId}`;
}

function isSubjectTimerKey(id: string) {
  return id.startsWith(SUBJECT_TIMER_PREFIX);
}

function subjectIdFromKey(key: string) {
  return key.slice(SUBJECT_TIMER_PREFIX.length);
}

const DEFAULT_STOPWATCH: StopwatchState = {
  running: false,
  segmentStartedAt: null,
  accumulatedMs: 0,
};

const TimerRuntimeContext = createContext<TimerRuntimeContextValue | null>(null);

function readJson(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(key) ?? sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeJson(key: string, value: string) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, value);
    sessionStorage.removeItem(key);
  } catch {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  }
}

function readStored(): Record<string, TimerRuntime> {
  try {
    const raw = readJson(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, TimerRuntime>;
  } catch {
    return {};
  }
}

function readCreditedCountdowns(): Record<string, number> {
  try {
    const raw = readJson("foco_credited_countdowns_v1");
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {};
  }
}

function readCreditedStopwatches(): Record<string, number> {
  try {
    const raw = readJson("foco_credited_stopwatches_v1");
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {};
  }
}

function writeCreditedRefs(
  countdowns: Record<string, number>,
  stopwatches: Record<string, number>,
) {
  writeJson("foco_credited_countdowns_v1", JSON.stringify(countdowns));
  writeJson("foco_credited_stopwatches_v1", JSON.stringify(stopwatches));
}

function writeStored(runtime: Record<string, TimerRuntime>) {
  writeJson(STORAGE_KEY, JSON.stringify(runtime));
}

function readStopwatch(): StopwatchState {
  try {
    const raw = readJson(STOPWATCH_KEY);
    if (!raw) return DEFAULT_STOPWATCH;
    return { ...DEFAULT_STOPWATCH, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_STOPWATCH;
  }
}

function writeStopwatch(state: StopwatchState) {
  writeJson(STOPWATCH_KEY, JSON.stringify(state));
}

function readSubjectStopwatches(): Record<string, StopwatchState> {
  try {
    const raw = readJson(SUBJECT_SW_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<StopwatchState>>;
    const next: Record<string, StopwatchState> = {};
    for (const [id, s] of Object.entries(parsed ?? {})) {
      next[id] = { ...DEFAULT_STOPWATCH, ...s };
    }
    return next;
  } catch {
    return {};
  }
}

function writeSubjectStopwatches(map: Record<string, StopwatchState>) {
  writeJson(SUBJECT_SW_KEY, JSON.stringify(map));
}

function pauseStopwatchState(s: StopwatchState): StopwatchState {
  if (!s.running) return s;
  return {
    running: false,
    segmentStartedAt: null,
    accumulatedMs: liveStopwatchMs(s),
  };
}

function liveStopwatchMs(s: StopwatchState): number {
  if (s.running && s.segmentStartedAt) {
    return s.accumulatedMs + (Date.now() - s.segmentStartedAt);
  }
  return s.accumulatedMs;
}

function liveSeconds(r: TimerRuntime | undefined, fallbackMinutes: number): number {
  if (!r) return Math.max(1, fallbackMinutes) * 60;
  if (r.running && r.endsAt) {
    return Math.max(0, Math.ceil((r.endsAt - Date.now()) / 1000));
  }
  return Math.max(0, r.secondsLeft);
}

function preserveTimerMeta(
  r: TimerRuntime | undefined,
): Pick<TimerRuntime, "customMinutes" | "isExtension" | "extensionMinutes"> {
  if (!r) return {};
  return {
    ...(typeof r.customMinutes === "number" ? { customMinutes: r.customMinutes } : {}),
    ...(r.isExtension ? { isExtension: true, extensionMinutes: r.extensionMinutes } : {}),
  };
}

function sameRuntime(
  a: Record<string, TimerRuntime>,
  b: Record<string, TimerRuntime>,
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    const x = a[key];
    const y = b[key];
    if (!y) return false;
    if (
      x.secondsLeft !== y.secondsLeft ||
      x.running !== y.running ||
      x.endsAt !== y.endsAt ||
      x.startedAt !== y.startedAt ||
      x.customMinutes !== y.customMinutes ||
      x.isExtension !== y.isExtension ||
      x.extensionMinutes !== y.extensionMinutes
    ) {
      return false;
    }
  }
  return true;
}

export function TimerRuntimeProvider({ children }: { children: ReactNode }) {
  const { data, addStudySession, setSubjectStatus, ready: appReady } = useApp();
  const timers = data.timers ?? [];
  const subjects = data.subjects ?? [];
  const sidebarTimerName =
    data.session_settings?.sidebar_timer_name?.trim() || "Temporizador";
  const sidebarTimerMinutes = normalizeSidebarTimerMinutes(
    data.session_settings?.sidebar_timer_minutes,
  );
  const [runtime, setRuntime] = useState<Record<string, TimerRuntime>>({});
  const [stopwatch, setStopwatch] = useState<StopwatchState>(DEFAULT_STOPWATCH);
  const [subjectStopwatches, setSubjectStopwatches] = useState<
    Record<string, StopwatchState>
  >({});
  const [mode, setModeState] = useState<ClockMode>("timers");
  const [ready, setReady] = useState(false);
  const [flash, setFlash] = useState<{
    id: string;
    kind: FlashKind;
    key: number;
  } | null>(null);
  const flashTimer = useRef<number | null>(null);
  const doneRef = useRef<Record<string, boolean>>({});
  const runtimeRef = useRef(runtime);
  const stopwatchRef = useRef(stopwatch);
  const subjectStopwatchesRef = useRef(subjectStopwatches);
  const setSubjectStatusRef = useRef(setSubjectStatus);
  const addStudySessionRef = useRef(addStudySession);
  const subjectsRef = useRef(subjects);
  /** Matérias pausadas junto com sessão/cronômetro — retomam no play. */
  const linkedPausedSubjectsRef = useRef<string[]>([]);
  const prevSubjectMinutesRef = useRef<Record<string, number>>({});
  const [, setTick] = useState(0);
  const tabIdRef = useRef<string>("");
  const isLeaderRef = useRef<boolean>(false);
  const [, setLeaderTick] = useState(0);

  runtimeRef.current = runtime;
  stopwatchRef.current = stopwatch;
  subjectStopwatchesRef.current = subjectStopwatches;
  setSubjectStatusRef.current = setSubjectStatus;
  addStudySessionRef.current = addStudySession;
  subjectsRef.current = subjects;

  const broadcastTimerState = useCallback(
    (
      nextRuntime?: Record<string, TimerRuntime>,
      nextSw?: StopwatchState,
      nextSubSw?: Record<string, StopwatchState>,
      nextMode?: ClockMode,
    ) => {
      broadcastTabMessage({
        type: "TIMER_STATE_SYNC",
        senderId: tabIdRef.current,
        runtime: nextRuntime ?? runtimeRef.current,
        stopwatch: nextSw ?? stopwatchRef.current,
        subjectStopwatches: nextSubSw ?? subjectStopwatchesRef.current,
        mode: nextMode,
        timestamp: Date.now(),
      });
    },
    [],
  );

  // Coordenação de liderança entre abas: a aba ativa/em primeiro plano coordena o foco
  useEffect(() => {
    tabIdRef.current = getTabId();

    const leader = readLeaderRecord();
    if (!leader || leader.expiresAt < Date.now()) {
      claimLeadership();
      isLeaderRef.current = true;
    } else {
      isLeaderRef.current = leader.tabId === tabIdRef.current;
      if (document.visibilityState === "visible") {
        claimLeadership();
        isLeaderRef.current = true;
      }
    }
    setLeaderTick((n) => n + 1);

    const intervalId = window.setInterval(() => {
      if (isLeaderRef.current) {
        renewLeadership();
      } else {
        const curLeader = readLeaderRecord();
        const now = Date.now();
        if (!curLeader || now > curLeader.expiresAt) {
          claimLeadership();
          isLeaderRef.current = true;
          setLeaderTick((n) => n + 1);
        }
      }
    }, 1200);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        claimLeadership();
        isLeaderRef.current = true;
        setLeaderTick((n) => n + 1);
      }
    };

    const onUnload = () => {
      if (isLeaderRef.current) {
        releaseLeadership();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onUnload);
    window.addEventListener("beforeunload", onUnload);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onUnload);
      window.removeEventListener("beforeunload", onUnload);
      if (isLeaderRef.current) {
        releaseLeadership();
      }
    };
  }, []);

  // Escuta mensagens de outras abas e evento de storage
  useEffect(() => {
    const unsubscribe = subscribeTabMessages((msg: TabSyncMessage) => {
      if (msg.senderId === tabIdRef.current) return;

      if (msg.type === "TIMER_STATE_SYNC") {
        if (msg.runtime) {
          runtimeRef.current = msg.runtime;
          setRuntime(msg.runtime);
        }
        if (msg.stopwatch) {
          stopwatchRef.current = msg.stopwatch;
          setStopwatch(msg.stopwatch);
        }
        if (msg.subjectStopwatches) {
          subjectStopwatchesRef.current = msg.subjectStopwatches;
          setSubjectStopwatches(msg.subjectStopwatches);
        }
        if (msg.mode) {
          setModeState(msg.mode);
        }
      } else if (msg.type === "TIMER_COMPLETED") {
        doneRef.current[msg.timerKey] = true;
      } else if (msg.type === "SUBJECT_COMPLETE") {
        emitSubjectComplete(msg.subjectId);
      } else if (msg.type === "CYCLE_COMPLETE") {
        emitCycleComplete(msg.round);
      } else if (msg.type === "FOCUS_CREDIT_SYNC") {
        focusCreditedCountdownRef.current = {
          ...focusCreditedCountdownRef.current,
          ...msg.countdowns,
        };
        focusCreditedStopwatchRef.current = {
          ...focusCreditedStopwatchRef.current,
          ...msg.stopwatches,
        };
      } else if (msg.type === "LEADER_CLAIM") {
        if (msg.tabId !== tabIdRef.current) {
          isLeaderRef.current = false;
          setLeaderTick((n) => n + 1);
        }
      } else if (msg.type === "LEADER_RELEASE") {
        if (msg.tabId !== tabIdRef.current) {
          claimLeadership();
          isLeaderRef.current = true;
          setLeaderTick((n) => n + 1);
        }
      }
    });

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (!sameRuntime(runtimeRef.current, parsed)) {
            runtimeRef.current = parsed;
            setRuntime(parsed);
          }
        } catch {}
      } else if (e.key === STOPWATCH_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          stopwatchRef.current = parsed;
          setStopwatch(parsed);
        } catch {}
      } else if (e.key === SUBJECT_SW_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          subjectStopwatchesRef.current = parsed;
          setSubjectStopwatches(parsed);
        } catch {}
      } else if (e.key === MODE_KEY && e.newValue) {
        if (e.newValue === "timers" || e.newValue === "stopwatch") {
          setModeState(e.newValue);
        }
      }
    };

    window.addEventListener("storage", onStorage);

    return () => {
      unsubscribe();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const persistClocks = useCallback(() => {
    if (!isLeaderRef.current) return;
    writeStored(runtimeRef.current);
    writeStopwatch(stopwatchRef.current);
    writeSubjectStopwatches(subjectStopwatchesRef.current);
    const clocks = runtimeRef.current;
    const sw = stopwatchRef.current;
    const anySubjectSw = Object.values(subjectStopwatchesRef.current).some(
      (s) => s.running,
    );
    if (
      sw.running ||
      anySubjectSw ||
      Object.values(clocks).some((r) => r.running)
    ) {
      writeHeartbeat();
    }
  }, []);

  useEffect(() => {
    const recovered = recoverStaleClocks(readStored(), readStopwatch());
    if (recovered.changed) {
      writeStored(recovered.runtime);
      writeStopwatch(recovered.stopwatch);
    }
    setRuntime(recovered.runtime);
    setStopwatch(recovered.stopwatch);

    let subjectSw = readSubjectStopwatches();
    if (heartbeatIsStale(readHeartbeat())) {
      const beat = readHeartbeat();
      let changed = false;
      const next: Record<string, StopwatchState> = {};
      for (const [id, s] of Object.entries(subjectSw)) {
        if (!s.running || !s.segmentStartedAt) {
          next[id] = s;
          continue;
        }
        changed = true;
        const delta = Math.max(0, beat - s.segmentStartedAt);
        next[id] = {
          running: false,
          segmentStartedAt: null,
          accumulatedMs: Math.max(0, s.accumulatedMs + delta),
        };
      }
      if (changed) {
        subjectSw = next;
        writeSubjectStopwatches(next);
      }
    }
    setSubjectStopwatches(subjectSw);

    const storedMode = readJson(MODE_KEY);
    if (storedMode === "timers" || storedMode === "stopwatch") {
      setModeState(storedMode);
    }
    setReady(true);
    void ensureNotificationPermission();
  }, []);

  useEffect(() => {
    if (!appReady || timers.length === 0) return;
    patchInterruptNames(
      timers.map((t) => ({ id: t.id, name: t.name, sort_order: t.sort_order })),
    );
  }, [appReady, timers]);

  const setMode = useCallback((next: ClockMode) => {
    setModeState(next);
    writeJson(MODE_KEY, next);
    broadcastTimerState(undefined, undefined, undefined, next);
  }, [broadcastTimerState]);

  // Alinha runtime às definições só depois da conta/dados prontos (evita wipe por IDs temporários).
  useEffect(() => {
    if (!ready || !appReady) return;
    if (timers.length === 0) return;

    setRuntime((prev) => {
      const next: Record<string, TimerRuntime> = {};
      // Mantém timers de matéria (não são da lista de FocusTimer).
      for (const [id, r] of Object.entries(prev)) {
        if (isSubjectTimerKey(id) || id === SIDEBAR_TIMER_ID) next[id] = r;
      }
      const claimed = new Set<string>();

      for (const t of timers) {
        const full = Math.max(1, t.minutes) * 60;
        let existing = prev[t.id];
        if (existing) {
          claimed.add(t.id);
        } else {
          const orphan = Object.entries(prev).find(
            ([id, r]) =>
              !isSubjectTimerKey(id) &&
              !claimed.has(id) &&
              typeof r.sortOrder === "number" &&
              r.sortOrder === t.sort_order,
          );
          if (orphan) {
            existing = orphan[1];
            claimed.add(orphan[0]);
          }
        }

        if (!existing) {
          next[t.id] = {
            secondsLeft: full,
            running: false,
            endsAt: null,
            startedAt: null,
            sortOrder: t.sort_order,
          };
          continue;
        }

        if (existing.running && existing.endsAt) {
          const left = liveSeconds(existing, t.minutes);
          // Expirado: o efeito de conclusão para o relógio (alarme / Ok).
          next[t.id] =
            left <= 0
              ? { ...existing, secondsLeft: 0, sortOrder: t.sort_order }
              : { ...existing, secondsLeft: left, sortOrder: t.sort_order };
          continue;
        }

        next[t.id] = {
          secondsLeft: Math.max(0, existing.secondsLeft),
          running: false,
          endsAt: null,
          startedAt: existing.startedAt,
          sortOrder: t.sort_order,
        };
      }

      if (sameRuntime(prev, next)) return prev;
      writeStored(next);
      return next;
    });
  }, [timers, ready, appReady]);

  // Alinha timers das matérias ao study_minutes (e remove órfãos / livres).
  useEffect(() => {
    if (!ready || !appReady) return;

    setRuntime((prev) => {
      const next: Record<string, TimerRuntime> = {};
      for (const [id, r] of Object.entries(prev)) {
        if (!isSubjectTimerKey(id)) next[id] = r;
      }

      const timedSubjects = subjects.filter(
        (s) => s.active !== false && !usesStopwatchToday(s, subjects),
      );
      const activeIds = new Set(timedSubjects.map((s) => s.id));
      const prevMinutesMap = prevSubjectMinutesRef.current;

      for (const s of timedSubjects) {
        const key = subjectTimerKey(s.id);
        const minutes = Math.max(1, s.study_minutes ?? 25);
        const full = minutes * 60;
        const existing = prev[key];
        const prevDefinedMinutes = prevMinutesMap[s.id];
        prevMinutesMap[s.id] = minutes;
        const minutesChanged =
          prevDefinedMinutes !== undefined && prevDefinedMinutes !== minutes;

        if (!existing) {
          next[key] = {
            secondsLeft: full,
            running: false,
            endsAt: null,
            startedAt: null,
          };
          continue;
        }

        // Se o tempo da matéria foi alterado nas configurações e o timer não está rodando
        // (e não está em sessão customizada como Modo Intensivo), sincroniza imediatamente.
        if (minutesChanged && !existing.running && existing.customMinutes == null) {
          next[key] = {
            secondsLeft: full,
            running: false,
            endsAt: null,
            startedAt: null,
          };
          doneRef.current[key] = false;
          continue;
        }

        if (existing.running && existing.endsAt) {
          const left = liveSeconds(existing, existing.customMinutes ?? minutes);
          // Expirado: não “roubar” o running — senão o Ok automático não dispara.
          next[key] =
            left <= 0
              ? { ...existing, secondsLeft: 0 }
              : { ...existing, secondsLeft: left };
          continue;
        }

        // Concluído (00:00) — mantém até reset / play de novo.
        if (existing.secondsLeft === 0 && !existing.startedAt) {
          next[key] = {
            secondsLeft: 0,
            running: false,
            endsAt: null,
            startedAt: null,
            ...preserveTimerMeta(existing),
          };
          continue;
        }

        // Nunca rodou → sincroniza com a definição (preservando customMinutes se houver).
        if (!existing.startedAt) {
          if (typeof existing.customMinutes === "number" && existing.customMinutes >= 1) {
            next[key] = {
              secondsLeft: existing.secondsLeft,
              running: false,
              endsAt: null,
              startedAt: null,
              customMinutes: existing.customMinutes,
            };
          } else {
            next[key] = {
              secondsLeft: full,
              running: false,
              endsAt: null,
              startedAt: null,
            };
          }
        } else {
          next[key] = {
            secondsLeft: Math.max(0, existing.secondsLeft),
            running: false,
            endsAt: null,
            startedAt: existing.startedAt,
            ...preserveTimerMeta(existing),
          };
        }
      }

      // Remove timers de matérias apagadas (só se parados).
      for (const [id, r] of Object.entries(prev)) {
        if (!isSubjectTimerKey(id)) continue;
        const sid = subjectIdFromKey(id);
        if (activeIds.has(sid)) continue;
        if (r.running) next[id] = r;
      }

      if (sameRuntime(prev, next)) return prev;
      writeStored(next);
      return next;
    });
  }, [subjects, ready, appReady]);

  // Alinha o temporizador da lateral à duração em Ajustes.
  useEffect(() => {
    if (!ready || !appReady) return;
    const minutes = sidebarTimerMinutes;
    const full = Math.max(1, minutes) * 60;

    setRuntime((prev) => {
      const existing = prev[SIDEBAR_TIMER_ID];
      let nextState: TimerRuntime;

      if (!existing) {
        nextState = {
          secondsLeft: full,
          running: false,
          endsAt: null,
          startedAt: null,
        };
      } else if (existing.running && existing.endsAt) {
        const left = liveSeconds(existing, minutes);
        nextState =
          left <= 0
            ? { ...existing, secondsLeft: 0 }
            : { ...existing, secondsLeft: left };
      } else if (!existing.startedAt) {
        nextState = {
          secondsLeft: full,
          running: false,
          endsAt: null,
          startedAt: null,
        };
      } else {
        const left = Math.min(full, Math.max(0, existing.secondsLeft));
        nextState = {
          secondsLeft: left,
          running: false,
          endsAt: null,
          startedAt: existing.startedAt,
        };
      }

      if (
        existing &&
        existing.secondsLeft === nextState.secondsLeft &&
        existing.running === nextState.running &&
        existing.endsAt === nextState.endsAt &&
        existing.startedAt === nextState.startedAt
      ) {
        return prev;
      }

      const next = { ...prev, [SIDEBAR_TIMER_ID]: nextState };
      writeStored(next);
      return next;
    });
  }, [sidebarTimerMinutes, ready, appReady]);

  // Alinha cronômetros Livre: só matérias is_free; remove órfãos parados.
  useEffect(() => {
    if (!ready || !appReady) return;

    setSubjectStopwatches((prev) => {
      const freeIds = new Set(
        subjects
          .filter((s) => s.active !== false && usesStopwatchToday(s, subjects))
          .map((s) => s.id),
      );
      let changed = false;
      const next: Record<string, StopwatchState> = {};
      for (const [id, s] of Object.entries(prev)) {
        if (freeIds.has(id)) {
          next[id] = s;
          continue;
        }
        if (s.running) {
          // Mantém rodando até pause (matéria acabou de virar “com tempo”).
          next[id] = s;
        } else {
          changed = true;
        }
      }
      if (!changed && Object.keys(next).length === Object.keys(prev).length) {
        return prev;
      }
      writeSubjectStopwatches(next);
      subjectStopwatchesRef.current = next;
      return next;
    });
  }, [subjects, ready, appReady]);

  const anySubjectStopwatchRunning = useMemo(
    () => Object.values(subjectStopwatches).some((s) => s.running),
    [subjectStopwatches],
  );
  const anyTimerRunning = useMemo(
    () => Object.values(runtime).some((r) => r.running),
    [runtime],
  );
  const anyRunning =
    anyTimerRunning || stopwatch.running || anySubjectStopwatchRunning;

  // Conta foco: matéria em play, cronômetro Livre da lateral ou temporizador da lateral.
  const trackingFocus = useMemo(
    () =>
      Object.entries(runtime).some(
        ([id, r]) =>
          r.running && (isSubjectTimerKey(id) || id === SIDEBAR_TIMER_ID),
      ) ||
      anySubjectStopwatchRunning ||
      stopwatch.running,
    [runtime, anySubjectStopwatchRunning, stopwatch.running],
  );
  const focusCreditedCountdownRef = useRef<Record<string, number>>(
    typeof window !== "undefined" ? readCreditedCountdowns() : {}
  );
  const focusCreditedStopwatchRef = useRef<Record<string, number>>(
    typeof window !== "undefined" ? readCreditedStopwatches() : {}
  );

  /**
   * Acumula foco com base no relógio real dos timers (duração decorrida = total - restante):
   * - Countdown: (último secondsLeft creditado - secondsLeft atual).
   *   Ao completar (00:00) credita todo o saldo restante para fechar a duração total.
   *   Em pausas ou interrupções, credita os segundos exatos decorridos.
   * - Cronômetro Livre: sincroniza pelo accumulatedMs real.
   */
  const flushFocusSeconds = useCallback(() => {
    if (!isLeaderRef.current) return;
    let totalDelta = 0;

    // Sincroniza referências salvas por outras abas
    const storedCountdowns = readCreditedCountdowns();
    for (const [k, v] of Object.entries(storedCountdowns)) {
      if (
        focusCreditedCountdownRef.current[k] == null ||
        v < focusCreditedCountdownRef.current[k]
      ) {
        focusCreditedCountdownRef.current[k] = v;
      }
    }
    const storedSw = readCreditedStopwatches();
    for (const [k, v] of Object.entries(storedSw)) {
      if (
        focusCreditedStopwatchRef.current[k] == null ||
        v > focusCreditedStopwatchRef.current[k]
      ) {
        focusCreditedStopwatchRef.current[k] = v;
      }
    }

    // 1. Countdown timers (matérias com tempo e temporizador da lateral)
    const currentRuntime = runtimeRef.current;
    for (const [id, r] of Object.entries(currentRuntime)) {
      if (!isSubjectTimerKey(id) && id !== SIDEBAR_TIMER_ID) continue;

      let minutes = 25;
      let subjectName = "Temporizador Geral";
      if (id === SIDEBAR_TIMER_ID) {
        minutes = sidebarTimerMinutes;
        subjectName = sidebarTimerName || "Temporizador Geral";
      } else {
        const sid = subjectIdFromKey(id);
        const sub = subjectsRef.current.find((s) => s.id === sid);
        if (sub && usesStopwatchToday(sub, subjectsRef.current)) continue;
        minutes = Math.max(1, sub?.study_minutes ?? 25);
        subjectName = sub?.name ?? "Matéria";
      }

      const left = liveSeconds(r, minutes);
      const lastLeft = focusCreditedCountdownRef.current[id];

      if (r.running) {
        if (lastLeft == null || left > lastLeft) {
          focusCreditedCountdownRef.current[id] = left;
        } else {
          const delta = lastLeft - left;
          if (delta > 0) {
            totalDelta += delta;
            focusCreditedCountdownRef.current[id] = left;
            addFocusSeconds(delta, new Date(), subjectName);
          }
        }
      } else {
        if (lastLeft != null && left < lastLeft) {
          const delta = lastLeft - left;
          if (delta > 0) {
            totalDelta += delta;
            addFocusSeconds(delta, new Date(), subjectName);
          }
        }
        focusCreditedCountdownRef.current[id] = left;
      }
    }

    // 2. Cronômetros Livre por matéria
    for (const [sid, sw] of Object.entries(subjectStopwatchesRef.current)) {
      const currentMs = liveStopwatchMs(sw);
      const lastMs = focusCreditedStopwatchRef.current[sid];
      const sub = subjectsRef.current.find((s) => s.id === sid);
      const subjectName = sub?.name ?? "Cronômetro Livre";

      if (lastMs == null || currentMs < lastMs) {
        focusCreditedStopwatchRef.current[sid] = currentMs;
      } else {
        const deltaMs = currentMs - lastMs;
        const deltaSec = Math.floor(deltaMs / 1000);
        if (deltaSec > 0) {
          totalDelta += deltaSec;
          focusCreditedStopwatchRef.current[sid] = lastMs + deltaSec * 1000;
          addFocusSeconds(deltaSec, new Date(), subjectName);
        }
      }
    }

    // 3. Cronômetro da lateral
    const sw = stopwatchRef.current;
    const currentMs = liveStopwatchMs(sw);
    const lastMs = focusCreditedStopwatchRef.current["__sidebar_sw"];
    if (lastMs == null || currentMs < lastMs) {
      focusCreditedStopwatchRef.current["__sidebar_sw"] = currentMs;
    } else {
      const deltaMs = currentMs - lastMs;
      const deltaSec = Math.floor(deltaMs / 1000);
      if (deltaSec > 0) {
        totalDelta += deltaSec;
        focusCreditedStopwatchRef.current["__sidebar_sw"] =
          lastMs + deltaSec * 1000;
        addFocusSeconds(deltaSec, new Date(), "Cronômetro Geral");
      }
    }

    // Backup references so we don't lose them if tab is suspended
    writeCreditedRefs(
      focusCreditedCountdownRef.current,
      focusCreditedStopwatchRef.current,
    );

    broadcastTabMessage({
      type: "FOCUS_CREDIT_SYNC",
      senderId: tabIdRef.current,
      countdowns: focusCreditedCountdownRef.current,
      stopwatches: focusCreditedStopwatchRef.current,
      timestamp: Date.now(),
    });
  }, [sidebarTimerMinutes, sidebarTimerName]);

  useEffect(() => {
    if (!ready) return;
    if (!trackingFocus) {
      return;
    }
    // Congela o card "Foco hoje" no total atual; o log real continua acumulando.
    commitFocusDisplaySnapshot();

    const persistFocus = () => {
      flushFocusSeconds();
      window.dispatchEvent(new Event("foco-focus-log"));
    };

    persistFocus();
    const id = window.setInterval(persistFocus, PERSIST_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") persistFocus();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", persistFocus);

    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", persistFocus);
      flushFocusSeconds();
      // Pause / fim / reset: libera o total consolidado e espelha na nuvem.
      commitFocusDisplaySnapshot();
      window.dispatchEvent(new Event("foco-focus-log"));
      void syncFocusLogWithCloud({ immediate: true });
      window.clearInterval(id);
    };
  }, [ready, trackingFocus, flushFocusSeconds]);

  // Global tick — continues even when Hoje is unmounted (tela só; não grava disco).
  // Lê runtimeRef (puro): não depende do updater do setState (React 19 pode adiar).
  useEffect(() => {
    if (!ready || !anyRunning) return;

    const id = window.setInterval(() => {
      setTick((n) => n + 1);
      const prev = runtimeRef.current;
      const next: Record<string, TimerRuntime> = { ...prev };
      let changed = false;
      const completedSubjects: { key: string; name: string }[] = [];

      for (const [tid, r] of Object.entries(prev)) {
        if (!r.running || !r.endsAt) continue;
        const left = Math.max(0, Math.ceil((r.endsAt - Date.now()) / 1000));
        if (left !== r.secondsLeft) {
          changed = true;
          next[tid] = { ...r, secondsLeft: left };
        }
        if (left <= 0 && isSubjectTimerKey(tid) && !doneRef.current[tid]) {
          doneRef.current[tid] = true;
          changed = true;
          next[tid] = {
            secondsLeft: 0,
            running: false,
            endsAt: null,
            startedAt: null,
          };
          const sid = subjectIdFromKey(tid);
          const sub = subjectsRef.current.find((s) => s.id === sid);
          if (sub && !usesStopwatchToday(sub, subjectsRef.current)) {
            completedSubjects.push({ key: tid, name: sub.name });
          }
        }
      }

      if (changed) {
        runtimeRef.current = next;
        if (isLeaderRef.current) {
          writeStored(next);
        }
        setRuntime(next);
      }

      if (completedSubjects.length > 0) {
        flushFocusSeconds();
        commitFocusDisplaySnapshot();
        window.dispatchEvent(new Event("foco-focus-log"));
        void syncFocusLogWithCloud({ immediate: true });
      }

      for (const item of completedSubjects) {
        linkedPausedSubjectsRef.current =
          linkedPausedSubjectsRef.current.filter((id) => id !== item.key);
        const endsAtOrNow = prev[item.key]?.endsAt || Date.now();
        const canComplete = claimTimerCompletion(item.key, endsAtOrNow);
        if (!canComplete) continue;

        playAlarmTone();
        notify("FocoHub", `${item.name} concluída`);
        const sid = subjectIdFromKey(item.key);
        const isIntensive = Boolean(readPersistedStudyFlow().isIntensiveSession);
        if (!isIntensive) {
          setSubjectStatusRef.current(sid, "ok");
        }
        const sub = subjectsRef.current.find((s) => s.id === sid);
        const isExt = Boolean(prev[item.key]?.isExtension);
        const extMin = prev[item.key]?.extensionMinutes ?? 0;
        const durationMin = isExt && extMin > 0
          ? extMin
          : (prev[item.key]?.customMinutes ?? Math.max(1, sub?.study_minutes ?? 25));
        const nowIso = new Date().toISOString();
        addStudySessionRef.current({
          subject_id: sid,
          subject_name: item.name,
          started_at: new Date(Date.now() - durationMin * 60000).toISOString(),
          ended_at: nowIso,
          duration_minutes: durationMin,
          mode: isIntensive ? "intensivo" : "ciclo",
          completed: true,
          extra_minutes: isExt && extMin > 0 ? extMin : undefined,
        });
        emitSubjectComplete(sid);
        broadcastTabMessage({
          type: "TIMER_COMPLETED",
          senderId: tabIdRef.current,
          timerKey: item.key,
          token: endsAtOrNow,
          timestamp: Date.now(),
        });
        broadcastTabMessage({
          type: "SUBJECT_COMPLETE",
          senderId: tabIdRef.current,
          subjectId: sid,
          timestamp: Date.now(),
        });
        broadcastTabMessage({
          type: "TIMER_STATE_SYNC",
          senderId: tabIdRef.current,
          runtime: next,
          timestamp: Date.now(),
        });
      }
    }, 1000);

    return () => window.clearInterval(id);
  }, [ready, anyRunning, flushFocusSeconds]);

  // Aba voltou: se o intervalo ficou lento, conclui matérias ainda "running" em 00:00.
  useEffect(() => {
    if (!ready || !appReady) return;

    function flushExpiredSubjects() {
      const prev = runtimeRef.current;
      const next: Record<string, TimerRuntime> = { ...prev };
      let changed = false;
      const completed: { key: string; name: string }[] = [];

      for (const s of subjectsRef.current) {
        if (usesStopwatchToday(s, subjectsRef.current)) continue;
        const key = subjectTimerKey(s.id);
        const r = prev[key];
        if (!r?.running) continue;
        const minutes = Math.max(1, s.study_minutes ?? 25);
        const left = liveSeconds(r, minutes);
        if (left > 0) continue;
        if (doneRef.current[key]) continue;
        doneRef.current[key] = true;
        changed = true;
        next[key] = {
          secondsLeft: 0,
          running: false,
          endsAt: null,
          startedAt: null,
        };
        completed.push({ key, name: s.name });
      }

      if (changed) {
        runtimeRef.current = next;
        if (isLeaderRef.current) {
          writeStored(next);
        }
        setRuntime(next);
      }

      if (completed.length > 0) {
        flushFocusSeconds();
        commitFocusDisplaySnapshot();
        window.dispatchEvent(new Event("foco-focus-log"));
        void syncFocusLogWithCloud({ immediate: true });
      }

      for (const item of completed) {
        linkedPausedSubjectsRef.current =
          linkedPausedSubjectsRef.current.filter((id) => id !== item.key);
        const endsAtOrNow = prev[item.key]?.endsAt || Date.now();
        const canComplete = claimTimerCompletion(item.key, endsAtOrNow);
        if (!canComplete) continue;

        playAlarmTone();
        notify("FocoHub", `${item.name} concluída`);
        const sid = subjectIdFromKey(item.key);
        const isIntensive = Boolean(readPersistedStudyFlow().isIntensiveSession);
        if (!isIntensive) {
          setSubjectStatusRef.current(sid, "ok");
        }
        const sub = subjectsRef.current.find((s) => s.id === sid);
        const isExt = Boolean(prev[item.key]?.isExtension);
        const extMin = prev[item.key]?.extensionMinutes ?? 0;
        const durationMin = isExt && extMin > 0
          ? extMin
          : (prev[item.key]?.customMinutes ?? Math.max(1, sub?.study_minutes ?? 25));
        const nowIso = new Date().toISOString();
        addStudySessionRef.current({
          subject_id: sid,
          subject_name: item.name,
          started_at: new Date(Date.now() - durationMin * 60000).toISOString(),
          ended_at: nowIso,
          duration_minutes: durationMin,
          mode: isIntensive ? "intensivo" : "ciclo",
          completed: true,
          extra_minutes: isExt && extMin > 0 ? extMin : undefined,
        });
        emitSubjectComplete(sid);
        broadcastTabMessage({
          type: "TIMER_COMPLETED",
          senderId: tabIdRef.current,
          timerKey: item.key,
          token: endsAtOrNow,
          timestamp: Date.now(),
        });
        broadcastTabMessage({
          type: "SUBJECT_COMPLETE",
          senderId: tabIdRef.current,
          subjectId: sid,
          timestamp: Date.now(),
        });
      }
    }

    function onVisibility() {
      if (document.visibilityState === "visible") flushExpiredSubjects();
    }

    flushExpiredSubjects();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [ready, appReady]);

  // Backup no aparelho: pause já grava; enquanto roda, a cada 5s ou ao esconder a aba.
  useEffect(() => {
    if (!ready || !anyRunning) return;

    const id = window.setInterval(persistClocks, PERSIST_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") persistClocks();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", persistClocks);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", persistClocks);
      persistClocks();
    };
  }, [ready, anyRunning, persistClocks]);

  // Completions — FocusTimers e matérias
  useEffect(() => {
    if (!ready || !appReady) return;
    for (const t of timers) {
      const r = runtime[t.id];
      if (!r?.running) {
        if (r && r.secondsLeft > 0) doneRef.current[t.id] = false;
        continue;
      }
      const left = liveSeconds(r, t.minutes);
      if (left > 0) {
        doneRef.current[t.id] = false;
        continue;
      }
      if (doneRef.current[t.id]) continue;
      doneRef.current[t.id] = true;

      setRuntime((prev) => {
        const updated = {
          ...prev,
          [t.id]: {
            secondsLeft: 0,
            running: false,
            endsAt: null,
            startedAt: null,
            sortOrder: t.sort_order,
          },
        };
        writeStored(updated);
        return updated;
      });

      const endsAtOrNow = r.endsAt || Date.now();
      const canComplete = claimTimerCompletion(t.id, endsAtOrNow);
      if (canComplete) {
        playAlarmTone();
        notify("FocoHub", `${t.name} concluído`);
        broadcastTabMessage({
          type: "TIMER_COMPLETED",
          senderId: tabIdRef.current,
          timerKey: t.id,
          token: endsAtOrNow,
          timestamp: Date.now(),
        });

        if (t.sort_order === 0) {
          const day = todayIndex();
          const nextId = nextCycleSubjectId(data.subjects, day);
          const todaySubjects = cycleSubjectsOnDay(data.subjects, day);
          const next =
            (nextId ? data.subjects.find((s) => s.id === nextId) : null) ??
            todaySubjects[0] ??
            null;
          if (next) {
            const ended = new Date().toISOString();
            addStudySession({
              subject_id: next.id,
              subject_name: next.name,
              started_at: r.startedAt ?? ended,
              ended_at: ended,
              duration_minutes: t.minutes,
              mode: "unica",
              completed: true,
            });
          }
        }
      }
    }

    const sidebar = runtime[SIDEBAR_TIMER_ID];
    if (!sidebar?.running) {
      if (sidebar && sidebar.secondsLeft > 0) {
        doneRef.current[SIDEBAR_TIMER_ID] = false;
      }
    } else {
      const left = liveSeconds(sidebar, sidebarTimerMinutes);
      if (left > 0) {
        doneRef.current[SIDEBAR_TIMER_ID] = false;
      } else if (!doneRef.current[SIDEBAR_TIMER_ID]) {
        doneRef.current[SIDEBAR_TIMER_ID] = true;
        setRuntime((prev) => {
          const updated = {
            ...prev,
            [SIDEBAR_TIMER_ID]: {
              secondsLeft: 0,
              running: false,
              endsAt: null,
              startedAt: null,
            },
          };
          writeStored(updated);
          return updated;
        });

        const endsAtOrNow = sidebar.endsAt || Date.now();
        const canComplete = claimTimerCompletion(SIDEBAR_TIMER_ID, endsAtOrNow);
        if (canComplete) {
          playAlarmTone();
          notify("FocoHub", `${sidebarTimerName} concluído`);
          broadcastTabMessage({
            type: "TIMER_COMPLETED",
            senderId: tabIdRef.current,
            timerKey: SIDEBAR_TIMER_ID,
            token: endsAtOrNow,
            timestamp: Date.now(),
          });
          flushFocusSeconds();
          commitFocusDisplaySnapshot();
          window.dispatchEvent(new Event("foco-focus-log"));
          void syncFocusLogWithCloud({ immediate: true });
        }
      }
    }

    for (const s of subjects) {
      if (usesStopwatchToday(s, subjects)) continue;
      const key = subjectTimerKey(s.id);
      const r = runtime[key];
      const minutes = Math.max(1, s.study_minutes ?? 25);
      if (!r?.running) {
        if (r && r.secondsLeft > 0) doneRef.current[key] = false;
        continue;
      }
      const left = liveSeconds(r, minutes);
      if (left > 0) {
        doneRef.current[key] = false;
        continue;
      }
      if (doneRef.current[key]) continue;
      doneRef.current[key] = true;

      linkedPausedSubjectsRef.current = linkedPausedSubjectsRef.current.filter(
        (id) => id !== key,
      );

      setRuntime((prev) => {
        const updated = {
          ...prev,
          [key]: {
            secondsLeft: 0,
            running: false,
            endsAt: null,
            startedAt: null,
          },
        };
        writeStored(updated);
        return updated;
      });

      const endsAtOrNow = r.endsAt || Date.now();
      const canComplete = claimTimerCompletion(key, endsAtOrNow);
      if (canComplete) {
        playAlarmTone();
        notify("FocoHub", `${s.name} concluída`);
        const sid = s.id;
        const isIntensive = Boolean(readPersistedStudyFlow().isIntensiveSession);
        if (!isIntensive) {
          setSubjectStatus(s.id, "ok");
        }
        const sub = subjectsRef.current.find((x) => x.id === sid);
        const isExt = Boolean(r.isExtension);
        const extMin = r.extensionMinutes ?? 0;
        const durationMin = isExt && extMin > 0
          ? extMin
          : (r.customMinutes ?? Math.max(1, sub?.study_minutes ?? 25));
        const nowIso = new Date().toISOString();
        addStudySession({
          subject_id: sid,
          subject_name: s.name,
          started_at: new Date(Date.now() - durationMin * 60000).toISOString(),
          ended_at: nowIso,
          duration_minutes: durationMin,
          mode: isIntensive ? "intensivo" : "ciclo",
          completed: true,
          extra_minutes: isExt && extMin > 0 ? extMin : undefined,
        });
        flushFocusSeconds();
        commitFocusDisplaySnapshot();
        window.dispatchEvent(new Event("foco-focus-log"));
        void syncFocusLogWithCloud({ immediate: true });
        emitSubjectComplete(s.id);
        broadcastTabMessage({
          type: "TIMER_COMPLETED",
          senderId: tabIdRef.current,
          timerKey: key,
          token: endsAtOrNow,
          timestamp: Date.now(),
        });
        broadcastTabMessage({
          type: "SUBJECT_COMPLETE",
          senderId: tabIdRef.current,
          subjectId: s.id,
          timestamp: Date.now(),
        });
      }
    }
  }, [
    runtime,
    timers,
    subjects,
    ready,
    appReady,
    data.subjects,
    addStudySession,
    setSubjectStatus,
    sidebarTimerMinutes,
    sidebarTimerName,
    flushFocusSeconds,
  ]);

  const showFlash = useCallback((id: string, kind: FlashKind) => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    setFlash({ id, kind, key: Date.now() });
    flashTimer.current = window.setTimeout(() => setFlash(null), 520);
  }, []);

  const pauseLinkedSubjects = useCallback(
    (prev: Record<string, TimerRuntime>) => {
      const next = { ...prev };
      const paused: string[] = [];
      for (const [id, r] of Object.entries(prev)) {
        if (!isSubjectTimerKey(id) || !r.running) continue;
        const sid = subjectIdFromKey(id);
        const sub = subjects.find((s) => s.id === sid);
        const minutes = r.customMinutes ?? Math.max(1, sub?.study_minutes ?? 25);
        const left = liveSeconds(r, minutes);
        next[id] = {
          secondsLeft: left,
          running: false,
          endsAt: null,
          startedAt: r.startedAt,
          ...preserveTimerMeta(r),
        };
        paused.push(id);
      }
      linkedPausedSubjectsRef.current = paused;
      return next;
    },
    [subjects],
  );

  const resumeLinkedSubjects = useCallback(
    (prev: Record<string, TimerRuntime>) => {
      const keys = linkedPausedSubjectsRef.current;
      if (keys.length === 0) return prev;
      const next = { ...prev };
      let changed = false;
      for (const id of keys) {
        const r = next[id];
        if (!r || r.running) continue;
        const sid = subjectIdFromKey(id);
        const sub = subjects.find((s) => s.id === sid);
        const minutes = r.customMinutes ?? Math.max(1, sub?.study_minutes ?? 25);
        const left = liveSeconds(r, minutes);
        if (left <= 0) continue;
        next[id] = {
          secondsLeft: left,
          running: true,
          endsAt: Date.now() + left * 1000,
          startedAt: r.startedAt ?? new Date().toISOString(),
          ...preserveTimerMeta(r),
        };
        changed = true;
      }
      linkedPausedSubjectsRef.current = [];
      return changed ? next : prev;
    },
    [subjects],
  );

  const pauseSidebarTimer = useCallback(
    (prev: Record<string, TimerRuntime>) => {
      const r = prev[SIDEBAR_TIMER_ID];
      if (!r?.running) return prev;
      const left = liveSeconds(r, sidebarTimerMinutes);
      return {
        ...prev,
        [SIDEBAR_TIMER_ID]: {
          secondsLeft: left,
          running: false,
          endsAt: null,
          startedAt: r.startedAt,
        },
      };
    },
    [sidebarTimerMinutes],
  );

  const pauseOthersForSidebar = useCallback(
    (prev: Record<string, TimerRuntime>) => {
      const next = { ...prev };
      for (const [id, r] of Object.entries(prev)) {
        if (id === SIDEBAR_TIMER_ID || !r.running) continue;
        const minutes = isSubjectTimerKey(id)
          ? Math.max(
              1,
              subjects.find((s) => s.id === subjectIdFromKey(id))
                ?.study_minutes ?? 25,
            )
          : Math.max(
              1,
              timers.find((t) => t.id === id)?.minutes ?? 25,
            );
        const left = liveSeconds(r, minutes);
        next[id] = {
          secondsLeft: left,
          running: false,
          endsAt: null,
          startedAt: r.startedAt,
          sortOrder: r.sortOrder,
        };
      }
      linkedPausedSubjectsRef.current = [];
      return next;
    },
    [subjects, timers],
  );

  const toggleTimer = useCallback(
    (id: string) => {
      const def = timers.find((t) => t.id === id);
      const isSession = def?.sort_order === 0;
      setRuntime((prev) => {
        const current =
          prev[id] ??
          ({
            secondsLeft: Math.max(1, def?.minutes ?? 25) * 60,
            running: false,
            endsAt: null,
            startedAt: null,
            sortOrder: def?.sort_order,
          } satisfies TimerRuntime);

        const left = liveSeconds(current, def?.minutes ?? 25);
        const sortOrder = def?.sort_order ?? current.sortOrder;
        if (left <= 0 && !current.running) {
          // restart from full
          const full = Math.max(1, def?.minutes ?? 25) * 60;
          doneRef.current[id] = false;
          showFlash(id, "play");
          let updated: Record<string, TimerRuntime> = {
            ...prev,
            [id]: {
              secondsLeft: full,
              running: true,
              endsAt: Date.now() + full * 1000,
              startedAt: new Date().toISOString(),
              sortOrder,
            },
          };
          if (isSession) updated = resumeLinkedSubjects(updated);
          updated = pauseSidebarTimer(updated);
          writeStored(updated);
          writeHeartbeat();
          broadcastTimerState(updated);
          return updated;
        }

        const willRun = !current.running;
        showFlash(id, willRun ? "play" : "pause");
        let updated: Record<string, TimerRuntime> = {
          ...prev,
          [id]: willRun
            ? {
                secondsLeft: left,
                running: true,
                endsAt: Date.now() + left * 1000,
                startedAt: current.startedAt ?? new Date().toISOString(),
                sortOrder,
              }
            : {
                secondsLeft: left,
                running: false,
                endsAt: null,
                startedAt: current.startedAt,
                sortOrder,
              },
        };
        if (isSession) {
          updated = willRun
            ? resumeLinkedSubjects(updated)
            : pauseLinkedSubjects(updated);
        }
        if (willRun) updated = pauseSidebarTimer(updated);
        writeStored(updated);
        if (willRun) writeHeartbeat();
        broadcastTimerState(updated);
        return updated;
      });
    },
    [timers, showFlash, pauseLinkedSubjects, resumeLinkedSubjects, pauseSidebarTimer, broadcastTimerState],
  );

  const resetTimer = useCallback(
    (id: string) => {
      const def = timers.find((t) => t.id === id);
      doneRef.current[id] = false;
      setRuntime((prev) => {
        const updated = {
          ...prev,
          [id]: {
            secondsLeft: Math.max(1, def?.minutes ?? 25) * 60,
            running: false,
            endsAt: null,
            startedAt: null,
            sortOrder: def?.sort_order ?? prev[id]?.sortOrder,
          },
        };
        writeStored(updated);
        broadcastTimerState(updated);
        return updated;
      });
    },
    [timers, broadcastTimerState],
  );

  const secondsFor = useCallback(
    (id: string) => {
      const def = timers.find((t) => t.id === id);
      return liveSeconds(runtime[id], def?.minutes ?? 25);
    },
    [runtime, timers],
  );

  const toggleSubjectTimer = useCallback(
    (subjectId: string) => {
      const key = subjectTimerKey(subjectId);
      const sub = subjects.find((s) => s.id === subjectId);
      if (!sub) return;

      // Livre / dia exclusivo solo: cronômetro que sobe (sem Concluída).
      if (usesStopwatchToday(sub, subjects)) {
        const freeWillRun = !(
          subjectStopwatchesRef.current[subjectId] ?? DEFAULT_STOPWATCH
        ).running;
        setSubjectStopwatches((prev) => {
          const current = prev[subjectId] ?? DEFAULT_STOPWATCH;
          const willRun = !current.running;
          showFlash(key, willRun ? "play" : "pause");
          const next: Record<string, StopwatchState> = { ...prev };

          if (willRun) {
            setStopwatch((prevSw) => {
              if (!prevSw.running) return prevSw;
              const nextSw = pauseStopwatchState(prevSw);
              writeStopwatch(nextSw);
              return nextSw;
            });
            for (const [id, s] of Object.entries(prev)) {
              if (id === subjectId || !s.running) continue;
              next[id] = pauseStopwatchState(s);
            }
            next[subjectId] = {
              running: true,
              segmentStartedAt: Date.now(),
              accumulatedMs: current.accumulatedMs,
            };
          } else {
            next[subjectId] = pauseStopwatchState(current);
          }

          subjectStopwatchesRef.current = next;
          writeSubjectStopwatches(next);
          if (willRun) writeHeartbeat();
          return next;
        });

        // Um de cada vez: pausa countdowns de outras matérias.
        setRuntime((prev) => {
          let changed = false;
          let next = { ...prev };
          for (const [id, r] of Object.entries(prev)) {
            if (!isSubjectTimerKey(id) || !r.running) continue;
            const otherId = subjectIdFromKey(id);
            const other = subjects.find((s) => s.id === otherId);
            const otherMin = Math.max(1, other?.study_minutes ?? 25);
            const otherLeft = liveSeconds(r, otherMin);
            next[id] = {
              secondsLeft: otherLeft,
              running: false,
              endsAt: null,
              startedAt: r.startedAt,
            };
            changed = true;
          }
          if (freeWillRun) {
            const paused = pauseSidebarTimer(next);
            if (paused !== next) {
              next = paused;
              changed = true;
            }
          }
          if (!changed) return prev;
          linkedPausedSubjectsRef.current = [];
          runtimeRef.current = next;
          writeStored(next);
          broadcastTimerState(next, undefined, subjectStopwatchesRef.current);
          return next;
        });
        return;
      }

      const defaultMinutes = Math.max(1, sub.study_minutes ?? 25);
      const currentRuntime =
        runtimeRef.current[key] ??
        ({
          secondsLeft: defaultMinutes * 60,
          running: false,
          endsAt: null,
          startedAt: null,
        } satisfies TimerRuntime);
      const willStart = !currentRuntime.running;

      if (willStart) {
        setStopwatch((prevSw) => {
          if (!prevSw.running) return prevSw;
          const nextSw = pauseStopwatchState(prevSw);
          writeStopwatch(nextSw);
          return nextSw;
        });
        setSubjectStopwatches((prev) => {
          let changed = false;
          const next: Record<string, StopwatchState> = { ...prev };
          for (const [id, s] of Object.entries(prev)) {
            if (!s.running) continue;
            next[id] = pauseStopwatchState(s);
            changed = true;
          }
          if (!changed) return prev;
          subjectStopwatchesRef.current = next;
          writeSubjectStopwatches(next);
          return next;
        });
      }

      setRuntime((prev) => {
        const prevEntry = prev[key];
        const effectiveMinutes = prevEntry?.customMinutes ?? defaultMinutes;
        const current =
          prevEntry ??
          ({
            secondsLeft: effectiveMinutes * 60,
            running: false,
            endsAt: null,
            startedAt: null,
          } satisfies TimerRuntime);

        const left = liveSeconds(current, effectiveMinutes);
        if (left <= 0 && !current.running) {
          const full = effectiveMinutes * 60;
          doneRef.current[key] = false;
          showFlash(key, "play");
          // Um de cada vez: pausa outras matérias em play
          const next = { ...prev };
          for (const [id, r] of Object.entries(prev)) {
            if (!isSubjectTimerKey(id) || id === key || !r.running) continue;
            const otherId = subjectIdFromKey(id);
            const other = subjects.find((s) => s.id === otherId);
            const otherMin = r.customMinutes ?? Math.max(1, other?.study_minutes ?? 25);
            const otherLeft = liveSeconds(r, otherMin);
            next[id] = {
              secondsLeft: otherLeft,
              running: false,
              endsAt: null,
              startedAt: r.startedAt,
              ...preserveTimerMeta(r),
            };
          }
          next[key] = {
            secondsLeft: full,
            running: true,
            endsAt: Date.now() + full * 1000,
            startedAt: new Date().toISOString(),
            ...(typeof current.customMinutes === "number"
              ? { customMinutes: current.customMinutes }
              : {}),
          };
          const paused = pauseSidebarTimer(next);
          linkedPausedSubjectsRef.current =
            linkedPausedSubjectsRef.current.filter((id) => id !== key);
          runtimeRef.current = paused;
          writeStored(paused);
          writeHeartbeat();
          broadcastTimerState(paused, undefined, subjectStopwatchesRef.current);
          return paused;
        }

        const willRun = !current.running;
        showFlash(key, willRun ? "play" : "pause");
        const next = { ...prev };

        if (willRun) {
          doneRef.current[key] = false;
          for (const [id, r] of Object.entries(prev)) {
            if (!isSubjectTimerKey(id) || id === key || !r.running) continue;
            const otherId = subjectIdFromKey(id);
            const other = subjects.find((s) => s.id === otherId);
            const otherMin = r.customMinutes ?? Math.max(1, other?.study_minutes ?? 25);
            const otherLeft = liveSeconds(r, otherMin);
            next[id] = {
              secondsLeft: otherLeft,
              running: false,
              endsAt: null,
              startedAt: r.startedAt,
              ...preserveTimerMeta(r),
            };
          }
          next[key] = {
            secondsLeft: left,
            running: true,
            endsAt: Date.now() + left * 1000,
            startedAt: current.startedAt ?? new Date().toISOString(),
            ...preserveTimerMeta(current),
          };
          linkedPausedSubjectsRef.current =
            linkedPausedSubjectsRef.current.filter((id) => id !== key);
        } else {
          next[key] = {
            secondsLeft: left,
            running: false,
            endsAt: null,
            startedAt: current.startedAt,
            ...preserveTimerMeta(current),
          };
          linkedPausedSubjectsRef.current =
            linkedPausedSubjectsRef.current.filter((id) => id !== key);
        }

        const stored = willRun ? pauseSidebarTimer(next) : next;
        runtimeRef.current = stored;
        writeStored(stored);
        if (willRun) {
          writeHeartbeat();
        } else {
          flushFocusSeconds();
          commitFocusDisplaySnapshot();
          window.dispatchEvent(new Event("foco-focus-log"));
          void syncFocusLogWithCloud({ immediate: true });
        }
        broadcastTimerState(stored, undefined, subjectStopwatchesRef.current);
        return stored;
      });
    },
    [subjects, showFlash, pauseSidebarTimer, flushFocusSeconds, broadcastTimerState],
  );

  const addSubjectTimerSeconds = useCallback(
    (subjectId: string, seconds: number) => {
      const key = subjectTimerKey(subjectId);
      const sub = subjects.find((s) => s.id === subjectId);
      if (!sub) return;

      const minutes = Math.max(1, sub.study_minutes ?? 25);
      doneRef.current[key] = false;
      showFlash(key, "play");

      setStopwatch((prevSw) => {
        if (!prevSw.running) return prevSw;
        const nextSw = pauseStopwatchState(prevSw);
        writeStopwatch(nextSw);
        return nextSw;
      });

      setSubjectStopwatches((prev) => {
        let changed = false;
        const next: Record<string, StopwatchState> = { ...prev };
        for (const [id, s] of Object.entries(prev)) {
          if (!s.running) continue;
          next[id] = pauseStopwatchState(s);
          changed = true;
        }
        if (!changed) return prev;
        subjectStopwatchesRef.current = next;
        writeSubjectStopwatches(next);
        return next;
      });

      setRuntime((prev) => {
        const current = prev[key];
        const currentLeft = liveSeconds(current, current?.customMinutes ?? minutes);
        const newSecondsLeft = Math.max(0, currentLeft) + seconds;

        // Atualiza a referência de foco computado para não haver salto brusco no delta
        focusCreditedCountdownRef.current[key] = newSecondsLeft;

        const next = { ...prev };
        for (const [id, r] of Object.entries(prev)) {
          if (!isSubjectTimerKey(id) || id === key || !r.running) continue;
          const otherId = subjectIdFromKey(id);
          const other = subjects.find((s) => s.id === otherId);
          const otherMin = r.customMinutes ?? Math.max(1, other?.study_minutes ?? 25);
          const otherLeft = liveSeconds(r, otherMin);
          next[id] = {
            secondsLeft: otherLeft,
            running: false,
            endsAt: null,
            startedAt: r.startedAt,
            ...preserveTimerMeta(r),
          };
        }

        const addedMin = Math.max(1, Math.round(seconds / 60));
        next[key] = {
          secondsLeft: newSecondsLeft,
          running: true,
          endsAt: Date.now() + newSecondsLeft * 1000,
          startedAt: current?.startedAt ?? new Date().toISOString(),
          ...(typeof current?.customMinutes === "number"
            ? { customMinutes: current.customMinutes }
            : {}),
          isExtension: true,
          extensionMinutes: (current?.extensionMinutes ?? 0) + addedMin,
        };

        const paused = pauseSidebarTimer(next);
        linkedPausedSubjectsRef.current =
          linkedPausedSubjectsRef.current.filter((id) => id === key);
        runtimeRef.current = paused;
        writeStored(paused);
        writeHeartbeat();
        broadcastTimerState(paused, undefined, subjectStopwatchesRef.current);
        return paused;
      });
    },
    [subjects, showFlash, pauseSidebarTimer, broadcastTimerState],
  );

  const resetSubjectTimer = useCallback(
    (subjectId: string, overrideMinutes?: number) => {
      flushFocusSeconds();

      const key = subjectTimerKey(subjectId);
      const sub = subjects.find((s) => s.id === subjectId);
      if (!sub) return;

      if (usesStopwatchToday(sub, subjects)) {
        setSubjectStopwatches((prev) => {
          if (!prev[subjectId]) return prev;
          const next = { ...prev };
          delete next[subjectId];
          subjectStopwatchesRef.current = next;
          delete focusCreditedStopwatchRef.current[subjectId];
          writeSubjectStopwatches(next);
          writeCreditedRefs(
            focusCreditedCountdownRef.current,
            focusCreditedStopwatchRef.current,
          );
          broadcastTimerState(undefined, undefined, next);
          return next;
        });
        return;
      }

      const minutes = overrideMinutes ?? Math.max(1, sub.study_minutes ?? 25);
      doneRef.current[key] = false;
      linkedPausedSubjectsRef.current =
        linkedPausedSubjectsRef.current.filter((id) => id !== key);
      focusCreditedCountdownRef.current[key] = minutes * 60;
      writeCreditedRefs(
        focusCreditedCountdownRef.current,
        focusCreditedStopwatchRef.current,
      );
      setRuntime((prev) => {
        const updated = {
          ...prev,
          [key]: {
            secondsLeft: minutes * 60,
            running: false,
            endsAt: null,
            startedAt: null,
            customMinutes: overrideMinutes,
          },
        };
        runtimeRef.current = updated;
        writeStored(updated);
        broadcastTimerState(updated, undefined, subjectStopwatchesRef.current);
        return updated;
      });
    },
    [subjects, flushFocusSeconds, broadcastTimerState],
  );

  const secondsForSubject = useCallback(
    (subjectId: string) => {
      const sub = subjects.find((s) => s.id === subjectId);
      if (sub && usesStopwatchToday(sub, subjects)) {
        return Math.floor(
          liveStopwatchMs(subjectStopwatches[subjectId] ?? DEFAULT_STOPWATCH) /
            1000,
        );
      }
      const itemKey = subjectTimerKey(subjectId);
      const minutes = runtime[itemKey]?.customMinutes ?? Math.max(1, sub?.study_minutes ?? 25);
      return liveSeconds(runtime[itemKey], minutes);
    },
    [runtime, subjects, subjectStopwatches],
  );

  const stopwatchSeconds = Math.floor(liveStopwatchMs(stopwatch) / 1000);

  const toggleStopwatch = useCallback(() => {
    const wasRunning = stopwatchRef.current.running;
    setStopwatch((prev) => {
      const willRun = !prev.running;
      showFlash("stopwatch", willRun ? "play" : "pause");
      const next: StopwatchState = willRun
        ? {
            running: true,
            segmentStartedAt: Date.now(),
            accumulatedMs: prev.accumulatedMs,
          }
        : {
            running: false,
            segmentStartedAt: null,
            accumulatedMs: liveStopwatchMs(prev),
          };
      writeStopwatch(next);
      if (willRun) writeHeartbeat();
      return next;
    });
    if (!wasRunning) {
      setSubjectStopwatches((prev) => {
        let changed = false;
        const next: Record<string, StopwatchState> = { ...prev };
        for (const [id, s] of Object.entries(prev)) {
          if (!s.running) continue;
          next[id] = pauseStopwatchState(s);
          changed = true;
        }
        if (!changed) return prev;
        subjectStopwatchesRef.current = next;
        writeSubjectStopwatches(next);
        return next;
      });
    }
    setRuntime((prev) => {
      let updated = wasRunning
        ? pauseLinkedSubjects(prev)
        : resumeLinkedSubjects(prev);
      if (!wasRunning) updated = pauseSidebarTimer(updated);
      if (updated !== prev) writeStored(updated);
      broadcastTimerState(updated, stopwatchRef.current);
      return updated;
    });
  }, [showFlash, pauseLinkedSubjects, resumeLinkedSubjects, pauseSidebarTimer, broadcastTimerState]);

  const resetStopwatch = useCallback(() => {
    const next = DEFAULT_STOPWATCH;
    delete focusCreditedStopwatchRef.current["__sidebar_sw"];
    writeStopwatch(next);
    setStopwatch(next);
    broadcastTimerState(undefined, next);
  }, [broadcastTimerState]);

  const secondsForSidebar = liveSeconds(
    runtime[SIDEBAR_TIMER_ID],
    sidebarTimerMinutes,
  );

  const toggleSidebarTimer = useCallback(() => {
    setStopwatch((prev) => {
      if (!prev.running) return prev;
      const next = pauseStopwatchState(prev);
      writeStopwatch(next);
      return next;
    });
    setSubjectStopwatches((prev) => {
      let changed = false;
      const next: Record<string, StopwatchState> = { ...prev };
      for (const [id, s] of Object.entries(prev)) {
        if (!s.running) continue;
        next[id] = pauseStopwatchState(s);
        changed = true;
      }
      if (!changed) return prev;
      subjectStopwatchesRef.current = next;
      writeSubjectStopwatches(next);
      return next;
    });
    setRuntime((prev) => {
      const minutes = sidebarTimerMinutes;
      const current =
        prev[SIDEBAR_TIMER_ID] ??
        ({
          secondsLeft: minutes * 60,
          running: false,
          endsAt: null,
          startedAt: null,
        } satisfies TimerRuntime);
      const left = liveSeconds(current, minutes);
      if (left <= 0 && !current.running) {
        doneRef.current[SIDEBAR_TIMER_ID] = false;
        const full = minutes * 60;
        showFlash(SIDEBAR_TIMER_ID, "play");
        const updated = pauseOthersForSidebar({
          ...prev,
          [SIDEBAR_TIMER_ID]: {
            secondsLeft: full,
            running: true,
            endsAt: Date.now() + full * 1000,
            startedAt: new Date().toISOString(),
          },
        });
        writeStored(updated);
        writeHeartbeat();
        broadcastTimerState(updated, stopwatchRef.current, subjectStopwatchesRef.current);
        return updated;
      }
      const willRun = !current.running;
      showFlash(SIDEBAR_TIMER_ID, willRun ? "play" : "pause");
      let updated: Record<string, TimerRuntime> = {
        ...prev,
        [SIDEBAR_TIMER_ID]: willRun
          ? {
              secondsLeft: left,
              running: true,
              endsAt: Date.now() + left * 1000,
              startedAt: current.startedAt ?? new Date().toISOString(),
            }
          : {
              secondsLeft: left,
              running: false,
              endsAt: null,
              startedAt: current.startedAt,
            },
      };
      if (willRun) updated = pauseOthersForSidebar(updated);
      writeStored(updated);
      if (willRun) writeHeartbeat();
      broadcastTimerState(updated, stopwatchRef.current, subjectStopwatchesRef.current);
      return updated;
    });
  }, [showFlash, sidebarTimerMinutes, pauseOthersForSidebar, broadcastTimerState]);

  const resetSidebarTimer = useCallback(() => {
    doneRef.current[SIDEBAR_TIMER_ID] = false;
    focusCreditedCountdownRef.current[SIDEBAR_TIMER_ID] =
      sidebarTimerMinutes * 60;
    setRuntime((prev) => {
      const updated = {
        ...prev,
        [SIDEBAR_TIMER_ID]: {
          secondsLeft: sidebarTimerMinutes * 60,
          running: false,
          endsAt: null,
          startedAt: null,
        },
      };
      writeStored(updated);
      broadcastTimerState(updated);
      return updated;
    });
  }, [sidebarTimerMinutes, broadcastTimerState]);

  const [conflictState, setConflictState] = useState<{
    activeTimer: ActiveTimerInfo;
    targetName: string;
    onPlay: () => void;
  } | null>(null);

  const getActiveRunningTimer = useCallback(
    (excludeId?: string): ActiveTimerInfo | null => {
      // 1. Cronômetro da lateral
      if (stopwatchRef.current.running && excludeId !== "sidebar_stopwatch") {
        return {
          id: "sidebar_stopwatch",
          name: "Cronômetro Geral",
          type: "stopwatch",
        };
      }

      // 2. Temporizador da lateral
      const sidebar = runtimeRef.current[SIDEBAR_TIMER_ID];
      if (sidebar?.running && excludeId !== SIDEBAR_TIMER_ID) {
        return {
          id: SIDEBAR_TIMER_ID,
          name: sidebarTimerName || "Temporizador Geral",
          type: "timer",
        };
      }

      // 3. Cronômetros livres por matéria
      for (const [sid, sw] of Object.entries(subjectStopwatchesRef.current)) {
        if (
          sw.running &&
          excludeId !== `sub_sw:${sid}` &&
          excludeId !== subjectTimerKey(sid)
        ) {
          const sub = subjectsRef.current.find((s) => s.id === sid);
          return {
            id: `sub_sw:${sid}`,
            name: sub ? `Cronômetro (${sub.name})` : "Cronômetro de Matéria",
            type: "stopwatch",
          };
        }
      }

      // 4. Temporizadores regressivos de matérias e avulsos
      for (const [id, r] of Object.entries(runtimeRef.current)) {
        if (!r.running || id === excludeId) continue;
        if (isSubjectTimerKey(id)) {
          const sid = subjectIdFromKey(id);
          if (excludeId === `sub_sw:${sid}`) continue;
          const sub = subjectsRef.current.find((s) => s.id === sid);
          return {
            id,
            name: sub ? `Temporizador (${sub.name})` : "Temporizador de Matéria",
            type: "timer",
          };
        }
        if (id !== SIDEBAR_TIMER_ID) {
          const t = timers.find((item) => item.id === id);
          return {
            id,
            name: t?.name || "Temporizador",
            type: "timer",
          };
        }
      }

      return null;
    },
    [sidebarTimerName, subjectTimerKey, timers],
  );

  const requestPlay = useCallback(
    ({ targetId, targetName, onPlay }: RequestPlayParams) => {
      const active = getActiveRunningTimer(targetId);
      if (!active) {
        onPlay();
        return;
      }
      setConflictState({
        activeTimer: active,
        targetName,
        onPlay,
      });
    },
    [getActiveRunningTimer],
  );

  const value = useMemo(
    () => ({
      mode,
      setMode,
      runtime,
      flash,
      toggleTimer,
      resetTimer,
      secondsFor,
      subjectTimerKey,
      toggleSubjectTimer,
      resetSubjectTimer,
      addSubjectTimerSeconds,
      secondsForSubject,
      subjectStopwatches,
      stopwatch,
      stopwatchSeconds,
      toggleStopwatch,
      resetStopwatch,
      toggleSidebarTimer,
      resetSidebarTimer,
      secondsForSidebar,
      sidebarTimerName,
      sidebarTimerMinutes,
      clocksReady: ready,
      getActiveRunningTimer,
      requestPlay,
    }),
    [
      mode,
      setMode,
      runtime,
      flash,
      toggleTimer,
      resetTimer,
      secondsFor,
      toggleSubjectTimer,
      resetSubjectTimer,
      addSubjectTimerSeconds,
      secondsForSubject,
      subjectStopwatches,
      stopwatch,
      stopwatchSeconds,
      toggleStopwatch,
      resetStopwatch,
      toggleSidebarTimer,
      resetSidebarTimer,
      secondsForSidebar,
      sidebarTimerName,
      sidebarTimerMinutes,
      ready,
      getActiveRunningTimer,
      requestPlay,
    ],
  );

  return (
    <TimerRuntimeContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={conflictState !== null}
        title="Tempo já em andamento"
        message={`Não é possível ter duas contagens de tempo ao mesmo tempo.\n\nO ${conflictState?.activeTimer.name ?? "tempo atual"} já está contando.\n\nDeseja pausá-lo e iniciar ${conflictState?.targetName ?? "este tempo"}?`}
        confirmLabel="Pausar atual e iniciar"
        cancelLabel="Manter atual"
        confirmVariant="signal"
        onConfirm={() => {
          const fn = conflictState?.onPlay;
          setConflictState(null);
          fn?.();
        }}
        onCancel={() => {
          setConflictState(null);
        }}
      />
    </TimerRuntimeContext.Provider>
  );
}

export function useTimerRuntime() {
  const ctx = useContext(TimerRuntimeContext);
  if (!ctx) {
    throw new Error("useTimerRuntime deve estar dentro de TimerRuntimeProvider");
  }
  return ctx;
}
