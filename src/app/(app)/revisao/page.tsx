"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BookMarked,
  Bot,
  ChevronRight,
  Layers,
  ListChecks,
  MessageCircleQuestion,
  Target,
  X,
} from "lucide-react";
import { FlashcardsIcon } from "@/components/FlashcardsIcon";
import { DialogFrame } from "@/components/DialogFrame";
import { RevisaoProvider, useRevisao } from "@/components/revisao/RevisaoProvider";
import { CadernoList } from "@/components/revisao/CadernoList";
import { AlvosTabContent } from "@/components/revisao/AlvosTabContent";
import { QuickCaptureForm } from "@/components/revisao/QuickCaptureForm";
import { FlashcardDeckList } from "@/components/revisao/FlashcardDeckList";
import { AIFlashcardGenerator } from "@/components/revisao/AIFlashcardGenerator";
import { TiraDuvidas } from "@/components/revisao/TiraDuvidas";
import { QuizCreatorModal } from "@/components/revisao/QuizCreatorModal";
import { QuizRunner } from "@/components/revisao/QuizRunner";
import { QuizTabContent } from "@/components/revisao/QuizTabContent";
import type { QuizSession } from "@/lib/revisao/quiz-types";

type TabId = "caderno" | "alvos" | "flashcards" | "quiz" | "tira-duvidas";

/** Preset da modal de captura: Caderno (neutro) ou Alvo (pré-marcado). */
type CapturePreset = "caderno" | "alvo";

function RevisaoContent() {
  const {
    questoes,
    reloadQuestoes,
    reloadFlashcards,
    flashcardsDoDia,
    moduloAtivo,
  } = useRevisao();
  const [activeTab, setActiveTab] = useState<TabId>("caderno");
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [capturePreset, setCapturePreset] = useState<CapturePreset>("caderno");
  const [showAIModal, setShowAIModal] = useState(false);
  const [aiInitialData, setAiInitialData] = useState<{ text?: string; disciplina?: string }>({});

  const [showQuizModal, setShowQuizModal] = useState(false);
  // Preset do criador de quiz: a aba Alvos abre pré-selecionado em
  // Base Interna → Alvos (remount via key aplica a pré-seleção)
  const [quizModalPreset, setQuizModalPreset] = useState<"default" | "alvos">(
    "default",
  );
  const [activeQuizSession, setActiveQuizSession] = useState<QuizSession | null>(null);
  // Força remount do QuizRunner ao refazer: sem isso, o estado interno
  // (respostas, retries de questão-alvo, variações aplicadas) persistia
  const [quizRunKey, setQuizRunKey] = useState(0);

  // Contador discreto da aba Alvos: total de questões-alvo cadastradas
  const alvosCount = useMemo(
    () => questoes.filter((q) => q.is_exam_target === true).length,
    [questoes],
  );

  // Abre a captura com os defaults do contexto de origem
  const openCadernoCapture = () => {
    setCapturePreset("caderno");
    setShowCaptureModal(true);
  };
  const openAlvoCapture = () => {
    setCapturePreset("alvo");
    setShowCaptureModal(true);
  };

  // Handler único de início de sessão (Quiz IA e Treinar Alvos): sempre
  // remonta o runner com estado limpo
  const startQuizSession = (session: QuizSession) => {
    setShowQuizModal(false);
    setQuizRunKey((k) => k + 1);
    setActiveQuizSession({
      ...session,
      userAnswers: {},
      correctCount: 0,
      completedAt: undefined,
    });
  };

  useEffect(() => {
    // Boot coordenado: as duas cargas terminam juntas, sem cascatas
    // intermediárias de render intercaladas
    void Promise.all([reloadQuestoes(), reloadFlashcards()]);
  }, [reloadQuestoes, reloadFlashcards]);

  if (activeQuizSession) {
    return (
      <QuizRunner
        key={quizRunKey}
        session={activeQuizSession}
        onExit={() => setActiveQuizSession(null)}
        onRestart={() => {
          setQuizRunKey((k) => k + 1);
          setActiveQuizSession({
            ...activeQuizSession,
            userAnswers: {},
            correctCount: 0,
            completedAt: undefined,
          });
        }}
      />
    );
  }

  if (!moduloAtivo) {
    return (
      <div className="mx-auto max-w-lg rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] p-8 text-center space-y-3">
        <FlashcardsIcon
          size={36}
          className="mx-auto text-[color-mix(in_srgb,var(--ink)_40%,transparent)]"
        />
        <h2 className="text-base font-semibold text-[var(--ink)]">
          Módulo Revisão Desativado
        </h2>
        <p className="text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)] leading-relaxed">
          O módulo de Estudo Reverso e Flashcards está desativado nas configurações do seu perfil.
        </p>
        <Link
          href="/ajustes"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--signal)] hover:underline"
        >
          Ir para Ajustes para reativar <ChevronRight size={14} />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-full min-w-0">
      <h1 className="sr-only">Fixação Ativa</h1>

      {/* Navegação de Abas do Módulo - Abas Limpas com Linha Indicadora Ativa (Padrão Linear / Vercel) */}
      <nav
        aria-label="Abas de Fixação Ativa"
        className="grid grid-cols-5 sm:flex sm:items-center gap-1 sm:gap-4 lg:gap-6 border-b border-[color-mix(in_srgb,var(--line)_70%,transparent)]"
      >
        <button
          type="button"
          onClick={() => setActiveTab("caderno")}
          className={`group relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-2 sm:px-1 py-2 sm:py-3 text-[11px] sm:text-sm font-semibold transition-colors ${
            activeTab === "caderno"
              ? "text-[var(--ink)]"
              : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
          }`}
        >
          <BookMarked
            size={16}
            className={`shrink-0 transition-colors ${
              activeTab === "caderno"
                ? "text-[var(--signal)]"
                : "text-[color-mix(in_srgb,var(--ink)_45%,transparent)] group-hover:text-[var(--signal)]"
            }`}
          />
          <span className="sm:hidden tracking-tight">Caderno</span>
          <span className="hidden sm:inline whitespace-nowrap">Caderno de Erros</span>
          {activeTab === "caderno" && (
            <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full bg-[var(--signal)]" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("flashcards")}
          className={`group relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-2 sm:px-1 py-2 sm:py-3 text-[11px] sm:text-sm font-semibold transition-colors ${
            activeTab === "flashcards"
              ? "text-[var(--ink)]"
              : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
          }`}
        >
          <div className="relative inline-flex items-center justify-center">
            <Layers
              size={16}
              className={`shrink-0 transition-colors ${
                activeTab === "flashcards"
                  ? "text-[var(--signal)]"
                  : "text-[color-mix(in_srgb,var(--ink)_45%,transparent)] group-hover:text-[var(--signal)]"
              }`}
            />
            {flashcardsDoDia.length > 0 && (
              <span
                className="absolute -top-1.5 -right-2.5 sm:hidden inline-flex min-w-[17px] h-[17px] items-center justify-center rounded-full px-1 text-[9px] font-bold font-mono-num leading-none shadow-xs bg-[var(--warn)] text-white dark:text-neutral-950"
              >
                {flashcardsDoDia.length}
              </span>
            )}
          </div>
          <span className="sm:hidden tracking-tight">Cards</span>
          <span className="hidden sm:inline whitespace-nowrap">Flashcards</span>
          {flashcardsDoDia.length > 0 && (
            <span
              className="hidden sm:inline-flex items-center justify-center rounded-full bg-[var(--warn)] px-1.5 py-0.5 text-[10px] font-bold text-white dark:text-neutral-950 font-mono-num leading-none shadow-2xs"
            >
              {flashcardsDoDia.length}
            </span>
          )}
          {activeTab === "flashcards" && (
            <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full bg-[var(--signal)]" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("alvos")}
          aria-label={`Alvos${alvosCount > 0 ? ` (${alvosCount} ${alvosCount === 1 ? "questão-alvo" : "questões-alvo"})` : ""}`}
          className={`group relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-2 sm:px-1 py-2 sm:py-3 text-[11px] sm:text-sm font-semibold transition-colors ${
            activeTab === "alvos"
              ? "text-[var(--ink)]"
              : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
          }`}
        >
          <Target
            size={16}
            className={`shrink-0 transition-colors ${
              activeTab === "alvos"
                ? "text-[var(--warn)]"
                : "text-[color-mix(in_srgb,var(--ink)_45%,transparent)] group-hover:text-[var(--warn)]"
            }`}
          />
          <span className="tracking-tight sm:tracking-normal whitespace-nowrap">
            Alvos
          </span>
          {alvosCount > 0 && (
            <span
              className="hidden sm:inline-flex items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--warn)] font-mono-num leading-none"
              title={`${alvosCount} ${alvosCount === 1 ? "Questão-Alvo cadastrada" : "Questões-Alvo cadastradas"}`}
            >
              {alvosCount}
            </span>
          )}
          {activeTab === "alvos" && (
            <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full bg-[var(--signal)]" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("quiz")}
          className={`group relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-2 sm:px-1 py-2 sm:py-3 text-[11px] sm:text-sm font-semibold transition-colors ${
            activeTab === "quiz"
              ? "text-[var(--ink)]"
              : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
          }`}
        >
          <ListChecks
            size={16}
            className={`shrink-0 transition-colors ${
              activeTab === "quiz"
                ? "text-[var(--signal)]"
                : "text-[color-mix(in_srgb,var(--ink)_45%,transparent)] group-hover:text-[var(--signal)]"
            }`}
          />
          <span className="sm:hidden tracking-tight">Quiz</span>
          <span className="hidden sm:inline whitespace-nowrap">Quiz IA</span>
          {activeTab === "quiz" && (
            <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full bg-[var(--signal)]" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("tira-duvidas")}
          className={`group relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-2 sm:px-1 py-2 sm:py-3 text-[11px] sm:text-sm font-semibold transition-colors ${
            activeTab === "tira-duvidas"
              ? "text-[var(--ink)]"
              : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
          }`}
        >
          <div className="relative inline-flex items-center justify-center">
            <MessageCircleQuestion
              size={16}
              className={`shrink-0 transition-colors ${
                activeTab === "tira-duvidas"
                  ? "text-[var(--signal)]"
                  : "text-[color-mix(in_srgb,var(--ink)_45%,transparent)] group-hover:text-[var(--signal)]"
              }`}
            />
            <span
              className="absolute -top-1.5 -right-2 sm:hidden inline-flex size-[17px] items-center justify-center rounded-full shadow-xs bg-[var(--signal)] text-white"
            >
              <Bot size={11} strokeWidth={2.3} />
            </span>
          </div>
          <span className="sm:hidden tracking-tight">Dúvidas</span>
          <span className="hidden sm:inline whitespace-nowrap">Tira-Dúvidas</span>
          <Bot
            size={15}
            className="hidden sm:inline-block shrink-0 text-[var(--signal)] transition-transform group-hover:scale-110"
            strokeWidth={2.2}
          />
          {activeTab === "tira-duvidas" && (
            <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full bg-[var(--signal)]" />
          )}
        </button>
      </nav>

      {/* Conteúdo da Aba Ativa */}
      {activeTab === "caderno" && (
        <CadernoList
          onNewQuestao={openCadernoCapture}
          onGenerateWithAI={(text, disciplina) => {
            setAiInitialData({ text, disciplina });
            setShowAIModal(true);
          }}
        />
      )}
      {activeTab === "alvos" && (
        <AlvosTabContent
          onNewAlvo={openAlvoCapture}
          onOpenQuizCreator={() => {
            setQuizModalPreset("alvos");
            setShowQuizModal(true);
          }}
          onQuizReady={startQuizSession}
          onGenerateWithAI={(text, disciplina) => {
            setAiInitialData({ text, disciplina });
            setShowAIModal(true);
          }}
        />
      )}
      {activeTab === "flashcards" && <FlashcardDeckList />}
      {activeTab === "quiz" && (
        <QuizTabContent
          onStartNewQuiz={() => {
            setQuizModalPreset("default");
            setShowQuizModal(true);
          }}
          onPlayQuiz={(session) => {
            setActiveQuizSession({
              ...session,
              userAnswers: {},
              correctCount: 0,
              completedAt: undefined,
            });
          }}
        />
      )}
      {activeTab === "tira-duvidas" && <TiraDuvidas />}

      {/* Modal de Criação de Quiz Inteligente com IA — o key remonta com o
          preset da aba de origem (Alvos abre pré-selecionado) */}
      <QuizCreatorModal
        key={quizModalPreset}
        open={showQuizModal}
        onClose={() => setShowQuizModal(false)}
        onQuizReady={startQuizSession}
        initialBaseInternaMode={
          quizModalPreset === "alvos" ? "alvos" : undefined
        }
      />

      {/* Modal de Captura Rápida com DialogFrame e Header Fixo */}
      <DialogFrame
        open={showCaptureModal}
        onClose={() => setShowCaptureModal(false)}
        labelledBy="capture-modal-title"
        cardClassName="surface flex max-h-[85vh] sm:max-h-[88vh] w-full max-w-xl flex-col overflow-hidden p-0 shadow-[var(--shadow-lg)] border border-[var(--line)] rounded-[var(--radius)]"
      >
        <div className="flex flex-col h-full max-h-[85vh] sm:max-h-[88vh] min-h-0">
          {/* Header Fixo (Nunca corta nem some com o scroll) */}
          <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--mist)]/40 px-4 sm:px-5 py-3 sm:py-3.5 shrink-0">
            <div className="min-w-0 pr-2">
              <h3 id="capture-modal-title" className="font-display text-sm sm:text-base font-bold text-[var(--ink)] truncate">
                {capturePreset === "alvo"
                  ? "Nova Questão-Alvo"
                  : "Anotar no Caderno"}
              </h3>
              <p className="text-[11px] sm:text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)] truncate">
                {capturePreset === "alvo"
                  ? "Questão de prova com enunciado, alternativas e gabarito para o treino"
                  : "Registre seu erro, chute ou dúvida e decida se quer criar flashcards"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCaptureModal(false)}
              className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)] transition shrink-0"
              aria-label="Fechar"
            >
              <X size={18} />
            </button>
          </div>

          {/* Conteúdo com Scroll interno perfeito */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-0">
            <QuickCaptureForm
              // Preset Alvo: abre marcado como Questão-Alvo com variação
              // "permutation" (troca livre para semantic/hybrid no formulário)
              defaultIsExamTarget={capturePreset === "alvo"}
              defaultVariationMode={
                capturePreset === "alvo" ? "permutation" : "none"
              }
              onSuccess={() => {
                // Sem refetch: addQuestao/updateQuestao já atualizam o
                // estado (e o deck do dia derivado) de forma otimista
                setShowCaptureModal(false);
              }}
              onSwitchToAI={() => {
                setShowCaptureModal(false);
                setAiInitialData({});
                setShowAIModal(true);
              }}
            />
          </div>
        </div>
      </DialogFrame>

      {/* Modal de Geração com IA com DialogFrame e Header Fixo */}
      <DialogFrame
        open={showAIModal}
        onClose={() => setShowAIModal(false)}
        labelledBy="ai-generator-dialog-title"
        cardClassName="surface flex max-h-[85vh] sm:max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden p-0 shadow-[var(--shadow-lg)] border border-[var(--line)] rounded-[var(--radius)]"
      >
        <div className="flex flex-col h-full max-h-[85vh] sm:max-h-[88vh] min-h-0">
          <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--mist)]/40 px-4 sm:px-5 py-3 sm:py-3.5 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0 pr-2">
              <div className="grid size-8 sm:size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[color-mix(in_srgb,var(--signal)_20%,var(--surface))] to-[color-mix(in_srgb,#a855f7_15%,var(--surface))] text-[var(--signal)]">
                <Bot size={18} />
              </div>
              <div className="min-w-0">
                <h3 id="ai-generator-dialog-title" className="font-display text-sm sm:text-base font-bold text-[var(--ink)] truncate">
                  Gerar Flashcards com IA
                </h3>
                <p className="text-[11px] sm:text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)] truncate">
                  Cole seu resumo ou teoria para gerar perguntas e respostas automaticamente
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowAIModal(false)}
              className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)] transition shrink-0"
              aria-label="Fechar"
            >
              <X size={18} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-0">
            <AIFlashcardGenerator
              initialText={aiInitialData.text}
              initialDisciplina={aiInitialData.disciplina}
              showHeader={false}
              onClose={() => {
                setShowAIModal(false);
                reloadFlashcards();
              }}
            />
          </div>
        </div>
      </DialogFrame>
    </div>
  );
}

export default function RevisaoPage() {
  return (
    <RevisaoProvider>
      <RevisaoContent />
    </RevisaoProvider>
  );
}
