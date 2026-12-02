import type { Subject } from "@/lib/types";

export type RestMode = "proportional" | "fixed";

export type BlockMode = "range" | "custom_count";

export type BlockRangeSettings = {
  /** Meta do bloco (minutos). */
  targetMinutes: number;
  /** Mínimo aceitável do bloco. */
  minMinutes: number;
  /** Máximo aceitável do bloco. */
  maxMinutes: number;
  /** Descanso fixo após o bloco (minutos). */
  restMinutes: number;
  /** Modo de descanso: proporcional ao bloco estudado ou fixo. */
  restMode: RestMode;
  /** Limite de foco contínuo recomendado em minutos (padrão: 90 min / 1h30). 0 desativa. */
  maxContinuousMinutes: number;
  /** Modo de montagem do bloco: por faixa/tempo da matéria ("range") ou por quantidade e tempo editáveis ("custom_count"). */
  blockMode?: BlockMode;
  /** Quantidade de matérias por sessão quando blockMode === "custom_count". */
  customSubjectCount?: number;
  /** Minutos por matéria quando blockMode === "custom_count". */
  customMinutesPerSubject?: number;
  /** Ativa orçamento diário opcional de horas por dia da semana (referência e teto suave). */
  dailyGoalEnabled?: boolean;
  /** Orçamento diário em minutos para cada dia da semana [Seg..Dom]. 0 = descanso. */
  dailyGoalMinutes?: number[];
};

export const DEFAULT_DAILY_GOAL_MINUTES = [240, 240, 240, 240, 240, 180, 0];

export const DEFAULT_BLOCK_RANGE: BlockRangeSettings = {
  targetMinutes: 40,
  minMinutes: 35,
  maxMinutes: 50,
  restMinutes: 10,
  restMode: "proportional",
  maxContinuousMinutes: 90,
  blockMode: "range",
  customSubjectCount: 2,
  customMinutesPerSubject: 20,
  dailyGoalEnabled: false,
  dailyGoalMinutes: [...DEFAULT_DAILY_GOAL_MINUTES],
};

const RANGE_KEY = "foco_semanal_block_range_v1";

export function clampInt(n: number, min: number, max: number) {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

/**
 * Calcula os minutos de pausa recomendados conforme o tempo estudado:
 * - Modo "fixed": usa `settings.restMinutes` (garantindo mínimo de 15m no alerta ultradiano).
 * - Modo "proportional": escala conforme evidência de micro-pausas e ritmo ultradiano:
 *   <= 30m -> 5m | 31–45m -> 10m | 46–65m -> 15m | > 65m ou fadiga (90m) -> 20m.
 */
export function computeRestMinutes(
  studiedMinutes: number,
  settings: Pick<BlockRangeSettings, "restMinutes" | "restMode" | "maxContinuousMinutes">,
  isUltradianAlert = false,
): number {
  if (settings.restMode === "fixed") {
    if (isUltradianAlert) {
      return clampInt(Math.max(settings.restMinutes, 15), 1, 60);
    }
    return clampInt(settings.restMinutes, 1, 60);
  }

  if (isUltradianAlert || studiedMinutes > 65) return 20;
  if (studiedMinutes >= 46) return 15;
  if (studiedMinutes >= 31) return 10;
  return 5;
}

function normalizeDailyGoals(
  raw: number[] | undefined,
  fallback: number[],
): number[] {
  const src = Array.isArray(raw) && raw.length === 7 ? raw : fallback;
  return Array.from({ length: 7 }, (_, i) => clampInt(src[i] ?? 0, 0, 960));
}

function normalizeBlockRange(
  raw: Partial<BlockRangeSettings>,
  base: BlockRangeSettings,
): BlockRangeSettings {
  const min = clampInt(raw.minMinutes ?? base.minMinutes, 10, 120);
  const max = clampInt(raw.maxMinutes ?? base.maxMinutes, min, 180);
  const restMode: RestMode =
    raw.restMode === "fixed" ? "fixed" : "proportional";
  const blockMode: BlockMode =
    raw.blockMode === "custom_count" ? "custom_count" : "range";
  const customSubjectCount = clampInt(
    raw.customSubjectCount ?? base.customSubjectCount ?? 2,
    1,
    6,
  );
  const customMinutesPerSubject = clampInt(
    raw.customMinutesPerSubject ?? base.customMinutesPerSubject ?? 20,
    5,
    120,
  );
  const targetMinutes =
    blockMode === "custom_count"
      ? clampInt(customSubjectCount * customMinutesPerSubject, 5, 720)
      : clampInt(raw.targetMinutes ?? base.targetMinutes, min, max);
  const dailyGoalEnabled = Boolean(
    raw.dailyGoalEnabled ?? base.dailyGoalEnabled ?? false,
  );
  const dailyGoalMinutes = normalizeDailyGoals(
    raw.dailyGoalMinutes,
    base.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL_MINUTES,
  );

  return {
    targetMinutes,
    minMinutes: min,
    maxMinutes: max,
    restMinutes: clampInt(raw.restMinutes ?? base.restMinutes, 1, 60),
    restMode,
    maxContinuousMinutes:
      typeof raw.maxContinuousMinutes === "number"
        ? clampInt(raw.maxContinuousMinutes, 0, 240)
        : base.maxContinuousMinutes,
    blockMode,
    customSubjectCount,
    customMinutesPerSubject,
    dailyGoalEnabled,
    dailyGoalMinutes,
  };
}

/** Retorna a meta/orçamento do dia em minutos (0 se desativado ou dia de descanso). */
export function getDayGoalMinutes(
  settings: Pick<BlockRangeSettings, "dailyGoalEnabled" | "dailyGoalMinutes">,
  dayIndex: number,
): number {
  if (!settings.dailyGoalEnabled) return 0;
  const list = settings.dailyGoalMinutes;
  if (!Array.isArray(list) || dayIndex < 0 || dayIndex > 6) return 0;
  return clampInt(list[dayIndex] ?? 0, 0, 960);
}

/** Formata minutos de orçamento diário de forma amigável em horas decimais (ex.: 4h, 4,5h). */
export function formatGoalMinutes(minutes: number): string {
  if (minutes <= 0) return "Descanso";
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  if (minutes % 30 === 0) {
    return `${(minutes / 60).toFixed(1).replace(".", ",")}h`;
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function readBlockRange(
  focusMinutes?: number,
  restMinutes?: number,
  maxContinuousMinutes?: number,
): BlockRangeSettings {
  const base = { ...DEFAULT_BLOCK_RANGE };
  if (typeof focusMinutes === "number") {
    base.targetMinutes = clampInt(focusMinutes, 15, 180);
  }
  if (typeof restMinutes === "number") {
    base.restMinutes = clampInt(restMinutes, 1, 60);
  }
  if (typeof maxContinuousMinutes === "number") {
    base.maxContinuousMinutes = clampInt(maxContinuousMinutes, 0, 240);
  }
  if (typeof window === "undefined") return base;
  try {
    const raw = localStorage.getItem(RANGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<BlockRangeSettings>;
    return normalizeBlockRange(parsed, base);
  } catch {
    return base;
  }
}

export function writeBlockRange(settings: BlockRangeSettings) {
  if (typeof window === "undefined") return;
  const next = normalizeBlockRange(settings, DEFAULT_BLOCK_RANGE);
  try {
    localStorage.setItem(RANGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

/** Minutos efetivos da matéria (mín. 1). */
export function subjectMinutes(s: Pick<Subject, "study_minutes">) {
  return Math.max(1, Math.floor(s.study_minutes ?? 25));
}

/**
 * Seleciona matérias da fila garantindo alternância (nunca repete a mesma matéria
 * consecutivamente se houver outra disponível), respeitando critério de encaixe e parada.
 */
function selectSubjectsWithAlternation(
  queue: Subject[],
  canFit: (candidate: Subject, currentSum: number, currentCount: number) => boolean,
  shouldStopAfterPick: (currentSum: number, currentCount: number) => boolean,
): Subject[] {
  if (queue.length === 0) return [];

  const pack: Subject[] = [];
  let sum = 0;
  const usedIndices = new Set<number>();

  for (let i = 0; i < queue.length; i++) {
    if (usedIndices.has(i)) continue;
    const s = queue[i];
    const m = subjectMinutes(s);

    if (pack.length === 0) {
      pack.push(s);
      usedIndices.add(i);
      sum = m;
      if (shouldStopAfterPick(sum, pack.length)) break;
      continue;
    }

    if (s.id === pack[pack.length - 1].id) {
      let foundAlt = false;
      for (let j = i + 1; j < queue.length; j++) {
        if (usedIndices.has(j)) continue;
        const alt = queue[j];
        if (alt.id !== pack[pack.length - 1].id && canFit(alt, sum, pack.length)) {
          pack.push(alt);
          usedIndices.add(j);
          sum += subjectMinutes(alt);
          foundAlt = true;
          break;
        }
      }
      if (foundAlt) {
        if (shouldStopAfterPick(sum, pack.length)) break;
        continue;
      }
      break;
    }

    if (!canFit(s, sum, pack.length)) break;
    pack.push(s);
    usedIndices.add(i);
    sum += m;
    if (shouldStopAfterPick(sum, pack.length)) break;
  }

  return pack;
}

/**
 * Agrupa as próximas matérias da fila até caber na faixa min–max,
 * preferindo parar perto da meta. Sempre inclui ao menos uma.
 * Matéria sozinha maior que o máximo entra sozinha.
 * Garante alternância: nunca insere a mesma matéria consecutivamente se houver
 * matérias diferentes disponíveis na fila.
 */
export function packStudyBlock(
  queue: Subject[],
  minMinutes: number,
  maxMinutes: number,
  targetMinutes: number,
): Subject[] {
  return selectSubjectsWithAlternation(
    queue,
    (candidate, currentSum) => currentSum + subjectMinutes(candidate) <= maxMinutes,
    (currentSum, currentCount) =>
      currentCount === 1 ? currentSum >= minMinutes : currentSum >= targetMinutes,
  );
}

/**
 * Monta um bloco com quantidade fixa de matérias e duração uniforme editável por matéria,
 * sem sobrescrever o tempo cadastrado originalmente na lista de matérias.
 */
export function packCustomCountBlock(
  queue: Subject[],
  subjectCount: number,
  minutesPerSubject: number,
): Subject[] {
  const count = clampInt(subjectCount, 1, 6);
  const perSubject = clampInt(minutesPerSubject, 5, 120);
  const picked = selectSubjectsWithAlternation(
    queue,
    (_candidate, _sum, currentCount) => currentCount < count,
    (_sum, currentCount) => currentCount >= count,
  );
  return picked.map((s) => ({
    ...s,
    study_minutes: perSubject,
  }));
}

/** Monta o próximo bloco respeitando o perfil ativo (`range` ou `custom_count`). */
export function buildSessionBlock(
  queue: Subject[],
  settings: BlockRangeSettings,
): Subject[] {
  if (settings.blockMode === "custom_count") {
    return packCustomCountBlock(
      queue,
      settings.customSubjectCount ?? 2,
      settings.customMinutesPerSubject ?? 20,
    );
  }
  return packStudyBlock(
    queue,
    settings.minMinutes,
    settings.maxMinutes,
    settings.targetMinutes,
  );
}

export function blockTotalMinutes(subjects: Subject[]) {
  return subjects.reduce((acc, s) => acc + subjectMinutes(s), 0);
}

export function formatBlockSummary(subjects: Subject[]) {
  if (subjects.length === 0) return "Nenhuma matéria na fila";
  const names = subjects.map((s) => s.name);
  const label =
    names.length <= 2
      ? names.join(" + ")
      : `${names[0]} + ${names[1]} +${names.length - 2}`;
  const total = blockTotalMinutes(subjects);
  return `${label} · ~${total} min`;
}
