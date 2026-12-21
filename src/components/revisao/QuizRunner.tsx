"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  BookMarked,
  Check,
  CheckCircle2,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { useRevisao } from "@/components/revisao/RevisaoProvider";
import { FormattedRuleText, MathInlineText } from "./FormattedRuleText";
import { saveQuizSession } from "@/lib/revisao/quiz-store";
import {
  AI_VARIATION_MODE_LABEL,
  isAIVariationMode,
  type AIVariationMode,
} from "@/lib/revisao/types";
import type { QuizQuestion, QuizSession } from "@/lib/revisao/quiz-types";

interface QuizRunnerProps {
  session: QuizSession;
  onExit: () => void;
  onRestart: () => void;
}

/** Máximo de reinserções de uma questão-alvo na mesma sessão. */
const MAX_EXAM_TARGET_RETRIES = 2;

/**
 * Metadados da instância de variação exibida — vindos de
 * POST /api/revisao/gerar-variacao (QuestaoVariationInstance).
 */
interface VariationMeta {
  modeUsed: AIVariationMode;
  fallbackReason: string;
  verificadoPeloCritico: boolean;
  answerInferred: boolean;
}

/** id base da aparição (retries usam `${baseId}#r${n}`). */
function baseQuestionId(id: string): string {
  return id.split("#r")[0];
}

/** Última aparição respondida por questão base — usado no score final. */
function computeUniqueResults(
  questions: QuizQuestion[],
  userAnswers: Record<string, number>,
): { total: number; correct: number } {
  const lastById = new Map<string, QuizQuestion>();
  for (const q of questions) {
    if (userAnswers[q.id] === undefined) continue; // aparição não respondida
    lastById.set(baseQuestionId(q.id), q);
  }
  let correct = 0;
  for (const q of lastById.values()) {
    if (userAnswers[q.id] === q.answerIndex) correct++;
  }
  return { total: lastById.size, correct };
}

export function QuizRunner({ session: initialSession, onExit, onRestart }: QuizRunnerProps) {
  const { addStudySession } = useApp();
  const { addFlashcardManual, addQuestao } = useRevisao();

  const [session, setSession] = useState<QuizSession>(initialSession);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [isAnswered, setIsAnswered] = useState(false);
  const [isFinished, setIsFinished] = useState(Boolean(initialSession.completedAt));

  // Metadados da variação exibida na aparição atual (POST /api/revisao/gerar-variacao).
  // Resetados em handleNext ao avançar — o loading é derivado, não guardado
  const [variationMeta, setVariationMeta] = useState<VariationMeta | null>(null);

  // Rastreamento de ações pós-erro para cada questão
  const [addedToCaderno, setAddedToCaderno] = useState<Record<string, boolean>>({});
  const [addedToCards, setAddedToCards] = useState<Record<string, boolean>>({});

  const startTimeRef = useState(() => Date.now())[0];

  const currentQ: QuizQuestion | undefined = session.questions[currentIndex];
  const currentTarget = currentQ?.examTarget;

  // Cópia prístina (pré-variação) das questões da sessão: reinserções de
  // questão-alvo partem do conteúdo original, não da variação exibida
  const pristineQuestionsRef = useRef<QuizQuestion[]>(initialSession.questions);

  // Loading derivado: aparição com variação ativa cuja instância ainda não chegou
  const variationLoading =
    Boolean(currentTarget && currentTarget.aiVariationMode !== "none") &&
    variationMeta === null;

  /* ---------------------------------------------------------------- */
  /*  Questões-Alvo: busca a instância de variação a cada aparição     */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const q = session.questions[currentIndex];
    const target = q?.examTarget;
    if (!q || !target || target.aiVariationMode === "none") return;

    let cancelled = false;

    (async () => {
      try {
        const res = await fetch("/api/revisao/gerar-variacao", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ questao_id: target.questaoId }),
        });
        const data = await res.json().catch(() => null);
        if (cancelled) return;

        if (res.ok && data?.success && data.variation) {
          const v = data.variation;
          setVariationMeta({
            // Normaliza o modo antes de entrar no estado (defesa contra
            // payload inesperado — convenção normalize* do projeto)
            modeUsed: isAIVariationMode(v.mode_used) ? v.mode_used : "none",
            fallbackReason:
              typeof v.fallback_reason === "string" ? v.fallback_reason : "",
            verificadoPeloCritico: Boolean(v.verificado_pelo_critico),
            answerInferred: Boolean(v.answer_inferred),
          });
          // Aplica a variação na aparição atual (enunciado/opções/gabarito/
          // comentário) — apenas se ainda não foi respondida: quem respondeu
          // antes da variação chegar treinou pela questão original, e a
          // resposta registrada vale para o conteúdo que viu de fato
          setSession((prev) => {
            if (prev.userAnswers[q.id] !== undefined) return prev;
            const questions = [...prev.questions];
            const idx = questions.findIndex((item) => item.id === q.id);
            if (idx < 0) return prev;
            const answerIndex =
              typeof v.answerIndex === "number" && v.answerIndex >= 0
                ? v.answerIndex
                : questions[idx].answerIndex;
            questions[idx] = {
              ...questions[idx],
              statement: v.statement || questions[idx].statement,
              options:
                Array.isArray(v.options) && v.options.length > 0
                  ? v.options
                  : questions[idx].options,
              answerIndex,
              explanation: v.explanation || questions[idx].explanation,
            };
            return { ...prev, questions };
          });
        } else {
          // Fallback seguro: segue com a questão original
          setVariationMeta({
            modeUsed: "none",
            fallbackReason:
              (data && typeof data.error === "string" && data.error) ||
              "Variação indisponível no momento — questão original exibida",
            verificadoPeloCritico: false,
            answerInferred: false,
          });
        }
      } catch {
        if (cancelled) return;
        setVariationMeta({
          modeUsed: "none",
          fallbackReason: "Falha de rede ao buscar variação — questão original exibida",
          verificadoPeloCritico: false,
          answerInferred: false,
        });
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, currentQ?.id]);

  const handleSelectOption = (idx: number) => {
    if (isAnswered || !currentQ) return;
    setSelectedOption(idx);
    setIsAnswered(true);

    const isCorrect = idx === currentQ.answerIndex;
    const nextAnswers = { ...session.userAnswers, [currentQ.id]: idx };

    // Questão-Alvo errada com variação ativa: reinserida no fim da fila a
    // partir do conteúdo ORIGINAL — a nova aparição busca outra instância
    // em /api/revisao/gerar-variacao, treinando o raciocínio e não a
    // posição da letra. Modo "none" não reinseriria nada de novo (o aluno
    // acabou de ver o gabarito); retries têm limite.
    const target = currentQ.examTarget;
    const retryCount = target?.retryCount ?? 0;
    const shouldRetry =
      !isCorrect &&
      target !== undefined &&
      target.aiVariationMode !== "none" &&
      retryCount < MAX_EXAM_TARGET_RETRIES;

    const nextQuestions =
      shouldRetry && target
        ? [
            ...session.questions,
            {
              ...(pristineQuestionsRef.current.find(
                (item) => item.id === baseQuestionId(currentQ.id),
              ) ?? currentQ),
              id: `${baseQuestionId(currentQ.id)}#r${retryCount + 1}`,
              examTarget: { ...target, retryCount: retryCount + 1 },
            },
          ]
        : session.questions;

    // Score derivado da última resposta de cada questão base (sem dupla contagem)
    const { correct } = computeUniqueResults(nextQuestions, nextAnswers);

    const updatedSession: QuizSession = {
      ...session,
      questions: nextQuestions,
      userAnswers: nextAnswers,
      correctCount: correct,
    };
    setSession(updatedSession);
  };

  const handleNext = () => {
    if (currentIndex < session.questions.length - 1) {
      setCurrentIndex((prev) => prev + 1);
      // Limpa completamente a aparição anterior: alternativa, feedback e
      // metadados da variação (o loading é derivado de variationMeta)
      setSelectedOption(null);
      setIsAnswered(false);
      setVariationMeta(null);
    } else {
      finishQuiz();
    }
  };

  const finishQuiz = () => {
    // Score por questão base (retries de questão-alvo não inflam o total —
    // vale a última resposta de cada questão)
    const { total, correct } = computeUniqueResults(
      session.questions,
      session.userAnswers,
    );
    const scorePercentage =
      session.totalQuestions > 0
        ? Math.round((correct / session.totalQuestions) * 100)
        : total > 0
          ? Math.round((correct / total) * 100)
          : 0;
    const nowIso = new Date().toISOString();

    const completed: QuizSession = {
      ...session,
      completedAt: nowIso,
      correctCount: correct,
      scorePercentage,
    };

    setSession(completed);
    setIsFinished(true);
    saveQuizSession(completed);

    // Registra no histórico de sessões de estudo
    const elapsedMinutes = Math.max(1, Math.round((Date.now() - startTimeRef) / 60000));
    try {
      addStudySession({
        subject_id: null,
        subject_name: session.subjectName || "Quiz Inteligente",
        duration_minutes: elapsedMinutes,
        started_at: new Date(startTimeRef).toISOString(),
        ended_at: nowIso,
        mode: "unica",
        completed: true,
      });
    } catch (err) {
      console.warn("Could not save study session for quiz:", err);
    }
  };

  // Enviar questão errada para o Caderno de Erros
  const handleSendToCaderno = async (q: QuizQuestion) => {
    if (addedToCaderno[q.id]) return;
    try {
      await addQuestao({
        disciplina: q.subjectName || "Geral",
        assunto: "Quiz IA",
        banca: "FocoHub IA",
        enunciado_texto: q.statement,
        aprendizado_chave: `Gabarito: ${q.options[q.answerIndex] ?? ""}\n\nExplicação: ${q.explanation}`,
        status_resultado: "erro",
        causa_erro: "teoria",
      });
      setAddedToCaderno((prev) => ({ ...prev, [q.id]: true }));
    } catch (err) {
      console.error("Erro ao enviar para caderno:", err);
    }
  };

  // Criar flashcard a partir da questão errada
  const handleCreateFlashcard = async (q: QuizQuestion) => {
    if (addedToCards[q.id]) return;
    try {
      const correctText = q.options[q.answerIndex] || "";
      await addFlashcardManual(
        q.subjectName || "Geral",
        q.statement,
        `Resposta correta: ${correctText}\n\nExplicação:\n${q.explanation}`,
      );
      setAddedToCards((prev) => ({ ...prev, [q.id]: true }));
    } catch (err) {
      console.error("Erro ao criar flashcard:", err);
    }
  };

  // Se já finalizou, mostra a tela de resumo final
  if (isFinished) {
    // Repeats: só a última aparição respondida de cada questão base conta —
    // aparição não respondida de retry nunca deve listar como errada.
    const lastById = new Map<string, QuizQuestion>();
    for (const q of session.questions) {
      if (session.userAnswers[q.id] === undefined) continue;
      lastById.set(baseQuestionId(q.id), q);
    }
    const wrongQuestions = Array.from(lastById.values()).filter(
      (q) => session.userAnswers[q.id] !== q.answerIndex,
    );

    return (
      <div className="mx-auto max-w-2xl space-y-5 p-3 sm:p-5">
        {/* Card do Desempenho Final */}
        <div className="surface rounded-2xl border border-[var(--line)] p-6 text-center shadow-xs space-y-3">
          <div className="mx-auto grid size-16 place-items-center rounded-2xl bg-[var(--signal-soft)] text-[var(--signal)]">
            <Trophy size={32} />
          </div>
          <h2 className="text-xl font-bold tracking-tight text-[var(--ink)]">
            Quiz Concluído!
          </h2>
          <div className="flex items-center justify-center gap-3 text-sm">
            <span className="rounded-full bg-[color-mix(in_srgb,var(--signal)_12%,var(--surface))] px-3 py-1 font-bold text-[var(--signal)]">
              {session.scorePercentage}% de aproveitamento
            </span>
            <span className="text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
              {session.correctCount} de {session.totalQuestions} acertos
            </span>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onRestart}
              className="flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[color-mix(in_srgb,var(--ink)_5%,transparent)]"
            >
              <RotateCcw size={14} />
              Refazer Quiz
            </button>
            <button
              type="button"
              onClick={onExit}
              className="flex items-center gap-1.5 rounded-xl bg-[var(--signal)] px-5 py-2 text-xs font-semibold text-white shadow-xs hover:opacity-95"
            >
              Concluir e Voltar
            </button>
          </div>
        </div>

        {/* Questões Erradas com Ações Rápidas */}
        {wrongQuestions.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_65%,transparent)] px-1">
              Questões que você errou ({wrongQuestions.length})
            </h3>
            <div className="space-y-3">
              {wrongQuestions.map((q) => (
                <div
                  key={q.id}
                  className="surface rounded-xl border border-rose-500/20 bg-rose-500/5 p-4 space-y-2.5"
                >
                  <p className="text-xs font-semibold text-[var(--ink)] leading-snug">
                    <span className="text-rose-500 font-bold mr-1.5">✕</span>
                    {q.statement}
                  </p>

                  <div className="rounded-lg bg-[var(--surface)] p-2.5 text-xs border border-[var(--line)]">
                    <p className="font-semibold text-emerald-600 dark:text-emerald-400 mb-1">
                      Gabarito: {q.options[q.answerIndex]}
                    </p>
                    <p className="text-[color-mix(in_srgb,var(--ink)_75%,transparent)] leading-relaxed">
                      {q.explanation}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={addedToCaderno[q.id]}
                      onClick={() => handleSendToCaderno(q)}
                      className="flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[color-mix(in_srgb,var(--ink)_5%,transparent)] disabled:opacity-50"
                    >
                      {addedToCaderno[q.id] ? (
                        <>
                          <Check size={13} className="text-emerald-500" />
                          <span>Salvo no Caderno</span>
                        </>
                      ) : (
                        <>
                          <BookMarked size={13} className="text-[var(--signal)]" />
                          <span>+ Caderno de Erros</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={addedToCards[q.id]}
                      onClick={() => handleCreateFlashcard(q)}
                      className="flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[color-mix(in_srgb,var(--ink)_5%,transparent)] disabled:opacity-50"
                    >
                      {addedToCards[q.id] ? (
                        <>
                          <Check size={13} className="text-emerald-500" />
                          <span>Flashcard Criado</span>
                        </>
                      ) : (
                        <>
                          <Sparkles size={13} className="text-amber-500" />
                          <span>+ Criar Flashcard</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (!currentQ) return null;

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-3 sm:p-5">
      {/* Barra de Progresso e Saída */}
      <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-[color-mix(in_srgb,var(--signal)_12%,var(--surface))] px-2.5 py-0.5 text-xs font-bold text-[var(--signal)]">
            Questão {currentIndex + 1} de {session.questions.length}
          </span>
          {session.subjectName && (
            <span className="rounded-full bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink)]">
              {session.subjectName}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onExit}
          className="rounded-lg p-1 text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] hover:text-[var(--ink)]"
          title="Sair do Quiz"
        >
          <X size={18} />
        </button>
      </div>

      {/* Card da Questão */}
      <div className="surface rounded-2xl border border-[var(--line)] p-5 shadow-xs space-y-4">
        {/* Questões-Alvo: badge da aparição + status da variação em exibição */}
        {currentTarget && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 rounded-full border border-[color-mix(in_srgb,var(--warn)_25%,transparent)] bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--warn)]"
              title={`Questão-Alvo de prova — modo: ${AI_VARIATION_MODE_LABEL[currentTarget.aiVariationMode]}`}
            >
              <Target size={11} className="shrink-0" />
              Questão-Alvo
              {currentTarget.retryCount > 0 && (
                <span className="font-normal opacity-80">
                  · {currentTarget.retryCount + 1}ª tentativa
                </span>
              )}
            </span>

            {variationLoading ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] px-2.5 py-0.5 text-[10px] font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                <Loader2 size={11} className="animate-spin" />
                Gerando variação de treino…
              </span>
            ) : variationMeta ? (
              <>
                {variationMeta.modeUsed !== "none" && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-[color-mix(in_srgb,var(--signal)_25%,transparent)] bg-[color-mix(in_srgb,var(--signal)_10%,var(--surface))] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--signal)]"
                    title={
                      variationMeta.verificadoPeloCritico
                        ? "Instância de treino auditada pelo crítico (exatas/lógica)"
                        : "Modo de variação gerado para esta aparição"
                    }
                  >
                    {variationMeta.verificadoPeloCritico && (
                      <ShieldCheck size={11} className="shrink-0" />
                    )}
                    {AI_VARIATION_MODE_LABEL[variationMeta.modeUsed]}
                  </span>
                )}
                {variationMeta.answerInferred && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--warn)_10%,var(--surface))] px-2.5 py-0.5 text-[10px] font-medium text-[var(--warn)]"
                    title="O gabarito original não estava no texto colado; a IA o inferiu nesta variação"
                  >
                    Gabarito inferido pela IA
                  </span>
                )}
                {variationMeta.fallbackReason && (
                  <span
                    className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-[color-mix(in_srgb,var(--warn)_10%,var(--surface))] px-2.5 py-0.5 text-[10px] font-medium text-[var(--warn)]"
                    title={variationMeta.fallbackReason}
                  >
                    <AlertCircle size={11} className="shrink-0" />
                    {variationMeta.fallbackReason}
                  </span>
                )}
              </>
            ) : null}
          </div>
        )}

        <FormattedRuleText
          text={currentQ.statement}
          className="text-sm sm:text-base font-semibold leading-relaxed text-[var(--ink)]"
        />

        {/* Lista de Alternativas */}
        <div className="space-y-2">
          {currentQ.options.map((opt, idx) => {
            let btnStyle =
              "border-[var(--line)] bg-[var(--surface)] hover:bg-[color-mix(in_srgb,var(--ink)_3%,transparent)] text-[var(--ink)]";

            if (isAnswered) {
              if (idx === currentQ.answerIndex) {
                btnStyle =
                  "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold ring-1 ring-emerald-500";
              } else if (idx === selectedOption) {
                btnStyle =
                  "border-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-semibold ring-1 ring-rose-500";
              } else {
                btnStyle =
                  "border-[var(--line)] bg-[var(--surface)] text-[color-mix(in_srgb,var(--ink)_45%,transparent)] opacity-60";
              }
            }

            return (
              <button
                key={idx}
                type="button"
                disabled={isAnswered}
                onClick={() => handleSelectOption(idx)}
                className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left text-xs sm:text-sm transition ${btnStyle}`}
              >
                <span className="mt-0.5 shrink-0">
                  {isAnswered ? (
                    idx === currentQ.answerIndex ? (
                      <CheckCircle2 size={16} className="text-emerald-500" />
                    ) : idx === selectedOption ? (
                      <XCircle size={16} className="text-rose-500" />
                    ) : (
                      <span className="grid size-4 place-items-center rounded-full border border-[var(--line)] text-[10px]" />
                    )
                  ) : (
                    <span className="grid size-4 place-items-center rounded-full border border-[var(--line)] text-[10px]" />
                  )}
                </span>
                <span className="leading-snug"><MathInlineText text={opt} /></span>
              </button>
            );
          })}
        </div>

        {/* Feedback Imediato e Comentário Didático */}
        {isAnswered && (
          <div className="animate-in fade-in slide-in-from-top-2 duration-300 space-y-3 rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--ink)_2%,var(--surface))] p-4">
            <div className="flex items-center gap-2">
              {selectedOption === currentQ.answerIndex ? (
                <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 size={16} /> Você acertou!
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400">
                  <AlertCircle size={16} /> Resposta incorreta
                </span>
              )}
            </div>

            <FormattedRuleText
              text={currentQ.explanation}
              className="text-xs text-[color-mix(in_srgb,var(--ink)_80%,transparent)] leading-relaxed"
            />

            {/* Ações ao errar a questão */}
            {selectedOption !== currentQ.answerIndex && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--line)]">
                <button
                  type="button"
                  disabled={addedToCaderno[currentQ.id]}
                  onClick={() => handleSendToCaderno(currentQ)}
                  className="flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] disabled:opacity-50"
                >
                  {addedToCaderno[currentQ.id] ? (
                    <>
                      <Check size={13} className="text-emerald-500" />
                      <span>Salvo no Caderno</span>
                    </>
                  ) : (
                    <>
                      <BookMarked size={13} className="text-[var(--signal)]" />
                      <span>+ Caderno de Erros</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={addedToCards[currentQ.id]}
                  onClick={() => handleCreateFlashcard(currentQ)}
                  className="flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] disabled:opacity-50"
                >
                  {addedToCards[currentQ.id] ? (
                    <>
                      <Check size={13} className="text-emerald-500" />
                      <span>Flashcard Criado</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={13} className="text-amber-500" />
                      <span>+ Criar Flashcard</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Botão de Avanço */}
        {isAnswered && (
          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={handleNext}
              className="flex items-center gap-1.5 rounded-xl bg-[var(--signal)] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-sm transition hover:opacity-95"
            >
              <span>{currentIndex < session.questions.length - 1 ? "Próxima Questão" : "Ver Resultado"}</span>
              <ArrowRight size={15} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
