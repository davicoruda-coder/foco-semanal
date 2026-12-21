import { parseQuestaoTexto } from "./question-variation";
import type { AIVariationMode, QuestaoCaderno } from "./types";

export type QuizQuestionType = "multipla_escolha" | "certo_errado";

/**
 * Questão-Alvo de prova embutida numa questão do quiz: liga a aparição à
 * questão original do Caderno e declara o modo de variação por IA
 * (`ai_variation_mode`) usado no player — ver POST /api/revisao/gerar-variacao.
 */
export interface QuizExamTarget {
  /** id da questão original em questoes_caderno (fonte autoritativa server-side). */
  questaoId: string;
  codigoQuestao: string;
  aiVariationMode: AIVariationMode;
  /** Nº de reinserções na fila já sofridas por esta questão-alvo. */
  retryCount: number;
}

export interface QuizQuestion {
  id: string;
  statement: string;
  type: QuizQuestionType;
  options: string[]; // 4 alternativas (A, B, C, D) ou ["Certo", "Errado"]
  answerIndex: number; // 0..3 ou 0..1
  explanation: string; // Explicação detalhada do gabarito
  subjectId?: string | null;
  subjectName?: string | null;
  /** Presente somente em questões vindas de Questões-Alvo do Caderno. */
  examTarget?: QuizExamTarget;
}

export type QuizSourceType =
  | "base_interna"
  | "texto"
  | "pdf"
  | "imagem"
  | "questoes_alvo";

export interface QuizSession {
  id: string;
  title: string;
  sourceType: QuizSourceType;
  subjectName?: string;
  questions: QuizQuestion[];
  userAnswers: Record<string, number>; // questionId -> selectedIndex
  createdAt: string;
  completedAt?: string | null;
  totalQuestions: number;
  correctCount: number;
  scorePercentage: number;
}

/* ------------------------------------------------------------------ */
/*  Sessão de treino a partir das Questões-Alvo do Caderno              */
/* ------------------------------------------------------------------ */

/**
 * true quando a questão-alvo pode ser jogada no player: múltipla escolha
 * com ≥2 alternativas e gabarito identificado no texto (o parser local
 * extrai a estrutura sem gastar IA — ver question-variation.ts).
 */
export function isPlayableExamTarget(q: QuestaoCaderno): boolean {
  if (!q.is_exam_target || !q.enunciado_texto.trim()) return false;
  const est = parseQuestaoTexto(q.enunciado_texto, q.aprendizado_chave);
  return (
    est.formato === "multipla_escolha" &&
    est.alternativas.length >= 2 &&
    est.answerIndex !== null
  );
}

/**
 * Monta uma sessão de quiz a partir das Questões-Alvo do Caderno (sem IA
 * para gerar — o texto já é a questão). No player, cada aparição com
 * `ai_variation_mode !== 'none'` busca uma variação via
 * /api/revisao/gerar-variacao.
 */
export function buildExamTargetSession(
  questoes: QuestaoCaderno[],
  subjectName?: string,
): QuizSession | null {
  const questions: QuizQuestion[] = [];

  for (const q of questoes) {
    if (!isPlayableExamTarget(q)) continue;
    const est = parseQuestaoTexto(q.enunciado_texto, q.aprendizado_chave);
    questions.push({
      id: `alvo_${q.id}`,
      statement: est.enunciado,
      type: "multipla_escolha",
      options: est.alternativas,
      answerIndex: est.answerIndex as number,
      explanation: est.comentario || q.aprendizado_chave,
      subjectId: null,
      subjectName: q.disciplina || null,
      examTarget: {
        questaoId: q.id,
        codigoQuestao: q.codigo_questao,
        aiVariationMode: q.ai_variation_mode,
        retryCount: 0,
      },
    });
  }

  if (questions.length === 0) return null;

  return {
    id: `quiz_${Date.now()}`,
    title: subjectName
      ? `Questões-Alvo: ${subjectName}`
      : "Treino de Questões-Alvo",
    sourceType: "questoes_alvo",
    subjectName: subjectName || undefined,
    questions,
    userAnswers: {},
    createdAt: new Date().toISOString(),
    totalQuestions: questions.length,
    correctCount: 0,
    scorePercentage: 0,
  };
}
