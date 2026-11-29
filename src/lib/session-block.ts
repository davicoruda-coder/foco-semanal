import type { Subject } from "@/lib/types";

export type RestMode = "proportional" | "fixed";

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
};

export const DEFAULT_BLOCK_RANGE: BlockRangeSettings = {
  targetMinutes: 40,
  minMinutes: 35,
  maxMinutes: 50,
  restMinutes: 10,
  restMode: "proportional",
  maxContinuousMinutes: 90,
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
    const min = clampInt(parsed.minMinutes ?? base.minMinutes, 10, 120);
    const max = clampInt(parsed.maxMinutes ?? base.maxMinutes, min, 180);
    const restMode: RestMode =
      parsed.restMode === "fixed" ? "fixed" : "proportional";
    return {
      targetMinutes: clampInt(
        parsed.targetMinutes ?? base.targetMinutes,
        min,
        max,
      ),
      minMinutes: min,
      maxMinutes: max,
      restMinutes: clampInt(
        parsed.restMinutes ?? base.restMinutes,
        1,
        60,
      ),
      restMode,
      maxContinuousMinutes:
        typeof parsed.maxContinuousMinutes === "number"
          ? clampInt(parsed.maxContinuousMinutes, 0, 240)
          : base.maxContinuousMinutes,
    };
  } catch {
    return base;
  }
}

export function writeBlockRange(settings: BlockRangeSettings) {
  if (typeof window === "undefined") return;
  const min = clampInt(settings.minMinutes, 10, 120);
  const max = clampInt(settings.maxMinutes, min, 180);
  const restMode: RestMode =
    settings.restMode === "fixed" ? "fixed" : "proportional";
  const next: BlockRangeSettings = {
    minMinutes: min,
    maxMinutes: max,
    targetMinutes: clampInt(settings.targetMinutes, min, max),
    restMinutes: clampInt(settings.restMinutes, 1, 60),
    restMode,
    maxContinuousMinutes: clampInt(settings.maxContinuousMinutes ?? 90, 0, 240),
  };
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
      if (sum >= minMinutes) break;
      continue;
    }

    // Se s for a mesma matéria que a anterior:
    if (s.id === pack[pack.length - 1].id) {
      let foundAlt = false;
      for (let j = i + 1; j < queue.length; j++) {
        if (usedIndices.has(j)) continue;
        const alt = queue[j];
        if (alt.id !== pack[pack.length - 1].id) {
          const altM = subjectMinutes(alt);
          if (sum + altM <= maxMinutes) {
            pack.push(alt);
            usedIndices.add(j);
            sum += altM;
            foundAlt = true;
            break;
          }
        }
      }
      if (foundAlt) {
        if (sum >= targetMinutes) break;
        continue;
      }
      // Se não encontrou alternativa diferente que caiba, encerra o bloco para nunca repetir a mesma matéria consecutivamente
      break;
    }

    if (sum + m > maxMinutes) break;
    pack.push(s);
    usedIndices.add(i);
    sum += m;
    if (sum >= targetMinutes) break;
  }

  return pack;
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
