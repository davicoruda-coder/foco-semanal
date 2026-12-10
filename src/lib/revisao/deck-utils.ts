/* ------------------------------------------------------------------ */
/*  Helpers de decks da Revisão (sem UI)                                */
/* ------------------------------------------------------------------ */

import type { Flashcard } from "./types";

/**
 * Cards de um deck por nome — mesma regra usada na listagem, na exclusão
 * e na renomeação: casa a disciplina do card (IA/manual) OU a disciplina
 * da questão vinculada (caderno), ignorando maiúsculas/minúsculas.
 */
export function filterDeckCards(
  cards: Flashcard[],
  deckNomeLower: string,
): Flashcard[] {
  return cards.filter((c) => {
    const discQ =
      typeof c?.questao?.disciplina === "string"
        ? c.questao.disciplina.toLowerCase()
        : "";
    const discF =
      typeof c?.disciplina === "string" ? c.disciplina.toLowerCase() : "";
    return (
      (discQ && discQ === deckNomeLower) || (discF && discF === deckNomeLower)
    );
  });
}
