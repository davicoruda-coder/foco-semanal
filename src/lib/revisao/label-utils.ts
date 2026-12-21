/* ------------------------------------------------------------------ */
/*  Rótulos (matéria/deck) da Revisão: normalização e duplicidade      */
/* ------------------------------------------------------------------ */

/**
 * Normaliza um rótulo (matéria/deck) para comparação: remove acentos,
 * converte para minúsculas, colapsa espaços extras e aplica trim.
 * "Matemática  Avançada" e "matematica avancada" são o mesmo rótulo.
 */
export function normalizeDeckLabel(text: string): string {
  return (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Rótulo conhecido de matéria/deck, com flags de estado para o aviso. */
export interface DeckLabelInfo {
  nome: string;
  /** Deck com revisão diária pausada. */
  paused?: boolean;
  /** Deck excluído/oculto — não listado, mas também não duplicável. */
  archived?: boolean;
}

export interface DeckLabelConflict {
  /** Match exato após normalização — não permitir duplicar. */
  exact: DeckLabelInfo | null;
  /** Rótulos muito parecidos — sugestão discreta, criação permitida. */
  similar: DeckLabelInfo[];
}

/** Distância de Levenshtein (edição) entre duas strings curtas. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Rótulos "muito parecidos": um contém o outro (mín. 4 caracteres) ou a
 * distância de edição é ≤ 25% do comprimento — pega erros de digitação,
 * acentos trocados e nomes quase idênticos sem falsos positivos curtos.
 */
function isSimilarLabel(a: string, b: string): boolean {
  const minLen = Math.min(a.length, b.length);
  if (minLen >= 4 && (a.includes(b) || b.includes(a))) return true;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen >= 5) {
    const limit = Math.floor(maxLen * 0.25);
    if (limit <= 0) return false;
    return levenshtein(a, b) <= limit;
  }
  return false;
}

/**
 * Procura conflitos do rótulo digitado contra os rótulos conhecidos
 * (incluindo pausados e arquivados):
 *  - `exact`: match exato após normalização (acentos/caixa/espaços);
 *  - `similar`: parecidos, apenas como sugestão (máx. 3, mais próximo
 *    primeiro).
 */
export function findDeckLabelConflicts(
  query: string,
  candidates: readonly DeckLabelInfo[],
): DeckLabelConflict {
  const q = normalizeDeckLabel(query);
  if (!q) return { exact: null, similar: [] };

  let exact: DeckLabelInfo | null = null;
  const scored: Array<{ info: DeckLabelInfo; dist: number }> = [];

  for (const c of candidates) {
    const n = normalizeDeckLabel(c.nome);
    if (!n) continue;
    if (n === q) {
      // Mantém o primeiro da lista (prioridade das fontes do provider)
      if (!exact) exact = c;
      continue;
    }
    if (isSimilarLabel(q, n)) {
      scored.push({ info: c, dist: levenshtein(q, n) });
    }
  }

  scored.sort(
    (a, b) =>
      a.dist - b.dist || a.info.nome.localeCompare(b.info.nome, "pt-BR"),
  );

  return {
    exact,
    similar: scored.slice(0, 3).map((s) => s.info),
  };
}
