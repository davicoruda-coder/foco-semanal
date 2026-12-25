"use client";

import { useMemo } from "react";
import { Play, Plus, Target } from "lucide-react";
import { useRevisao } from "./RevisaoProvider";
import { CadernoList } from "./CadernoList";
import {
  buildExamTargetSession,
  isPlayableExamTarget,
} from "@/lib/revisao/quiz-types";
import type { QuizSession } from "@/lib/revisao/quiz-types";

interface AlvosTabContentProps {
  /** Abre a captura rápida pré-marcada como Questão-Alvo (permutation). */
  onNewAlvo: () => void;
  /** Abre o QuizCreatorModal pré-selecionado em Base Interna → Alvos. */
  onOpenQuizCreator: () => void;
  /** Recebe a sessão pronta para o QuizRunner assumir a tela. */
  onQuizReady: (session: QuizSession) => void;
  /** Repasse do CTA "Gerar flashcards com IA" das fichas do CadernoList. */
  onGenerateWithAI?: (texto: string, disciplina: string) => void;
}

/**
 * Aba "Alvos" da página Revisão: centraliza cadastro e treino de
 * Questões-Alvo. Reaproveita 100% da lógica da Etapa 3 — listagem via
 * `CadernoList` (filtrada por `is_exam_target`, com navegação em dois
 * níveis: grade de pastas/matérias → fichas da matéria com espiral),
 * captura via `QuickCaptureForm` (pré-marcada pela página) e treino via
 * `buildExamTargetSession` + `QuizRunner` — sem estado duplicado.
 */
export function AlvosTabContent({
  onNewAlvo,
  onOpenQuizCreator,
  onQuizReady,
  onGenerateWithAI,
}: AlvosTabContentProps) {
  const { questoes, questoesLoading } = useRevisao();

  const alvos = useMemo(
    () => questoes.filter((q) => q.is_exam_target === true),
    [questoes],
  );

  // Alvos jogáveis: múltipla escolha com alternativas + gabarito no
  // enunciado (ver isPlayableExamTarget) — base do treino no player
  const alvosJogaveis = useMemo(
    () => alvos.filter(isPlayableExamTarget),
    [alvos],
  );

  const handleTreinar = () => {
    if (questoesLoading || alvos.length === 0) return;
    // Caminho direto: monta a sessão localmente (sem IA de geração — a
    // variação de cada aparição é resolvida no player) e abre o QuizRunner
    const session = buildExamTargetSession(alvos);
    if (session) {
      onQuizReady(session);
      return;
    }
    // Nenhum alvo jogável ainda: abre o criador pré-selecionado na aba
    // Alvos, que orienta colar enunciado + alternativas + gabarito
    onOpenQuizCreator();
  };

  const semAlvos = !questoesLoading && alvos.length === 0;

  return (
    <div className="space-y-4">
      {/* Cabeçalho da aba: título + ações principais */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="grid size-8 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--warn)_15%,var(--surface))] text-[var(--warn)] shrink-0">
            <Target size={16} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[var(--ink)]">
              Questões-Alvo
            </h2>
            <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
              {alvos.length > 0
                ? `${alvos.length} ${alvos.length === 1 ? "questão-alvo" : "questões-alvo"} · ${alvosJogaveis.length} ${alvosJogaveis.length === 1 ? "jogável" : "jogáveis"}`
                : "Cadastre questões de prova e treine o raciocínio com variações"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleTreinar}
            disabled={questoesLoading || alvos.length === 0}
            title="Treinar as Questões-Alvo no modo Simulado"
            className="inline-flex items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--warn)] px-4 py-2 text-xs font-semibold text-white dark:text-neutral-950 shadow-xs hover:brightness-110 active:scale-[0.98] transition disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:brightness-100"
          >
            <Play size={15} />
            <span>Treinar Alvos</span>
          </button>
          <button
            type="button"
            onClick={onNewAlvo}
            title="Cadastrar nova Questão-Alvo de prova"
            className="inline-flex items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--signal)] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:opacity-90 active:scale-[0.98] transition"
          >
            <Plus size={15} strokeWidth={2.5} />
            <span className="hidden sm:inline whitespace-nowrap">
              Nova Questão-Alvo
            </span>
            <span className="sm:hidden whitespace-nowrap">Novo Alvo</span>
          </button>
        </div>
      </div>

      {/* Listagem reaproveitada do CadernoList (apenas is_exam_target, em
          modo pastas: grade de matérias → fichas com espiral, sem sidebar) */}
      {semAlvos ? (
        <div className="rounded-[var(--radius)] border border-dashed border-[color-mix(in_srgb,var(--warn)_40%,var(--line))] bg-[var(--surface)] p-8 text-center space-y-3">
          <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] text-[var(--warn)]">
            <Target size={24} />
          </div>
          <div className="max-w-md mx-auto">
            <h3 className="text-sm font-bold text-[var(--ink)]">
              Nenhuma Questão-Alvo cadastrada
            </h3>
            <p className="mt-1 text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)] leading-relaxed">
              Marque como Alvo as questões que você quer dominar na prova. No
              treino, cada aparição pode ser embaralhada ou reescrita pela IA
              conforme o modo escolhido.
            </p>
          </div>
          <button
            type="button"
            onClick={onNewAlvo}
            className="inline-flex items-center gap-1.5 rounded-[var(--radius)] bg-[var(--signal)] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:opacity-90 active:scale-[0.98] transition"
          >
            <Plus size={16} strokeWidth={2.2} />
            <span>Criar Primeira Questão-Alvo</span>
          </button>
        </div>
      ) : (
        <CadernoList
          examTargetOnly
          pastaNavigation
          onGenerateWithAI={onGenerateWithAI}
        />
      )}
    </div>
  );
}
