import type { Subject } from "@/lib/types";

export const SUCCESSION_STORAGE_KEY = "foco_semanal_subject_succession_v1";
export const SUCCESSION_EVENT = "foco-subject-succession-changed";

/** Mapa `queuedSubjectId -> targetSubjectId` ("depois da matéria X, entra a matéria Y"). */
export type SubjectSuccessionMap = Record<string, string>;

export function readSubjectSuccession(): SubjectSuccessionMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(SUCCESSION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: SubjectSuccessionMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === "string" && typeof v === "string" && k && v && k !== v) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function writeSubjectSuccession(map: SubjectSuccessionMap): SubjectSuccessionMap {
  if (typeof window === "undefined") return map;
  try {
    localStorage.setItem(SUCCESSION_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(SUCCESSION_EVENT, { detail: map }));
  } catch {
    /* ignore */
  }
  return map;
}

export function setSubjectSuccession(
  queuedSubjectId: string,
  afterSubjectId: string | null,
): SubjectSuccessionMap {
  const current = readSubjectSuccession();
  const next = { ...current };
  if (!afterSubjectId || afterSubjectId === queuedSubjectId) {
    delete next[queuedSubjectId];
  } else {
    next[queuedSubjectId] = afterSubjectId;
  }
  return writeSubjectSuccession(next);
}

export function removeSubjectFromSuccession(subjectId: string): SubjectSuccessionMap {
  const current = readSubjectSuccession();
  let changed = false;
  const next: SubjectSuccessionMap = {};
  for (const [queuedId, targetId] of Object.entries(current)) {
    if (queuedId === subjectId || targetId === subjectId) {
      changed = true;
      continue;
    }
    next[queuedId] = targetId;
  }
  return changed ? writeSubjectSuccession(next) : current;
}

/** Retorna as matérias inativas vinculadas para entrar após `targetSubjectId`, em ordem do ciclo. */
export function getQueuedAfterSubject(
  targetSubjectId: string,
  subjects: Subject[],
  map: SubjectSuccessionMap,
): Subject[] {
  return subjects
    .filter((s) => s.active === false && map[s.id] === targetSubjectId)
    .sort((a, b) => a.cycle_order - b.cycle_order || a.name.localeCompare(b.name, "pt-BR"));
}
