/* eslint-disable @next/next/no-img-element */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Maximize2,
  Minimize2,
  Pencil,
  RotateCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { Flashcard } from "@/lib/revisao/types";
import {
  type RespostaRevisao,
  corNivelDominio,
} from "@/lib/revisao/spaced-repetition";
import { useRevisao } from "./RevisaoProvider";
import { useApp } from "@/components/AppProvider";
import { addFocusSeconds, commitFocusDisplaySnapshot } from "@/lib/focus-log";
import { syncFocusLogWithCloud } from "@/lib/supabase/focus-sync";
import { FormattedRuleText } from "./FormattedRuleText";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FlashcardQuickEditModal } from "./FlashcardQuickEditModal";

interface RatingOptionConfig {
  id: RespostaRevisao;
  label: string;
  interval: string;
  shortcut: string;
  baseClasses: string;
  selectedClasses: string;
  badgeClasses: string;
  intervalClasses: string;
}

const RATING_BUTTONS: RatingOptionConfig[] = [
  {
    id: "errei",
    label: "Errei",
    interval: "+1 dia",
    shortcut: "1",
    baseClasses:
      "border-rose-300 bg-rose-50/90 text-rose-800 hover:bg-rose-100 hover:border-rose-400 dark:bg-rose-950/40 dark:border-rose-800/80 dark:text-rose-200 dark:hover:bg-rose-900/50 shadow-xs",
    selectedClasses:
      "bg-rose-600 text-white border-rose-600 shadow-md shadow-rose-600/30 scale-[1.02] ring-2 ring-rose-400/50",
    badgeClasses:
      "bg-rose-200/90 text-rose-900 dark:bg-rose-900/80 dark:text-rose-100",
    intervalClasses:
      "text-rose-700/95 dark:text-rose-300",
  },
  {
    id: "dificil",
    label: "Difícil",
    interval: "+2 dias",
    shortcut: "2",
    baseClasses:
      "border-amber-300 bg-amber-50/90 text-amber-900 hover:bg-amber-100 hover:border-amber-400 dark:bg-amber-950/40 dark:border-amber-800/80 dark:text-amber-200 dark:hover:bg-amber-900/50 shadow-xs",
    selectedClasses:
      "bg-amber-600 text-white border-amber-600 shadow-md shadow-amber-600/30 scale-[1.02] ring-2 ring-amber-400/50",
    badgeClasses:
      "bg-amber-200/90 text-amber-950 dark:bg-amber-900/80 dark:text-amber-100",
    intervalClasses:
      "text-amber-800/95 dark:text-amber-300",
  },
  {
    id: "bom",
    label: "Bom",
    interval: "+4 a 7 dias",
    shortcut: "3",
    baseClasses:
      "border-blue-300 bg-blue-50/90 text-blue-800 hover:bg-blue-100 hover:border-blue-400 dark:bg-blue-950/40 dark:border-blue-800/80 dark:text-blue-200 dark:hover:bg-blue-900/50 shadow-xs",
    selectedClasses:
      "bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/30 scale-[1.02] ring-2 ring-blue-400/50",
    badgeClasses:
      "bg-blue-200/90 text-blue-950 dark:bg-blue-900/80 dark:text-blue-100",
    intervalClasses:
      "text-blue-700/95 dark:text-blue-300",
  },
  {
    id: "facil",
    label: "Fácil / Dominado",
    interval: "+15 a 30 dias",
    shortcut: "4",
    baseClasses:
      "border-emerald-300 bg-emerald-50/90 text-emerald-900 hover:bg-emerald-100 hover:border-emerald-400 dark:bg-emerald-950/40 dark:border-emerald-800/80 dark:text-emerald-200 dark:hover:bg-emerald-900/50 shadow-xs",
    selectedClasses:
      "bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-600/30 scale-[1.02] ring-2 ring-emerald-400/50",
    badgeClasses:
      "bg-emerald-200/90 text-emerald-950 dark:bg-emerald-900/80 dark:text-emerald-100",
    intervalClasses:
      "text-emerald-800/95 dark:text-emerald-300",
  },
];

/**
 * Escala harmônica em 3 patamares para flashcards:
 * 1. Curto (<80 caracteres): text-xl sm:text-2xl, centralizado
 * 2. Médio (80-180 caracteres): text-lg sm:text-xl, centralizado
 * 3. Longo (>180 caracteres ou múltiplas linhas): text-base, alinhado à esquerda
 */
function getFlashcardTypography(text?: string | null, isImmersive = false) {
  if (!text) return "text-base";
  const trimmed = text.trim();
  const len = trimmed.length;
  const lineCount = trimmed.split("\n").filter((l) => l.trim().length > 0).length;

  if (isImmersive) {
    if (lineCount > 3 || len > 180) {
      return "text-lg sm:text-xl font-medium leading-relaxed text-left max-w-2xl mx-auto";
    }
    if (len > 80 || lineCount > 1) {
      return "text-xl sm:text-2xl font-semibold leading-snug text-center max-w-2xl mx-auto";
    }
    return "text-2xl sm:text-3xl font-bold leading-snug text-center max-w-2xl mx-auto";
  }

  if (lineCount > 3 || len > 180) {
    return "text-base font-normal sm:font-medium leading-relaxed text-left max-w-lg mx-auto";
  }
  if (len > 80 || lineCount > 1) {
    return "text-lg sm:text-xl font-medium sm:font-semibold leading-snug text-center max-w-lg mx-auto";
  }
  return "text-xl sm:text-2xl font-semibold leading-snug text-center max-w-md sm:max-w-lg mx-auto";
}

export function FlashcardPlayer({
  cards,
  materiaNome,
  onFinish,
  onCardDeleted,
  onCardUpdated,
}: {
  cards?: Flashcard[];
  materiaNome?: string;
  onFinish?: () => void;
  onCardDeleted?: (cardId: string) => void;
  onCardUpdated?: (card: Flashcard) => void;
}) {
  const {
    flashcardsDoDia,
    responderFlashcard,
    deleteFlashcard,
    updateFlashcard,
  } = useRevisao();
  const { addStudySession, user } = useApp();
  const [mounted, setMounted] = useState(false);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedRating, setSelectedRating] = useState<RespostaRevisao | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [isImmersiveMode, setIsImmersiveMode] = useState(false);

  // Registro automático da sessão de estudo e tempo de foco
  const startTimeRef = useRef(Date.now());
  const answeredCountRef = useRef(0);
  const sessionLoggedRef = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Bloqueia a rolagem do body quando estiver em modo ampliado/tela cheia
  useEffect(() => {
    if (!isImmersiveMode) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isImmersiveMode]);

  const [sessionCards, setSessionCards] = useState<Flashcard[]>(() => [
    ...(cards ?? flashcardsDoDia ?? []),
  ]);

  useEffect(() => {
    if (cards && cards.length > 0) {
      setSessionCards([...cards]);
    }
  }, [cards]);

  useEffect(() => {
    if (!cards && sessionCards.length === 0 && flashcardsDoDia.length > 0) {
      setSessionCards([...flashcardsDoDia]);
    }
  }, [cards, sessionCards.length, flashcardsDoDia]);

  const deck = useMemo(
    () => sessionCards.filter((c) => !deletedIds.includes(c.id)),
    [sessionCards, deletedIds],
  );
  const currentCard =
    Array.isArray(deck) && currentIndex >= 0 && currentIndex < deck.length
      ? deck[currentIndex]
      : undefined;

  const subjectName =
    materiaNome ||
    currentCard?.disciplina ||
    currentCard?.questao?.disciplina ||
    null;

  const isCompleted =
    !deck || deck.length === 0 || currentIndex >= deck.length || !currentCard;

  const logSessionOnce = useCallback(() => {
    if (sessionLoggedRef.current) return;
    if (answeredCountRef.current < 1) return;
    sessionLoggedRef.current = true;

    const elapsedSeconds = Math.max(30, Math.round((Date.now() - startTimeRef.current) / 1000));
    const elapsedMinutes = Math.max(1, Math.round(elapsedSeconds / 60));
    const finalSubjectName = subjectName ? `${subjectName} (Flashcards)` : "Flashcards";
    const now = new Date();
    const startIso = new Date(startTimeRef.current).toISOString();
    const endIso = now.toISOString();

    try {
      addStudySession({
        subject_id: null,
        subject_name: finalSubjectName,
        duration_minutes: elapsedMinutes,
        started_at: startIso,
        ended_at: endIso,
        mode: "unica",
        completed: true,
      });
    } catch (err) {
      console.warn("[FlashcardPlayer] Falha ao registrar StudySession:", err);
    }

    try {
      const nextLog = addFocusSeconds(elapsedSeconds, now, finalSubjectName);
      commitFocusDisplaySnapshot(nextLog);
      window.dispatchEvent(new Event("foco-focus-log"));
      if (user) {
        void syncFocusLogWithCloud({ immediate: true });
      }
    } catch (err) {
      console.warn("[FlashcardPlayer] Falha ao registrar FocusLog:", err);
    }
  }, [subjectName, addStudySession, user]);

  useEffect(() => {
    if (isCompleted && answeredCountRef.current > 0) {
      logSessionOnce();
    }
  }, [isCompleted, logSessionOnce]);

  useEffect(() => {
    return () => {
      logSessionOnce();
    };
  }, [logSessionOnce]);

  const timeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const handleResponse = (resposta: RespostaRevisao) => {
    if (submitting || !currentCard) return;
    const cardId = currentCard.id;
    const nivelAtual = (currentCard.nivel_dominio ?? 0) as 0 | 1 | 2 | 3;

    answeredCountRef.current += 1;
    setSelectedRating(resposta);
    setSubmitting(true);

    // Persistência resiliente em segundo plano (não trava a interface do usuário)
    void responderFlashcard(cardId, nivelAtual, resposta).catch((err) => {
      console.warn("[FlashcardPlayer] erro ao responder flashcard:", err);
    });

    // Feedback tátil imediato e transição fluida para o próximo card (150ms)
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      setIsFlipped(false);
      setSelectedRating(null);
      setCurrentIndex((prev) => prev + 1);
      setSubmitting(false);
    }, 150);
  };

  const handleDeleteCard = async () => {
    if (!currentCard || deleting) return;
    setDeleting(true);
    try {
      const cardId = currentCard.id;
      const ok = await deleteFlashcard(cardId);
      if (ok) {
        setDeletedIds((prev) => [...prev, cardId]);
        onCardDeleted?.(cardId);
        setIsFlipped(false);
        setSelectedRating(null);
        setShowDeleteConfirm(false);
      }
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveCard = async (
    cardId: string,
    updates: {
      frente: string;
      verso: string;
      frente_imagem_url: string | null;
      verso_imagem_url: string | null;
    },
  ): Promise<boolean> => {
    const ok = await updateFlashcard(cardId, updates);
    if (ok) {
      setSessionCards((prev) =>
        prev.map((c) => (c.id === cardId ? { ...c, ...updates } : c)),
      );
      if (currentCard && currentCard.id === cardId) {
        onCardUpdated?.({ ...currentCard, ...updates });
      }
    }
    return ok;
  };

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (
        isCompleted ||
        showDeleteConfirm ||
        showEditModal ||
        !currentCard ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (e.key === "Escape" && isImmersiveMode) {
        e.preventDefault();
        setIsImmersiveMode(false);
        return;
      }

      // Atalho rápido 'E' para editar o flashcard atual sem perder o fluxo
      if ((e.key === "e" || e.key === "E") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (!submitting) {
          e.preventDefault();
          setShowEditModal(true);
          return;
        }
      }

      if (e.code === "Space") {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
      } else if (isFlipped && !submitting) {
        if (e.key === "1") {
          e.preventDefault();
          handleResponse("errei");
        } else if (e.key === "2") {
          e.preventDefault();
          handleResponse("dificil");
        } else if (e.key === "3") {
          e.preventDefault();
          handleResponse("bom");
        } else if (e.key === "4") {
          e.preventDefault();
          handleResponse("facil");
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isCompleted,
    isFlipped,
    submitting,
    showDeleteConfirm,
    showEditModal,
    isImmersiveMode,
    currentCard,
  ]);

  if (isCompleted || !currentCard) {
    return (
      <div className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] p-8 text-center">
        <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-[var(--signal-soft)] text-[var(--signal)]">
          <Sparkles size={24} />
        </div>
        <h3 className="text-base font-semibold text-[var(--ink)]">
          Deck Concluído!
        </h3>
        <p className="mt-1 text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
          Não há flashcards pendentes para revisão no momento. Ótimo trabalho!
        </p>
        {onFinish && (
          <button
            type="button"
            onClick={onFinish}
            className="mt-4 inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] bg-[var(--signal)] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 active:scale-95 transition cursor-pointer"
          >
            Voltar ao início
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-4 pb-8">
      {/* Indicador de Progresso e Ações */}
      <div className="flex items-center justify-between gap-2 text-xs">
        {/* Metadados: Matéria, Card X de Y e Nível de Domínio */}
        <div className="flex items-center gap-1.5 min-w-0">
          {subjectName && (
            <>
              <span
                className="font-bold text-[var(--ink)] truncate max-w-[110px] xs:max-w-[150px] sm:max-w-[220px]"
                title={subjectName}
              >
                {subjectName}
              </span>
              <span className="text-[color-mix(in_srgb,var(--ink)_35%,transparent)] shrink-0">•</span>
            </>
          )}
          <span className="font-medium whitespace-nowrap shrink-0 text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
            Card {currentIndex + 1} de {deck.length}
          </span>
          <span
            className="inline-flex items-center whitespace-nowrap shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white shadow-xs"
            style={{ backgroundColor: corNivelDominio(currentCard.nivel_dominio ?? 0) }}
          >
            Nível {currentCard.nivel_dominio ?? 0}
          </span>
        </div>

        {/* Botões de Ação Harmonizados: compactos no mobile para não estourar a linha */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsImmersiveMode(true)}
            title="Entrar no Modo Foco (Tela Cheia)"
            aria-label="Entrar no Modo Foco"
            className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--line)_80%,transparent)] bg-[var(--surface)] h-[30px] w-[30px] sm:w-auto sm:px-2.5 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_80%,transparent)] transition hover:border-[var(--signal)] hover:text-[var(--signal)] hover:bg-[var(--signal-soft)]/20 active:scale-95 cursor-pointer shadow-xs touch-manipulation"
          >
            <Maximize2 size={14} className="text-[var(--signal)] shrink-0" />
            <span className="hidden sm:inline">Modo Foco</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowEditModal(true);
            }}
            title="Editar flashcard (E)"
            aria-label="Editar flashcard"
            className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--line)_80%,transparent)] bg-[var(--surface)] h-[30px] w-[30px] sm:w-auto sm:px-2.5 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_75%,transparent)] transition hover:border-[var(--signal)] hover:bg-[var(--signal-soft)]/20 hover:text-[var(--signal)] active:scale-95 cursor-pointer shadow-xs touch-manipulation"
          >
            <Pencil size={13} className="shrink-0 text-[color-mix(in_srgb,var(--ink)_60%,transparent)]" />
            <span className="hidden sm:inline">Editar</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowDeleteConfirm(true);
            }}
            title="Excluir flashcard"
            aria-label="Excluir flashcard"
            className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--line)_80%,transparent)] bg-[var(--surface)] h-[30px] w-[30px] sm:w-auto sm:px-2.5 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_75%,transparent)] transition hover:border-rose-300 hover:bg-rose-50/80 hover:text-rose-600 dark:hover:border-rose-900/50 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 active:scale-95 cursor-pointer shadow-xs touch-manipulation"
          >
            <Trash2 size={14} className="shrink-0 text-[color-mix(in_srgb,var(--ink)_60%,transparent)]" />
            <span className="hidden sm:inline">Excluir</span>
          </button>
        </div>
      </div>

      {/* Barra de Progresso */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--mist)]">
        <div
          className="h-full bg-[var(--signal)] transition-all duration-300"
          style={{
            width: `${((currentIndex + 1) / deck.length) * 100}%`,
          }}
        />
      </div>

      {/* Cartão Flashcard com Flip */}
      <div
        key={currentCard.id}
        onClick={() => setIsFlipped(!isFlipped)}
        className={`group relative min-h-[260px] sm:min-h-[280px] flex flex-col justify-center items-center cursor-pointer rounded-[var(--radius)] border p-6 sm:p-8 shadow-[var(--shadow-sm)] transition-all duration-200 active:scale-[0.99] touch-manipulation select-none ${
          isFlipped
            ? "border-emerald-500/40 bg-[color-mix(in_srgb,var(--ok,#16a34a)_3%,var(--surface))] hover:border-emerald-500/70"
            : "border-[var(--line)] bg-[var(--surface)] hover:border-[var(--signal)]"
        }`}
      >
        {!isFlipped ? (
          /* Frente */
          <div className="w-full flex flex-col items-center justify-center my-auto py-2">
            {currentCard.frente_imagem_url && (
              <div
                className="relative my-2 max-h-72 w-full overflow-hidden rounded-lg border border-[var(--line)] bg-black/5 dark:bg-black/25 flex items-center justify-center transition hover:border-[var(--signal)] select-none"
              >
                <img
                  src={currentCard.frente_imagem_url}
                  alt="Imagem da Frente"
                  className="max-h-72 w-auto max-w-full object-contain pointer-events-none"
                  draggable={false}
                />
              </div>
            )}

            {currentCard.frente && (
              <FormattedRuleText
                text={currentCard.frente}
                className={`${getFlashcardTypography(currentCard.frente)} text-[var(--ink)] w-full`}
              />
            )}
          </div>
        ) : (
          /* Verso */
          <div className="w-full flex flex-col items-center justify-center my-auto py-2 animate-in fade-in duration-150">
            {currentCard.verso_imagem_url && (
              <div
                className="relative my-2 max-h-72 w-full overflow-hidden rounded-lg border border-emerald-500/30 bg-black/5 dark:bg-black/25 flex items-center justify-center transition hover:border-emerald-500 select-none"
              >
                <img
                  src={currentCard.verso_imagem_url}
                  alt="Imagem do Verso"
                  className="max-h-72 w-auto max-w-full object-contain pointer-events-none"
                  draggable={false}
                />
              </div>
            )}

            {currentCard.verso && (
              <FormattedRuleText
                text={currentCard.verso}
                className={`${getFlashcardTypography(currentCard.verso)} text-[var(--ink)] w-full`}
              />
            )}
          </div>
        )}
      </div>

      {/* Botões de Ação de Spaced Repetition (Somente no verso) */}
      {isFlipped ? (
        <div className="space-y-2 animate-in fade-in duration-200">
          <p className="text-center text-xs font-medium text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
            Como foi sua recordação?
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {RATING_BUTTONS.map((btn) => {
              const isSelected = selectedRating === btn.id;
              const isOtherSelected = selectedRating !== null && !isSelected;

              return (
                <button
                  key={btn.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => handleResponse(btn.id)}
                  aria-pressed={isSelected}
                  className={`group relative flex flex-col items-center justify-center rounded-[var(--radius-btn)] border px-3 py-2.5 sm:py-3 text-xs font-bold select-none cursor-pointer transition-all duration-150 ease-out active:scale-95 touch-manipulation ${
                    isSelected
                      ? btn.selectedClasses
                      : isOtherSelected
                        ? "opacity-25 scale-[0.98] pointer-events-none border-[var(--line)] bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_50%,transparent)]"
                        : `${btn.baseClasses} hover:-translate-y-0.5`
                  }`}
                >
                  <span className="flex items-center gap-1.5 font-bold">
                    <span>{btn.label}</span>
                    <span
                      className={`hidden sm:inline-block rounded px-1.5 py-0.5 text-[9px] font-mono font-bold leading-none ${
                        isSelected
                          ? "bg-white/25 text-white"
                          : btn.badgeClasses
                      }`}
                    >
                      {btn.shortcut}
                    </span>
                  </span>
                  <span
                    className={`block text-[11px] font-semibold mt-0.5 transition-opacity ${
                      isSelected ? "text-white/95" : btn.intervalClasses
                    }`}
                  >
                    {btn.interval}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsFlipped(true)}
          className="flex w-full items-center justify-center gap-1.5 rounded-[var(--radius-btn)] bg-[var(--signal)] py-2.5 text-xs font-semibold text-white shadow-sm hover:brightness-110 active:scale-[0.99] transition cursor-pointer"
        >
          <RotateCw size={14} />
          Mostrar Resposta
        </button>
      )}

      {/* Confirmação de exclusão do flashcard */}
      <ConfirmDialog
        open={showDeleteConfirm}
        title="Excluir Flashcard"
        message="Conseguiu entender e fixar o conceito? Deseja prosseguir com a exclusão definitiva deste flashcard?"
        confirmLabel={deleting ? "Excluindo..." : "Sim, excluir"}
        cancelLabel="Cancelar"
        confirmVariant="danger"
        onConfirm={handleDeleteCard}
        onCancel={() => {
          if (!deleting) setShowDeleteConfirm(false);
        }}
      />

      {/* Modal de edição rápida durante o estudo */}
      <FlashcardQuickEditModal
        open={showEditModal}
        card={currentCard}
        onClose={() => setShowEditModal(false)}
        onSave={handleSaveCard}
      />

      {/* Modo Treino Ampliado / Foco Imersivo (Portal) */}
      {isImmersiveMode &&
        mounted &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="dark fixed inset-0 z-[80] flex flex-col justify-between bg-neutral-950/95 sm:bg-neutral-950/90 sm:backdrop-blur-md p-3 sm:p-5 animate-in fade-in duration-200 select-none overflow-hidden"
          >
            {isCompleted || !currentCard ? (
              <div className="m-auto w-full max-w-md rounded-2xl border border-white/10 bg-neutral-900/95 p-8 text-center text-white shadow-2xl">
                <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-[var(--signal-soft)] text-[var(--signal)]">
                  <Sparkles size={28} />
                </div>
                <h3 className="text-lg font-bold">Deck Concluído!</h3>
                <p className="mt-1 text-xs text-neutral-400">
                  Não há mais flashcards pendentes para revisão no momento. Excelente trabalho!
                </p>
                <div className="mt-6 flex flex-col sm:flex-row gap-2 justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setIsImmersiveMode(false);
                      onFinish?.();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--signal)] px-5 py-2.5 text-xs font-semibold text-white shadow-md hover:brightness-110 active:scale-95 transition cursor-pointer"
                  >
                    Voltar ao Início
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsImmersiveMode(false)}
                    className="inline-flex items-center justify-center rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-neutral-300 hover:bg-white/10 transition cursor-pointer"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Cabeçalho do Modo Treino Ampliado */}
                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5 mb-2 text-white">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--signal-soft)] text-[var(--signal)] px-2.5 py-0.5 text-xs font-semibold max-w-[200px] sm:max-w-xs truncate shrink-0">
                      <Sparkles size={13} className="shrink-0" />
                      <span className="truncate">{subjectName || "Treino Ampliado"}</span>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-medium text-neutral-400 whitespace-nowrap">
                        Card {currentIndex + 1} de {deck.length}
                      </span>
                      <span
                        className="inline-flex items-center whitespace-nowrap shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white shadow-xs"
                        style={{
                          backgroundColor: corNivelDominio(currentCard.nivel_dominio ?? 0),
                        }}
                      >
                        Nível {currentCard.nivel_dominio ?? 0}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsFlipped((prev) => !prev)}
                      className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-neutral-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
                    >
                      <RotateCw size={13} />
                      <span>{isFlipped ? "Ver Frente" : "Virar card"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowEditModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-neutral-200 hover:bg-white/20 hover:text-white transition cursor-pointer"
                      title="Editar este flashcard (E)"
                    >
                      <Pencil size={13} />
                      <span className="hidden sm:inline">Editar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsImmersiveMode(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-neutral-200 hover:bg-white/20 hover:text-white transition cursor-pointer"
                      title="Sair do modo ampliado (ESC)"
                    >
                      <Minimize2 size={13} />
                      <span className="hidden sm:inline">Minimizar</span>
                      <span className="sm:hidden text-xs">Sair</span>
                    </button>
                  </div>
                </div>

                {/* Barra sutil de progresso */}
                <div className="h-1 w-full overflow-hidden rounded-full bg-white/10 mb-2">
                  <div
                    className="h-full bg-[var(--signal)] transition-all duration-300"
                    style={{
                      width: `${((currentIndex + 1) / deck.length) * 100}%`,
                    }}
                  />
                </div>

                {/* Corpo do Cartão Ampliado (clique para virar) */}
                <div
                  key={`immersive-${currentCard.id}`}
                  onClick={() => setIsFlipped((prev) => !prev)}
                  className={`relative flex-1 min-h-0 flex flex-col items-center justify-center rounded-2xl border p-4 sm:p-8 shadow-2xl cursor-pointer overflow-y-auto transition active:scale-[0.995] ${
                    isFlipped
                      ? "border-emerald-500/30 bg-neutral-900/90 hover:border-emerald-500/60"
                      : "border-white/15 bg-neutral-900/85 hover:border-[var(--signal)]/50"
                  }`}
                >
                  {!isFlipped ? (
                    /* Frente Ampliada */
                    <div className="flex flex-col items-center justify-center space-y-4 w-full my-auto text-center">
                      {currentCard.frente_imagem_url && (
                        <div className="relative max-h-[50vh] sm:max-h-[56vh] w-full flex items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/40 p-1">
                          <img
                            src={currentCard.frente_imagem_url}
                            alt="Imagem da Frente"
                            className="max-h-[48vh] sm:max-h-[54vh] w-auto max-w-full object-contain rounded-lg select-none pointer-events-none"
                            draggable={false}
                          />
                        </div>
                      )}

                      {currentCard.frente && (
                        <div className="w-full max-w-3xl px-2 my-auto">
                          <FormattedRuleText
                            text={currentCard.frente}
                            className={`${getFlashcardTypography(currentCard.frente, true)} text-neutral-100 w-full`}
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Verso Ampliado */
                    <div className="flex flex-col items-center justify-center space-y-4 w-full my-auto text-center animate-in fade-in duration-150">
                      {currentCard.verso_imagem_url && (
                        <div className="relative max-h-[46vh] sm:max-h-[52vh] w-full flex items-center justify-center overflow-hidden rounded-xl border border-emerald-500/20 bg-black/40 p-1">
                          <img
                            src={currentCard.verso_imagem_url}
                            alt="Imagem do Verso"
                            className="max-h-[44vh] sm:max-h-[50vh] w-auto max-w-full object-contain rounded-lg select-none pointer-events-none"
                            draggable={false}
                          />
                        </div>
                      )}

                      {currentCard.verso && (
                        <div className="w-full max-w-3xl px-2 my-auto">
                          <FormattedRuleText
                            text={currentCard.verso}
                            className={`${getFlashcardTypography(currentCard.verso, true)} text-neutral-100 w-full`}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Rodapé com Ações de Treino */}
                <div className="pt-2 sm:pt-3" onClick={(e) => e.stopPropagation()}>
                  {!isFlipped ? (
                    <button
                      type="button"
                      onClick={() => setIsFlipped(true)}
                      className="w-full max-w-md mx-auto flex items-center justify-center gap-2 rounded-xl bg-[var(--signal)] py-2.5 sm:py-3 px-4 text-xs sm:text-sm font-semibold text-white shadow-lg hover:brightness-110 active:scale-[0.99] transition cursor-pointer"
                    >
                      <RotateCw size={15} />
                      <span>Mostrar Resposta</span>
                    </button>
                  ) : (
                    <div className="space-y-1.5 animate-in fade-in duration-150">
                      <p className="text-center text-xs font-medium text-neutral-400">
                        Como foi sua recordação?
                      </p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 max-w-3xl mx-auto">
                        {RATING_BUTTONS.map((btn) => {
                          const isSelected = selectedRating === btn.id;
                          const isOtherSelected = selectedRating !== null && !isSelected;

                          return (
                            <button
                              key={btn.id}
                              type="button"
                              disabled={submitting}
                              onClick={() => handleResponse(btn.id)}
                              aria-pressed={isSelected}
                              className={`group relative flex flex-col items-center justify-center rounded-xl border p-2.5 sm:py-3 text-xs font-bold select-none cursor-pointer transition-all duration-150 ease-out active:scale-95 touch-manipulation ${
                                isSelected
                                  ? btn.selectedClasses
                                  : isOtherSelected
                                    ? "opacity-25 scale-[0.98] pointer-events-none border-neutral-700 bg-neutral-800 text-neutral-400"
                                    : `${btn.baseClasses} hover:-translate-y-0.5`
                              }`}
                            >
                              <span className="flex items-center gap-1.5 font-bold">
                                <span>{btn.label}</span>
                                <span
                                  className={`hidden sm:inline-block rounded px-1.5 py-0.5 text-[9px] font-mono font-bold leading-none ${
                                    isSelected
                                      ? "bg-white/25 text-white"
                                      : btn.badgeClasses
                                  }`}
                                >
                                  {btn.shortcut}
                                </span>
                              </span>
                              <span
                                className={`block text-[11px] font-semibold mt-0.5 transition-opacity ${
                                  isSelected ? "text-white/95" : btn.intervalClasses
                                }`}
                              >
                                {btn.interval}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
