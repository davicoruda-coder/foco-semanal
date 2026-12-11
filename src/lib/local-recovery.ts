import { saveDemoData } from "@/lib/demo-store";
import type { AppData } from "@/lib/types";

const LAST_GOOD_KEY = "foco_semanal_last_known_good_v1";
const ROLLING_PREFIX = "foco_semanal_backup_roll_";
const ROLLING_SLOTS = 3;
/**
 * Rotação dos slots rola no máximo uma vez por janela — não a cada save. O
 * last-known-good continua fresco em toda mudança; os slots passam a cobrir
 * um intervalo maior de tempo (melhora o alcance da recuperação) e deixam de
 * fazer 2 getItem + 4 setItem de payloads grandes em cada salvamento.
 */
const ROTATE_MIN_INTERVAL_MS = 60_000;

/** Último dataset já gravado (serializado): pula tudo se nada mudou. */
let lastWrittenRaw: string | null = null;
let lastRotateAt = 0;

/**
 * Grava o backup local. `serialized` aceita a mesma string produzida para o
 * espelho (saveDemoData) para não serializar o dataset duas vezes.
 */
export function rememberLastKnownGood(data: AppData, serialized?: string) {
  if (typeof window === "undefined") return;
  try {
    const raw = serialized ?? JSON.stringify(data);
    // Dataset idêntico ao último gravado: nada novo a preservar — evita
    // reescrever o backup + a rotação inteira à toa.
    if (raw === lastWrittenRaw) return;
    // Mesma forma de {"saved_at":…,"data":…} que sempre gravamos: o timestamp
    // ISO não precisa de escape, então a concatenação é byte-idêntica ao
    // JSON.stringify de antes — sem re-serializar o dataset.
    const payload = `{"saved_at":"${new Date().toISOString()}","data":${raw}}`;
    localStorage.setItem(LAST_GOOD_KEY, payload);
    const now = Date.now();
    if (now - lastRotateAt >= ROTATE_MIN_INTERVAL_MS) {
      lastRotateAt = now;
      // Rotação simples das últimas 3 cópias
      for (let i = ROLLING_SLOTS - 1; i >= 1; i -= 1) {
        const prev = localStorage.getItem(`${ROLLING_PREFIX}${i}`);
        if (prev) localStorage.setItem(`${ROLLING_PREFIX}${i + 1}`, prev);
      }
      localStorage.setItem(`${ROLLING_PREFIX}1`, payload);
    }
    lastWrittenRaw = raw;
  } catch {
    /* quota / private mode */
  }
}

export function loadLastKnownGood(): AppData | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(LAST_GOOD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: AppData };
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

/**
 * Grava espelho local + backup last-known-good com UMA única serialização do
 * dataset. Boot e re-sync de visibilidade chamavam saveDemoData e
 * rememberLastKnownGood em sequência — dois JSON.stringify do dataset
 * inteiro, mais a rotação cheia de localStorage, por evento.
 */
export function persistLocalSnapshot(data: AppData) {
  if (typeof window === "undefined") return;
  const raw = JSON.stringify(data);
  saveDemoData(data, raw);
  rememberLastKnownGood(data, raw);
}
