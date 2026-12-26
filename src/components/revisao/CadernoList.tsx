"use client";

import { useState, useMemo, useEffect } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  Filter,
  GraduationCap,
  Pencil,
  Search,
  Trash2,
  Video,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  X,
  Bot,
  Layers,
  Plus,
  Loader2,
  BookOpen,
  LayoutGrid,
  Sparkles,
  List,
  Target,
  RotateCcw,
  Folder,
  FolderOpen,
} from "lucide-react";
import { DialogFrame } from "@/components/DialogFrame";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QuickCaptureForm } from "./QuickCaptureForm";
import { FormattedRuleText } from "./FormattedRuleText";
import { FlashcardSideComposer } from "./FlashcardSideComposer";
import {
  CAUSA_ERRO_LABEL,
  STATUS_RESULTADO_LABEL,
  AI_VARIATION_MODE_LABEL,
  type CausaErro,
  type QuestaoCaderno,
  type StatusResultado,
} from "@/lib/revisao/types";
import { isPlayableExamTarget } from "@/lib/revisao/quiz-types";
import { useRevisao } from "./RevisaoProvider";

function getCardContent(q: QuestaoCaderno) {
  const cleanLines = (text: string) =>
    text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .filter((l) => !/^[=\-_*~#]{3,}$/.test(l));

  const meaningfulLines = cleanLines(q.aprendizado_chave || "");
  // Sem Regra Aprendida (campo opcional): o miolo do card deriva do
  // enunciado colado, em vez de cair no placeholder genérico
  const contentLines =
    meaningfulLines.length > 0
      ? meaningfulLines
      : cleanLines(q.enunciado_texto || "");

  const cleanPrefixes = (text: string) =>
    text
      .replace(
        /^(Pegadinha\s*(\/|e)\s*Regra\s*:\s*|Pegadinha\s*:\s*|Regra\s*:\s*|Atenção\s*:\s*|Dica\s*:\s*|Conceito-Chave\s*:\s*)/i,
        "",
      )
      .trim();

  const firstLine = contentLines[0] || "";
  const isHeaderLine = /^(FICHA RESUMO|RESUMO|MAPA|REGRA CHAVE|CONCEITO CHAVE)[\s:–-]/i.test(firstLine);

  let title = (q.assunto || "").trim();
  let summary = "";

  // Se tem assunto definido
  if (title) {
    if (isHeaderLine && contentLines.length > 1) {
      summary = contentLines.slice(1).map(cleanPrefixes).join(" ");
    } else {
      summary = contentLines.map(cleanPrefixes).join(" ");
    }
  } else if (isHeaderLine) {
    title = firstLine.replace(/^(FICHA RESUMO|RESUMO|MAPA|REGRA CHAVE|CONCEITO CHAVE)[\s:–-]+\s*/i, "").trim() || firstLine;
    summary = contentLines.slice(1).map(cleanPrefixes).join(" ");
  } else {
    // Se não tem assunto explícito, usa a primeira frase/termo como título
    const firstClean = cleanPrefixes(firstLine);
    const titleMatch = firstClean.split(/[.:;–—]/)[0]?.trim();
    title = titleMatch && titleMatch.length <= 65 ? titleMatch : firstClean.slice(0, 60);
    summary = contentLines.slice(1).map(cleanPrefixes).join(" ") || firstClean;
  }

  if (!summary) {
    summary = cleanPrefixes(firstLine) || "Clique para ver a ficha completa com detalhes e resolução.";
  }

  return {
    title: title || "Anotação de Estudo",
    summary,
  };
}

/** Casamento de uma ficha com os filtros dropdown (banca, motivo do erro e
 * situação) — reutilizado pela filtragem da mesa de fichas e pelas
 * contagens dos cards de pasta do modo Alvos. */
function matchQuestaoFiltro(
  q: QuestaoCaderno,
  banca: string,
  causa: string,
  resultado: string,
): boolean {
  return (
    (banca === "todas" || q.banca === banca) &&
    (causa === "todas" || q.causa_erro === causa) &&
    (resultado === "todas" || q.status_resultado === resultado)
  );
}

/** Card de pasta/matéria da visão inicial da aba Alvos. */
interface PastaCardInfo {
  nome: string;
  /** Total de fichas da matéria. */
  total: number;
  /** Fichas jogáveis no modo Simulado (múltipla escolha com gabarito). */
  jogaveis: number;
  /** Fichas que casam com os filtros dropdown ativos. */
  comFiltros: number;
}

export function CadernoList({
  onGenerateWithAI,
  onNewQuestao,
  examTargetOnly = false,
  pastaNavigation = false,
}: {
  onGenerateWithAI?: (texto: string, disciplina: string) => void;
  onNewQuestao?: () => void;
  /** Modo aba "Alvos": lista apenas questões com is_exam_target = true. */
  examTargetOnly?: boolean;
  /** Modo aba "Alvos": navegação em dois níveis (grade de pastas/matérias →
   * fichas da matéria), sem a sidebar de cadernos — largura total. */
  pastaNavigation?: boolean;
} = {}) {
  const {
    questoes: allQuestoes,
    questoesLoading,
    deleteQuestao,
    allFlashcards,
    addFlashcardManual,
  } = useRevisao();

  // Modo aba "Alvos": restringe a base antes de qualquer derivação (busca,
  // filtros, contagens por disciplina) — mesmo estado, sem duplicação
  const questoes = useMemo(
    () =>
      examTargetOnly
        ? allQuestoes.filter((q) => q.is_exam_target === true)
        : allQuestoes,
    [allQuestoes, examTargetOnly],
  );
  const [search, setSearch] = useState("");
  const [bancaFiltro, setBancaFiltro] = useState<string>("todas");
  const [disciplinaFiltro, setDisciplinaFiltro] = useState<string>("todas");
  const [causaFiltro, setCausaFiltro] = useState<string>("todas");
  const [resultadoFiltro, setResultadoFiltro] = useState<string>("todas");
  const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
    if (typeof window === "undefined") return "grid";
    return (localStorage.getItem("foco_semanal_caderno_view") as "grid" | "list") || "grid";
  });

  const handleViewModeChange = (mode: "grid" | "list") => {
    setViewMode(mode);
    try {
      localStorage.setItem("foco_semanal_caderno_view", mode);
    } catch {}
  };

  const [showFilters, setShowFilters] = useState(false);

  // Modo pastas (aba Alvos): matéria aberta na visão interna — null mantém
  // a visão inicial de pastas/matérias
  const [selectedPasta, setSelectedPasta] = useState<string | null>(null);

  const activeDropdownFiltersCount = useMemo(() => {
    let count = 0;
    if (disciplinaFiltro !== "todas") count++;
    if (bancaFiltro !== "todas") count++;
    if (causaFiltro !== "todas") count++;
    if (resultadoFiltro !== "todas") count++;
    return count;
  }, [disciplinaFiltro, bancaFiltro, causaFiltro, resultadoFiltro]);

  const hasActiveFilters = Boolean(
    search.trim() ||
    disciplinaFiltro !== "todas" ||
    bancaFiltro !== "todas" ||
    causaFiltro !== "todas" ||
    resultadoFiltro !== "todas"
  );

  const handleClearFilters = () => {
    setSearch("");
    setDisciplinaFiltro("todas");
    setBancaFiltro("todas");
    setCausaFiltro("todas");
    setResultadoFiltro("todas");
  };
  const [readingQuestao, setReadingQuestao] = useState<QuestaoCaderno | null>(null);
  const [deletandoId, setDeletandoId] = useState<string | null>(null);
  const [editingQuestao, setEditingQuestao] = useState<QuestaoCaderno | null>(null);
  const [pendingDeleteQuestao, setPendingDeleteQuestao] = useState<QuestaoCaderno | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Estado para criação de card manual a partir da questão
  const [manualCardQuestao, setManualCardQuestao] = useState<QuestaoCaderno | null>(null);
  const [cardFrente, setCardFrente] = useState("");
  const [cardVerso, setCardVerso] = useState("");
  const [cardFrenteImg, setCardFrenteImg] = useState<string | null>(null);
  const [cardVersoImg, setCardVersoImg] = useState<string | null>(null);
  const [savingManualCard, setSavingManualCard] = useState(false);
  const [manualCardFeedback, setManualCardFeedback] = useState<string | null>(null);
  const [manualCardError, setManualCardError] = useState<string | null>(null);

  // Mapeamento de quantos flashcards existem para cada questão
  const cardsVinculados = useMemo(() => {
    const map = new Map<string, number>();
    allFlashcards.forEach((f) => {
      if (f.questao_id) {
        map.set(f.questao_id, (map.get(f.questao_id) || 0) + 1);
      }
    });
    return map;
  }, [allFlashcards]);

  const handleOpenManualCard = (q: QuestaoCaderno) => {
    setManualCardQuestao(q);
    const prefix = [q.banca ? `[${q.banca}]` : "", q.disciplina, q.assunto ? `› ${q.assunto}` : ""].filter(Boolean).join(" ");
    const detalhe = q.enunciado_texto ? `\n\n${q.enunciado_texto.slice(0, 250)}${q.enunciado_texto.length > 250 ? "…" : ""}` : q.codigo_questao ? `\n\nQuestão #${q.codigo_questao}` : "";
    setCardFrente(`${prefix}${detalhe}`);
    // Sem regra aprendida o verso nasce vazio — evita salvar um card
    // com o marcador "📌" órfão (o campo é opcional)
    setCardVerso(
      q.aprendizado_chave?.trim()
        ? `📌 ${q.aprendizado_chave.trim()}`
        : "",
    );
    setCardFrenteImg(null);
    setCardVersoImg(null);
    setManualCardFeedback(null);
    setManualCardError(null);
  };

  const handleSaveManualCard = async () => {
    const hasFront = Boolean(cardFrente.trim() || cardFrenteImg);
    const hasBack = Boolean(cardVerso.trim() || cardVersoImg);
    if (!manualCardQuestao || !hasFront || !hasBack || savingManualCard) return;
    setSavingManualCard(true);
    setManualCardError(null);
    try {
      const card = await addFlashcardManual(
        manualCardQuestao.disciplina,
        cardFrente.trim(),
        cardVerso.trim(),
        manualCardQuestao.id,
        cardFrenteImg,
        cardVersoImg,
      );
      if (card) {
        setManualCardFeedback("Flashcard criado com sucesso!");
        setTimeout(() => {
          setManualCardQuestao(null);
          setManualCardFeedback(null);
          setManualCardError(null);
        }, 800);
      } else {
        setManualCardError("Não foi possível salvar o flashcard. Tente novamente.");
      }
    } catch (err: unknown) {
      console.error("[CadernoList] erro ao salvar card:", err);
      const msg = err instanceof Error ? err.message : "Erro ao salvar flashcard.";
      setManualCardError(msg);
    } finally {
      setSavingManualCard(false);
    }
  };

  const handleGenerateAIForQuestao = (q: QuestaoCaderno) => {
    if (!onGenerateWithAI) return;
    const parts = [
      q.banca ? `Banca: ${q.banca}` : "",
      `Disciplina: ${q.disciplina}`,
      q.assunto ? `Assunto: ${q.assunto}` : "",
      q.codigo_questao ? `Código: #${q.codigo_questao}` : "",
      q.enunciado_texto ? `Enunciado:\n${q.enunciado_texto}` : "",
      // Regra Aprendida é opcional: sem texto, o rótulo não é enviado
      q.aprendizado_chave?.trim()
        ? `Regra Aprendida / Resumo:\n${q.aprendizado_chave.trim()}`
        : "",
    ].filter(Boolean).join("\n\n");
    onGenerateWithAI(parts, q.disciplina);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Fallback silencioso se área de transferência não estiver disponível
    }
  };

  // Extrair opções únicas para filtros
  const bancas = useMemo(() => {
    const set = new Set<string>();
    questoes.forEach((q) => {
      if (q.banca) set.add(q.banca);
    });
    return Array.from(set).sort();
  }, [questoes]);

  // Contagem de anotações por disciplina
  const disciplinaCounts = useMemo(() => {
    const map = new Map<string, number>();
    questoes.forEach((q) => {
      const d = q.disciplina?.trim() || "Outras";
      map.set(d, (map.get(d) || 0) + 1);
    });
    return map;
  }, [questoes]);

  const disciplinas = useMemo(() => {
    return Array.from(disciplinaCounts.keys()).sort((a, b) =>
      a.localeCompare(b, "pt-BR", { sensitivity: "base" })
    );
  }, [disciplinaCounts]);

  // Modo pastas (aba Alvos): escopo da listagem — todas as fichas na visão
  // inicial ou apenas as da matéria aberta na visão interna
  const questoesNoEscopo = useMemo(() => {
    if (!pastaNavigation || !selectedPasta) return questoes;
    return questoes.filter(
      (q) => (q.disciplina?.trim() || "Outras") === selectedPasta,
    );
  }, [questoes, pastaNavigation, selectedPasta]);

  // Modo pastas: estatísticas por matéria que alimentam os cards de pasta
  // (total, jogáveis para o Simulado e quantas casam com os filtros ativos)
  const pastasInfo = useMemo<PastaCardInfo[]>(() => {
    if (!pastaNavigation) return [];
    return disciplinas.map((nome) => {
      const daPasta = questoes.filter(
        (q) => (q.disciplina?.trim() || "Outras") === nome,
      );
      return {
        nome,
        total: daPasta.length,
        jogaveis: daPasta.filter(isPlayableExamTarget).length,
        comFiltros: daPasta.filter((q) =>
          matchQuestaoFiltro(q, bancaFiltro, causaFiltro, resultadoFiltro),
        ).length,
      };
    });
  }, [
    pastaNavigation,
    disciplinas,
    questoes,
    bancaFiltro,
    causaFiltro,
    resultadoFiltro,
  ]);

  // Grade de pastas da visão inicial: com busca, casam pelo nome da matéria
  // (fichas específicas aparecem como resultados diretos abaixo da grade);
  // sem busca, os filtros dropdown escondem pastas sem fichas correspondentes
  const pastasVisiveis = useMemo(() => {
    if (!pastaNavigation || selectedPasta) return [];
    const term = search.trim().toLowerCase();
    return pastasInfo.filter((p) => {
      const nomeCasa = !term || p.nome.toLowerCase().includes(term);
      const filtrosCasam =
        activeDropdownFiltersCount === 0 || p.comFiltros > 0;
      return nomeCasa && filtrosCasam;
    });
  }, [
    pastaNavigation,
    selectedPasta,
    pastasInfo,
    search,
    activeDropdownFiltersCount,
  ]);

  // Filtragem local instantânea
  const questoesFiltradas = useMemo(() => {
    return questoesNoEscopo.filter((q) => {
      // No modo pastas a matéria é escolhida navegando pelos cards de pasta
      if (
        !pastaNavigation &&
        disciplinaFiltro !== "todas" &&
        q.disciplina !== disciplinaFiltro
      ) {
        return false;
      }
      if (
        !matchQuestaoFiltro(q, bancaFiltro, causaFiltro, resultadoFiltro)
      ) {
        return false;
      }

      if (search.trim()) {
        const term = search.toLowerCase();
        const matchAprendizado = q.aprendizado_chave?.toLowerCase().includes(term);
        const matchCodigo = q.codigo_questao?.toLowerCase().includes(term);
        const matchEnunciado = q.enunciado_texto?.toLowerCase().includes(term);
        const matchAssunto = q.assunto?.toLowerCase().includes(term);
        const matchDisciplina = q.disciplina?.toLowerCase().includes(term);
        const matchBanca = q.banca?.toLowerCase().includes(term);
        if (
          !matchAprendizado &&
          !matchCodigo &&
          !matchEnunciado &&
          !matchAssunto &&
          !matchDisciplina &&
          !matchBanca
        ) {
          return false;
        }
      }
      return true;
    });
  }, [questoesNoEscopo, pastaNavigation, disciplinaFiltro, bancaFiltro, causaFiltro, resultadoFiltro, search]);


  // Navegação no Modal de Leitura
  const readingIndex = useMemo(() => {
    if (!readingQuestao) return -1;
    return questoesFiltradas.findIndex((q) => q.id === readingQuestao.id);
  }, [readingQuestao, questoesFiltradas]);

  const prevQuestao = readingIndex > 0 ? questoesFiltradas[readingIndex - 1] : null;
  const nextQuestao =
    readingIndex >= 0 && readingIndex < questoesFiltradas.length - 1
      ? questoesFiltradas[readingIndex + 1]
      : null;

  // Atalhos de teclado (setas ← / →) para folhear fichas no modal de leitura
  useEffect(() => {
    if (!readingQuestao) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (["INPUT", "TEXTAREA"].includes((e.target as HTMLElement)?.tagName)) {
        return;
      }
      if (e.key === "ArrowLeft" && prevQuestao) {
        setReadingQuestao(prevQuestao);
      } else if (e.key === "ArrowRight" && nextQuestao) {
        setReadingQuestao(nextQuestao);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [readingQuestao, prevQuestao, nextQuestao]);

  const handleDeleteConfirm = async () => {
    if (!pendingDeleteQuestao) return;
    setDeletandoId(pendingDeleteQuestao.id);
    try {
      await deleteQuestao(pendingDeleteQuestao.id);
      if (readingQuestao?.id === pendingDeleteQuestao.id) {
        setReadingQuestao(null);
      }
      setPendingDeleteQuestao(null);
    } finally {
      setDeletandoId(null);
    }
  };

  const renderCard = (q: QuestaoCaderno) => {
    const { title: cardTitle } = getCardContent(q);
    const cardsCount = cardsVinculados.get(q.id) || 0;

    return (
      <div
        key={q.id}
        onClick={() => setReadingQuestao(q)}
        className={`group relative cursor-pointer border border-[var(--line)] bg-[var(--surface)] transition-all duration-200 hover:border-[var(--signal)] hover:shadow-md hover:-translate-y-0.5 active:scale-[0.995] overflow-hidden ${
          viewMode === "grid"
            ? "flex flex-col justify-between min-h-[165px] sm:min-h-[175px] rounded-l-sm rounded-r-2xl sm:rounded-r-3xl p-3.5 pl-9 sm:p-4 sm:pl-10 shadow-xs"
            : "flex items-center justify-between rounded-l-sm rounded-r-xl p-3 pl-9 sm:pl-10"
        }`}
      >
        {/* Coluna de Espiral Wire-o do Caderno (Micro-anéis metálicos acetinados e furos vazados) */}
        <div
          className="absolute left-0 top-0 bottom-0 w-7 sm:w-7.5 bg-[color-mix(in_srgb,var(--mist)_70%,var(--surface))] dark:bg-[color-mix(in_srgb,var(--mist)_35%,var(--surface))] flex flex-col justify-around items-center py-3.5 sm:py-4 border-r border-dashed border-[var(--line)]/80 select-none pointer-events-none z-10"
          aria-hidden="true"
          title={`Caderno: ${q.disciplina}`}
        >
          {Array.from({ length: viewMode === "grid" ? 5 : 3 }).map((_, ringIdx) => (
            <div
              key={ringIdx}
              className="relative flex items-center justify-center w-full"
            >
              {/* Sombra suave de contato sob o arame */}
              <div className="absolute left-0.5 w-3.5 h-1.5 bg-black/15 dark:bg-black/45 rounded-full blur-[0.5px]" />

              {/* Anel de metal acetinado Wire-o (Loop metálico entrando no furo) */}
              <div className="absolute -left-1 sm:-left-0.5 w-4 sm:w-4.5 h-1.5 sm:h-2 rounded-full border border-slate-300 dark:border-zinc-500 bg-gradient-to-r from-slate-200 via-white to-slate-300 dark:from-zinc-600 dark:via-zinc-200 dark:to-zinc-500 shadow-[0_1px_2px_rgba(0,0,0,0.25)] z-10" />

              {/* Furo vazado com efeito de perfuração profunda */}
              <div className="w-2.5 h-2.5 sm:w-2.5 sm:h-2.5 rounded-full bg-black/25 dark:bg-black/75 shadow-[inset_0_1.5px_2px_rgba(0,0,0,0.65)] border border-black/10 dark:border-white/10" />
            </div>
          ))}
        </div>

        <div className="flex-1 flex flex-col justify-between min-w-0">
          {/* Topo do Card: Apenas o Nome da Matéria em Destaque (Visual Limpo e Arejado) */}
          <div className="flex items-center justify-between gap-2 text-xs pb-2.5 border-b border-[var(--line)]/50 min-w-0">
            <span
              className="font-bold text-[var(--signal)] text-[13px] sm:text-[14px] truncate min-w-0"
              title={q.disciplina}
            >
              {q.disciplina}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {q.is_exam_target && (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] px-2 py-0.5 text-[10px] font-semibold text-[var(--warn)] border border-[color-mix(in_srgb,var(--warn)_25%,transparent)]"
                  title={
                    q.ai_variation_mode !== "none"
                      ? `Questão-Alvo de Prova — variação: ${AI_VARIATION_MODE_LABEL[q.ai_variation_mode]}`
                      : "Questão-Alvo de Prova"
                  }
                >
                  <Target size={10} />
                  Alvo
                </span>
              )}
              {cardsCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--signal)_12%,var(--surface))] px-2 py-0.5 text-[10px] font-semibold text-[var(--signal)] border border-[color-mix(in_srgb,var(--signal)_25%,transparent)] whitespace-nowrap"
                  title={`${cardsCount} flashcard(s) criado(s)`}
                >
                  <Layers size={10} />
                  {cardsCount}
                </span>
              )}
            </div>
          </div>

          {/* Miolo do Caderno: Assunto em Destaque Central Arejado */}
          <div className="my-auto py-3 min-h-[56px] flex items-center">
            <h3
              className="font-bold text-[var(--ink)] leading-snug group-hover:text-[var(--signal)] transition-colors text-sm sm:text-base line-clamp-3"
              title={cardTitle}
            >
              {cardTitle}
            </h3>
          </div>

          {/* Rodapé do Caderno: Dica de clique + Ações Rápidas */}
          <div className="flex items-center justify-between pt-2.5 border-t border-[color-mix(in_srgb,var(--line)_50%,transparent)] text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[11px] text-[var(--signal)] group-hover:underline">
              <BookOpen size={12} />
              Ver ficha completa
            </span>

            <div
              className="flex items-center gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              {q.aprendizado_chave?.trim() ? (
                <button
                  type="button"
                  onClick={() => handleCopy(q.id, q.aprendizado_chave)}
                  className="rounded p-1 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)] transition"
                  title="Copiar regra"
                  aria-label="Copiar regra"
                >
                  {copiedId === q.id ? (
                    <Check size={14} className="text-[var(--ok)]" />
                  ) : (
                    <Copy size={14} />
                  )}
                </button>
              ) : null}
              {onGenerateWithAI && (
                <button
                  type="button"
                  onClick={() => handleGenerateAIForQuestao(q)}
                  className="rounded p-1 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[color-mix(in_srgb,var(--signal)_12%,var(--surface))] hover:text-[var(--signal)] transition"
                  title="Gerar flashcards com IA"
                  aria-label="Gerar flashcards com IA"
                >
                  <Sparkles size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditingQuestao(q)}
                className="rounded p-1 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)] transition"
                title="Editar questão"
                aria-label="Editar questão"
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                onClick={() => setPendingDeleteQuestao(q)}
                className="rounded p-1 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[color-mix(in_srgb,#ef4444_12%,transparent)] hover:text-[#ef4444] transition"
                title="Excluir questão"
                aria-label="Excluir questão"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // Modo pastas, visão inicial: fichas que casam com a busca — resultados
  // diretos além dos cards de pasta cujo nome casou com o termo
  const resultadosDiretos =
    pastaNavigation && !selectedPasta && search.trim() !== ""
      ? questoesFiltradas
      : [];

  // Card de pasta/matéria (visão inicial da aba Alvos): o mesmo estilo
  // limpo dos cards de deck da aba Flashcards — ícone, nome, badge de
  // quantidade e ação de abrir (a espiral do caderno fica exclusiva das
  // fichas da visão interna)
  const renderPastaCard = (pasta: PastaCardInfo) => {
    // Com filtros dropdown ativos o badge reflete quantas fichas casam;
    // sem filtros, o total da matéria
    const fichas =
      activeDropdownFiltersCount > 0 ? pasta.comFiltros : pasta.total;
    return (
      <div
        key={pasta.nome}
        onClick={() => setSelectedPasta(pasta.nome)}
        className="group surface rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5 flex flex-col justify-between gap-4 transition shadow-[var(--shadow-xs)] hover:border-[color-mix(in_srgb,var(--warn)_45%,var(--line))] hover:shadow-md cursor-pointer"
        title={`Abrir as Questões-Alvo de ${pasta.nome}`}
      >
        <div>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--warn)_14%,var(--surface))] text-[var(--warn)] transition-transform group-hover:scale-105">
              <Folder size={18} />
            </div>
            <h4
              className="font-display font-semibold text-base text-[var(--ink)] truncate"
              title={pasta.nome}
            >
              {pasta.nome}
            </h4>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] text-[var(--warn)] border border-[color-mix(in_srgb,var(--warn)_25%,transparent)] px-2.5 py-0.5 font-semibold text-[11px]">
              <Target size={11} />
              {fichas} {fichas === 1 ? "questão-alvo" : "questões-alvo"}
            </span>
            {pasta.jogaveis > 0 && (
              <span className="text-[11px] font-medium text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                {pasta.jogaveis} {pasta.jogaveis === 1 ? "jogável" : "jogáveis"}
              </span>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-[var(--line)]/50">
          <button
            type="button"
            onClick={() => setSelectedPasta(pasta.nome)}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-btn)] bg-[var(--warn)] py-2 text-xs sm:text-sm font-semibold text-white dark:text-neutral-950 shadow-sm transition hover:brightness-110 active:scale-95"
          >
            <FolderOpen size={13} />
            Abrir pasta
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Barra de Busca e Filtros Rápidos Compacta */}
      <div className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] p-3 sm:p-3.5 shadow-xs space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {/* Campo de Busca Compacto com largura contida */}
          <div className="relative flex-1 max-w-full sm:max-w-md">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[color-mix(in_srgb,var(--ink)_45%,transparent)]"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por matéria, assunto, regra, banca ou código..."
              className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)] py-1.5 pl-8 pr-8 text-xs sm:text-sm text-[var(--ink)] outline-none transition placeholder:text-[color-mix(in_srgb,var(--ink)_40%,transparent)] focus:border-[var(--signal)] focus:bg-[var(--surface)]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[color-mix(in_srgb,var(--ink)_40%,transparent)] hover:text-[var(--ink)] p-0.5"
                title="Limpar busca"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Toggle Grade / Lista, Botão Filtros e CTA */}
          <div className="flex w-full sm:w-auto items-center justify-between sm:justify-end gap-2 shrink-0 min-w-0">
            {/* Grupo de Controles de Visualização: Filtros + Grade/Lista unidos */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Botão de Filtros Expansível */}
              <button
                type="button"
                onClick={() => setShowFilters((prev) => !prev)}
                aria-expanded={showFilters}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 sm:px-2.5 py-1 text-xs font-semibold transition ${
                  showFilters || activeDropdownFiltersCount > 0
                    ? "border-[var(--signal)] bg-[var(--signal-soft)] text-[var(--signal)]"
                    : "border-[var(--line)] bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] hover:text-[var(--ink)]"
                }`}
                title={showFilters ? "Ocultar painel de filtros" : "Abrir opções de filtro"}
              >
                <Filter size={13} />
                <span>Filtros</span>
                {activeDropdownFiltersCount > 0 && (
                  <span className="grid size-4 place-items-center rounded-full bg-[var(--signal)] text-[9.5px] font-bold text-white leading-none">
                    {activeDropdownFiltersCount}
                  </span>
                )}
                <ChevronDown
                  size={13}
                  className={`transition-transform duration-200 ${
                    showFilters ? "rotate-180" : ""
                  }`}
                />
              </button>

              {/* Alternador de Visualização: Grade vs Lista */}
              <div className="flex items-center rounded-lg border border-[var(--line)] bg-[var(--mist)] p-0.5 text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                <button
                  type="button"
                  onClick={() => handleViewModeChange("grid")}
                  title="Visualização em Grade (Fichas)"
                  aria-label="Visualização em Grade"
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition ${
                    viewMode === "grid"
                      ? "bg-[var(--surface)] text-[var(--signal)] shadow-xs"
                      : "hover:text-[var(--ink)]"
                  }`}
                >
                  <LayoutGrid size={13} />
                  <span className="hidden md:inline">Grade</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleViewModeChange("list")}
                  title="Visualização em Lista"
                  aria-label="Visualização em Lista"
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition ${
                    viewMode === "list"
                      ? "bg-[var(--surface)] text-[var(--signal)] shadow-xs"
                      : "hover:text-[var(--ink)]"
                  }`}
                >
                  <List size={13} />
                  <span className="hidden md:inline">Lista</span>
                </button>
              </div>
            </div>

            {/* Ação Primária: Anotar no Caderno (responsivo: '+ Anotar' no mobile para não estourar a tela, completo no desktop) */}
            {onNewQuestao && (
              <button
                type="button"
                onClick={onNewQuestao}
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] bg-[var(--signal)] text-white hover:brightness-110 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-semibold shadow-xs transition active:scale-95 shrink-0 whitespace-nowrap"
                title="Registrar novo erro, chute ou dúvida no caderno"
              >
                <Plus size={14} strokeWidth={2.5} className="shrink-0" />
                <span>
                  Anotar<span className="hidden sm:inline"> no Caderno</span>
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Painel Expansível de Filtros Perfeitamente Alinhado em Grid */}
        {showFilters && (
          <div className="pt-2.5 border-t border-[var(--line)]/60 space-y-2.5">
            <div
              className={`grid grid-cols-2 ${
                pastaNavigation ? "sm:grid-cols-3" : "sm:grid-cols-4"
              } gap-2 sm:gap-2.5`}
            >
              {/* Filtro 1: Disciplina — oculto no modo pastas (a matéria é
                  escolhida navegando pelos cards de pasta) */}
              {!pastaNavigation && (
                <div>
                  <label className="block text-[10px] sm:text-[10.5px] font-bold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)] mb-1 truncate">
                    Disciplina
                  </label>
                  <select
                    value={disciplinaFiltro}
                    onChange={(e) => setDisciplinaFiltro(e.target.value)}
                    className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none cursor-pointer hover:border-[var(--signal)] focus:border-[var(--signal)] transition truncate"
                  >
                    <option value="todas">Todas as Disciplinas</option>
                    {disciplinas.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Filtro 2: Banca */}
              <div>
                <label className="block text-[10px] sm:text-[10.5px] font-bold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)] mb-1 truncate">
                  Banca
                </label>
                <select
                  value={bancaFiltro}
                  onChange={(e) => setBancaFiltro(e.target.value)}
                  className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none cursor-pointer hover:border-[var(--signal)] focus:border-[var(--signal)] transition truncate"
                >
                  <option value="todas">Todas as Bancas</option>
                  {bancas.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>

              {/* Filtro 3: Motivo do Erro */}
              <div>
                <label className="block text-[10px] sm:text-[10.5px] font-bold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)] mb-1 truncate">
                  Motivo do Erro
                </label>
                <select
                  value={causaFiltro}
                  onChange={(e) => setCausaFiltro(e.target.value)}
                  className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none cursor-pointer hover:border-[var(--signal)] focus:border-[var(--signal)] transition truncate"
                >
                  <option value="todas">Todos os Motivos</option>
                  {(Object.entries(CAUSA_ERRO_LABEL) as [CausaErro, string][]).map(
                    ([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ),
                  )}
                </select>
              </div>

              {/* Filtro 4: Situação na Questão */}
              <div>
                <label className="block text-[10px] sm:text-[10.5px] font-bold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)] mb-1 truncate">
                  Situação
                </label>
                <select
                  value={resultadoFiltro}
                  onChange={(e) => setResultadoFiltro(e.target.value)}
                  className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none cursor-pointer hover:border-[var(--signal)] focus:border-[var(--signal)] transition truncate"
                >
                  <option value="todas">Todas as Situações</option>
                  {(
                    Object.entries(STATUS_RESULTADO_LABEL) as [StatusResultado, string][]
                  ).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Ações do Rodapé dos Filtros */}
            {hasActiveFilters && (
              <div className="flex items-center justify-between pt-1 text-xs">
                <span className="text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                  Filtros ativos ({questoesFiltradas.length} resultado{questoesFiltradas.length === 1 ? "" : "s"})
                </span>
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/10 transition"
                  title="Limpar todos os filtros e busca"
                >
                  <RotateCcw size={11} />
                  Limpar Filtros
                </button>
              </div>
            )}
          </div>
        )}

        {/* Chips de Filtros Ativos (quando o painel está recolhido) */}
        {!showFilters && activeDropdownFiltersCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-[var(--line)]/50 text-xs">
            <span className="text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">Filtros:</span>
            {!pastaNavigation && disciplinaFiltro !== "todas" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--signal-soft)] text-[var(--signal)] border border-[var(--signal)]/30 px-2 py-0.5 text-[11px] font-medium">
                {disciplinaFiltro}
                <button
                  type="button"
                  onClick={() => setDisciplinaFiltro("todas")}
                  className="hover:opacity-70 p-0.5"
                  title="Remover filtro de disciplina"
                >
                  <X size={10} />
                </button>
              </span>
            )}
            {bancaFiltro !== "todas" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--signal-soft)] text-[var(--signal)] border border-[var(--signal)]/30 px-2 py-0.5 text-[11px] font-medium">
                {bancaFiltro}
                <button
                  type="button"
                  onClick={() => setBancaFiltro("todas")}
                  className="hover:opacity-70 p-0.5"
                  title="Remover filtro de banca"
                >
                  <X size={10} />
                </button>
              </span>
            )}
            {causaFiltro !== "todas" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--signal-soft)] text-[var(--signal)] border border-[var(--signal)]/30 px-2 py-0.5 text-[11px] font-medium">
                {CAUSA_ERRO_LABEL[causaFiltro as CausaErro] || causaFiltro}
                <button
                  type="button"
                  onClick={() => setCausaFiltro("todas")}
                  className="hover:opacity-70 p-0.5"
                  title="Remover filtro de motivo do erro"
                >
                  <X size={10} />
                </button>
              </span>
            )}
            {resultadoFiltro !== "todas" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--signal-soft)] text-[var(--signal)] border border-[var(--signal)]/30 px-2 py-0.5 text-[11px] font-medium">
                {STATUS_RESULTADO_LABEL[resultadoFiltro as StatusResultado] || resultadoFiltro}
                <button
                  type="button"
                  onClick={() => setResultadoFiltro("todas")}
                  className="hover:opacity-70 p-0.5"
                  title="Remover filtro de situação"
                >
                  <X size={10} />
                </button>
              </span>
            )}
            <button
              type="button"
              onClick={handleClearFilters}
              className="text-[11px] font-semibold text-rose-600 hover:underline ml-auto"
            >
              Limpar
            </button>
          </div>
        )}
      </div>

      {/* Lista ou Grade de Registros — aba Caderno: Master-Detail (sidebar de
          cadernos + mesa de fichas); aba Alvos: navegação pastas → fichas em
          largura total */}
      {questoesLoading ? (
        <div className="py-12 text-center text-sm text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
          {examTargetOnly
            ? "Carregando Questões-Alvo..."
            : "Carregando questões do caderno..."}
        </div>
      ) : questoes.length === 0 ? (
        <div className="rounded-[var(--radius)] border border-dashed border-[var(--line)] p-8 text-center space-y-3">
          <GraduationCap
            size={36}
            className="mx-auto text-[color-mix(in_srgb,var(--ink)_35%,transparent)]"
          />
          <div className="max-w-md mx-auto">
            <p className="text-sm font-semibold text-[var(--ink)]">
              Seu caderno de erros está vazio
            </p>
            <p className="mt-1 text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)] leading-relaxed">
              Registre seus erros ou dúvidas de exercícios, simulados e provas para fixação ativa.
            </p>
          </div>
          {onNewQuestao && (
            <button
              type="button"
              onClick={onNewQuestao}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] bg-[var(--signal)] text-white hover:brightness-110 px-4 py-2 text-xs sm:text-sm font-semibold shadow-xs transition active:scale-95"
            >
              <Plus size={16} strokeWidth={2.2} />
              Anotar no Caderno
            </button>
          )}
        </div>
      ) : pastaNavigation ? (
        /* Aba Alvos: navegação em dois níveis sem sidebar — grade de
           pastas/matérias na visão inicial e, ao abrir uma pasta, as fichas
           daquela matéria (com a espiral do caderno) */
        <div className="space-y-4">
          {selectedPasta ? (
            <>
              {/* Visão interna: voltar + nome da matéria + contagem de fichas */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedPasta(null)}
                  className="inline-flex items-center gap-1.5 self-start text-xs sm:text-sm font-semibold text-[var(--signal)] hover:underline transition"
                >
                  <ArrowLeft size={15} />
                  Voltar para matérias
                </button>
                <div className="flex items-center gap-2 min-w-0">
                  <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--warn)_14%,var(--surface))] text-[var(--warn)]">
                    <FolderOpen size={15} />
                  </div>
                  <span
                    className="font-bold text-sm sm:text-base text-[var(--ink)] truncate"
                    title={selectedPasta}
                  >
                    {selectedPasta}
                  </span>
                  <span className="rounded-full bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] text-[var(--warn)] font-bold font-mono text-[11px] px-2.5 py-0.5 border border-[color-mix(in_srgb,var(--warn)_25%,transparent)] shrink-0">
                    {questoesFiltradas.length}{" "}
                    {questoesFiltradas.length === 1 ? "ficha" : "fichas"}
                  </span>
                </div>
              </div>

              {questoesFiltradas.length === 0 ? (
                <div className="rounded-[var(--radius)] border border-dashed border-[var(--line)] bg-[var(--surface)] p-8 text-center space-y-3">
                  <Target
                    size={32}
                    className="mx-auto text-[color-mix(in_srgb,var(--ink)_35%,transparent)]"
                  />
                  <div className="max-w-md mx-auto">
                    <p className="text-sm font-semibold text-[var(--ink)]">
                      Nenhuma ficha de {selectedPasta} encontrada
                    </p>
                    <p className="mt-1 text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)] leading-relaxed">
                      {hasActiveFilters
                        ? "A busca e os filtros ativos não casam com nenhuma Questão-Alvo desta matéria."
                        : `Esta matéria não possui mais Questões-Alvo — volte para escolher outra.`}
                    </p>
                  </div>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleClearFilters}
                      className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)] hover:bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition"
                    >
                      <RotateCcw size={13} />
                      Limpar Filtros
                    </button>
                  )}
                </div>
              ) : (
                <div
                  className={
                    viewMode === "grid"
                      ? "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3 sm:gap-3.5"
                      : "space-y-2.5"
                  }
                >
                  {questoesFiltradas.map(renderCard)}
                </div>
              )}
            </>
          ) : pastasVisiveis.length === 0 && resultadosDiretos.length === 0 ? (
            <div className="rounded-[var(--radius)] border border-dashed border-[var(--line)] bg-[var(--surface)] p-8 text-center space-y-3">
              <Search
                size={32}
                className="mx-auto text-[color-mix(in_srgb,var(--ink)_35%,transparent)]"
              />
              <div className="max-w-md mx-auto">
                <p className="text-sm font-semibold text-[var(--ink)]">
                  Nenhuma Questão-Alvo encontrada
                </p>
                <p className="mt-1 text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)] leading-relaxed">
                  Nenhuma matéria ou ficha casa com a busca e os filtros
                  ativos.
                </p>
              </div>
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)] hover:bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition"
              >
                <RotateCcw size={13} />
                Limpar Filtros
              </button>
            </div>
          ) : (
            <>
              {/* Visão inicial: grade de pastas/matérias (mesmo estilo dos
                  cards de deck da aba Flashcards) */}
              {pastasVisiveis.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
                    <h3 className="font-display text-base font-bold text-[var(--ink)] sm:text-lg">
                      {search.trim() ? "Matérias encontradas" : "Matérias"}
                    </h3>
                    <span className="rounded-full bg-[var(--mist)] px-2 py-0.5 text-xs font-mono font-semibold text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                      {pastasVisiveis.length}
                    </span>
                  </div>
                  <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                    {pastasVisiveis.map(renderPastaCard)}
                  </div>
                </section>
              )}

              {/* Busca com termo específico: resultados diretos de fichas */}
              {resultadosDiretos.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
                    <h3 className="font-display text-base font-bold text-[var(--ink)] sm:text-lg">
                      Fichas encontradas
                    </h3>
                    <span className="rounded-full bg-[var(--mist)] px-2 py-0.5 text-xs font-mono font-semibold text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                      {resultadosDiretos.length}
                    </span>
                  </div>
                  <div
                    className={
                      viewMode === "grid"
                        ? "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3 sm:gap-3.5"
                        : "space-y-2.5"
                    }
                  >
                    {resultadosDiretos.map(renderCard)}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Mobile: Pílulas de Cadernos com rolagem horizontal fluida */}
          <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1 no-scrollbar text-xs">
            <button
              type="button"
              onClick={() => setDisciplinaFiltro("todas")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold text-xs transition shrink-0 ${
                disciplinaFiltro === "todas"
                  ? "bg-[var(--signal)] text-white shadow-2xs"
                  : "border border-[var(--line)] bg-[var(--surface)] text-[color-mix(in_srgb,var(--ink)_75%,transparent)] hover:text-[var(--ink)]"
              }`}
            >
              <BookOpen size={12} />
              <span>Todos</span>
              <span
                className={`font-mono text-[10px] font-bold ${
                  disciplinaFiltro === "todas"
                    ? "opacity-90"
                    : "text-[color-mix(in_srgb,var(--ink)_50%,transparent)]"
                }`}
              >
                {questoes.length}
              </span>
            </button>
            {disciplinas.map((d) => {
              const count = disciplinaCounts.get(d) || 0;
              const isSelected = disciplinaFiltro === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDisciplinaFiltro(isSelected ? "todas" : d)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold text-xs transition shrink-0 ${
                    isSelected
                      ? "bg-[var(--signal)] text-white shadow-2xs"
                      : "border border-[var(--line)] bg-[var(--surface)] text-[color-mix(in_srgb,var(--ink)_75%,transparent)] hover:text-[var(--ink)]"
                  }`}
                >
                  {isSelected ? <FolderOpen size={12} /> : <Folder size={12} />}
                  <span className="max-w-[150px] truncate">{d}</span>
                  <span
                    className={`font-mono text-[10px] font-bold ${
                      isSelected
                        ? "opacity-90"
                        : "text-[color-mix(in_srgb,var(--ink)_50%,transparent)]"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Grid Principal Master-Detail: Sidebar (Desktop) + Mesa de Fichas */}
          <div className="flex flex-col lg:grid lg:grid-cols-[250px_1fr] xl:grid-cols-[270px_1fr] lg:gap-5 items-start">
            {/* Sidebar Desktop: Estante de Cadernos */}
            <aside className="hidden lg:block w-full sticky top-20 shrink-0 space-y-2">
              <div className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] p-2.5 shadow-xs space-y-1">
                <div className="flex items-center justify-between px-2 py-1.5 mb-1 border-b border-[var(--line)]/50">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                    Cadernos
                  </span>
                  <span className="text-[11px] font-mono font-medium text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
                    {disciplinas.length} {disciplinas.length === 1 ? "matéria" : "matérias"}
                  </span>
                </div>

                {/* Todos os Cadernos */}
                <button
                  type="button"
                  onClick={() => setDisciplinaFiltro("todas")}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition ${
                    disciplinaFiltro === "todas"
                      ? "bg-[var(--signal-soft)] text-[var(--signal)] shadow-2xs"
                      : "text-[color-mix(in_srgb,var(--ink)_75%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen
                      size={14}
                      className={
                        disciplinaFiltro === "todas"
                          ? "text-[var(--signal)]"
                          : "text-[color-mix(in_srgb,var(--ink)_50%,transparent)]"
                      }
                    />
                    <span className="truncate">Todos os Cadernos</span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-mono font-bold leading-none shrink-0 ${
                      disciplinaFiltro === "todas"
                        ? "bg-[var(--signal)] text-white"
                        : "bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]"
                    }`}
                  >
                    {questoes.length}
                  </span>
                </button>

                {/* Lista de Matérias */}
                <div className="max-h-[calc(100vh-220px)] overflow-y-auto space-y-0.5 pr-0.5 pt-0.5">
                  {disciplinas.map((d) => {
                    const count = disciplinaCounts.get(d) || 0;
                    const isSelected = disciplinaFiltro === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDisciplinaFiltro(isSelected ? "todas" : d)}
                        title={d}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition ${
                          isSelected
                            ? "bg-[var(--signal-soft)] text-[var(--signal)] shadow-2xs"
                            : "text-[color-mix(in_srgb,var(--ink)_75%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)]"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isSelected ? (
                            <FolderOpen size={14} className="text-[var(--signal)] shrink-0" />
                          ) : (
                            <Folder
                              size={14}
                              className="text-[color-mix(in_srgb,var(--ink)_50%,transparent)] shrink-0"
                            />
                          )}
                          <span className="truncate">{d}</span>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-mono font-bold leading-none shrink-0 ${
                            isSelected
                              ? "bg-[var(--signal)] text-white"
                              : "bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]"
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>

            {/* Conteúdo Principal: Mesa de Fichas */}
            <div className="w-full min-w-0 space-y-3">
              {questoesFiltradas.length === 0 ? (
                <div className="rounded-[var(--radius)] border border-dashed border-[var(--line)] p-8 text-center space-y-3 bg-[var(--surface)]">
                  <GraduationCap
                    size={36}
                    className="mx-auto text-[color-mix(in_srgb,var(--ink)_35%,transparent)]"
                  />
                  <div className="max-w-md mx-auto">
                    <p className="text-sm font-semibold text-[var(--ink)]">
                      Nenhuma anotação encontrada com esses filtros
                    </p>
                    <p className="mt-1 text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)] leading-relaxed">
                      Tente ajustar os filtros ou a busca acima para encontrar suas anotações.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)] hover:bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition"
                  >
                    <RotateCcw size={13} />
                    Limpar Filtros
                  </button>
                </div>
              ) : (
                <>
                  {/* Micro-header da Mesa */}
                  <div className="flex items-center justify-between px-1 py-0.5 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      {disciplinaFiltro !== "todas" ? (
                        <>
                          <FolderOpen size={15} className="text-[var(--signal)] shrink-0" />
                          <span className="font-bold text-[var(--ink)] truncate text-sm">
                            {disciplinaFiltro}
                          </span>
                        </>
                      ) : (
                        <>
                          <BookOpen size={15} className="text-[var(--signal)] shrink-0" />
                          <span className="font-bold text-[var(--ink)] text-sm">
                            Todas as Fichas
                          </span>
                        </>
                      )}
                      <span className="rounded-full bg-[var(--signal-soft)] text-[var(--signal)] font-bold font-mono text-[11px] px-2.5 py-0.5 border border-[var(--signal)]/20 shrink-0">
                        {questoesFiltradas.length}{" "}
                        {questoesFiltradas.length === 1 ? "ficha" : "fichas"}
                      </span>
                    </div>

                    {disciplinaFiltro !== "todas" && (
                      <button
                        type="button"
                        onClick={() => setDisciplinaFiltro("todas")}
                        className="text-xs font-semibold text-[var(--signal)] hover:underline inline-flex items-center gap-1 shrink-0"
                      >
                        ← Ver todas as pastas
                      </button>
                    )}
                  </div>

                  {/* Grid Contínuo sem buracos laterais */}
                  <div
                    className={
                      viewMode === "grid"
                        ? "grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3 sm:gap-3.5"
                        : "space-y-2.5"
                    }
                  >
                    {questoesFiltradas.map(renderCard)}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Leitura Focada da Ficha Completa */}
      <DialogFrame
        open={readingQuestao !== null}
        onClose={() => setReadingQuestao(null)}
        labelledBy="reading-dialog-title"
        cardClassName="surface flex max-h-[90vh] w-full max-w-2xl sm:max-w-3xl flex-col overflow-hidden p-0 shadow-[var(--shadow-lg)] border border-[var(--line)] rounded-[var(--radius)]"
      >
        {readingQuestao && (
          <div className="flex flex-col h-full max-h-[90vh] min-h-0">
            {/* Top Bar com Navegação e Fechar */}
            <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--mist)]/40 px-4 py-2.5 sm:px-6">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] font-medium">
                  {readingIndex >= 0
                    ? `Ficha ${readingIndex + 1} de ${questoesFiltradas.length}`
                    : "Ficha de Estudo"}
                </span>
                {questoesFiltradas.length > 1 && (
                  <div className="flex items-center gap-1 border-l border-[var(--line)] pl-2">
                    <button
                      type="button"
                      disabled={!prevQuestao}
                      onClick={() => prevQuestao && setReadingQuestao(prevQuestao)}
                      className="rounded p-1 text-[var(--ink)] hover:bg-[var(--surface)] disabled:opacity-30 disabled:hover:bg-transparent transition"
                      title="Ficha anterior (←)"
                      aria-label="Ficha anterior"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      disabled={!nextQuestao}
                      onClick={() => nextQuestao && setReadingQuestao(nextQuestao)}
                      className="rounded p-1 text-[var(--ink)] hover:bg-[var(--surface)] disabled:opacity-30 disabled:hover:bg-transparent transition"
                      title="Próxima ficha (→)"
                      aria-label="Próxima ficha"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setReadingQuestao(null)}
                className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)] transition"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            {/* Badges / Header Contextual */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--surface)] px-4 py-3 sm:px-6 text-xs">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0" id="reading-dialog-title">
                {readingQuestao.banca && (
                  <span className="rounded-md bg-[var(--mist)] px-2 py-0.5 font-semibold text-[var(--ink)] border border-[var(--line)] text-[11px]">
                    {readingQuestao.banca}
                  </span>
                )}
                <span className="font-semibold text-[var(--signal)] text-[13px]">
                  {readingQuestao.disciplina}
                </span>
                {readingQuestao.assunto && (
                  <span className="text-[color-mix(in_srgb,var(--ink)_65%,transparent)] font-medium text-[13px] inline-flex items-center gap-1">
                    <ChevronRight size={12} className="shrink-0 opacity-50 text-[var(--signal)]" />
                    <span>{readingQuestao.assunto}</span>
                  </span>
                )}
                {readingQuestao.codigo_questao && (
                  <span className="font-mono text-[11px] font-medium text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
                    #{readingQuestao.codigo_questao}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {readingQuestao.is_exam_target && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--warn)] border border-[color-mix(in_srgb,var(--warn)_25%,transparent)]"
                    title={
                      readingQuestao.ai_variation_mode !== "none"
                        ? `Modo Simulado — variação: ${AI_VARIATION_MODE_LABEL[readingQuestao.ai_variation_mode]}`
                        : "Questão-Alvo de Prova"
                    }
                  >
                    <Target size={11} />
                    Questão-Alvo
                    {readingQuestao.ai_variation_mode !== "none" && (
                      <span className="font-normal opacity-80">
                        · {AI_VARIATION_MODE_LABEL[readingQuestao.ai_variation_mode]}
                      </span>
                    )}
                  </span>
                )}

                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    readingQuestao.status_resultado === "erro"
                      ? "bg-[color-mix(in_srgb,#ef4444_15%,transparent)] text-[#ef4444]"
                      : readingQuestao.status_resultado === "chute"
                      ? "bg-[color-mix(in_srgb,#f59e0b_15%,transparent)] text-[#f59e0b]"
                      : "bg-[color-mix(in_srgb,#8b5cf6_15%,transparent)] text-[#8b5cf6]"
                  }`}
                >
                  {STATUS_RESULTADO_LABEL[readingQuestao.status_resultado]}
                </span>

                <span className="rounded-full bg-[var(--mist)] px-2.5 py-0.5 text-[10px] font-medium text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
                  {CAUSA_ERRO_LABEL[readingQuestao.causa_erro]}
                </span>

                {cardsVinculados.get(readingQuestao.id) ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--signal)_12%,var(--surface))] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--signal)] border border-[color-mix(in_srgb,var(--signal)_25%,transparent)]">
                    <Layers size={11} />
                    {cardsVinculados.get(readingQuestao.id)}{" "}
                    {cardsVinculados.get(readingQuestao.id) === 1 ? "card" : "cards"}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--mist)] px-2 py-0.5 text-[10px] font-medium text-[color-mix(in_srgb,var(--ink)_45%,transparent)]">
                    Sem card
                  </span>
                )}
              </div>
            </div>

            {/* Conteúdo com Scroll */}
            <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 space-y-4">
              {readingQuestao.assunto && (
                <div className="pb-2.5 border-b border-[var(--line)]/60">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--signal)]">
                    Assunto / Tópico
                  </span>
                  <h2 className="text-base sm:text-lg font-bold text-[var(--ink)] mt-0.5">
                    {readingQuestao.assunto}
                  </h2>
                </div>
              )}

              {readingQuestao.aprendizado_chave?.trim() ? (
                <FormattedRuleText
                  text={readingQuestao.aprendizado_chave}
                  className="text-sm sm:text-[15px] font-normal text-[var(--ink)] leading-relaxed select-text"
                />
              ) : (
                <p className="text-sm italic text-[color-mix(in_srgb,var(--ink)_45%,transparent)]">
                  Sem Regra Aprendida registrada — você pode adicioná-la
                  depois editando esta ficha.
                </p>
              )}

              {readingQuestao.enunciado_texto && (
                <div className="mt-4 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--mist)]/40 p-3 sm:p-4 text-xs space-y-1.5">
                  <p className="font-semibold uppercase tracking-wider text-[11px] text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                    Enunciado / Trecho da Questão:
                  </p>
                  <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[color-mix(in_srgb,var(--ink)_85%,transparent)] leading-relaxed bg-[var(--surface)] p-3 rounded border border-[var(--line)]">
                    {readingQuestao.enunciado_texto}
                  </p>
                </div>
              )}

              {(readingQuestao.link_questao || readingQuestao.link_video) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {readingQuestao.link_questao && (
                    <a
                      href={readingQuestao.link_questao}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md bg-[var(--surface)] border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--signal)] hover:bg-[var(--signal-soft)] transition"
                    >
                      <ExternalLink size={13} />
                      {readingQuestao.link_questao.includes("qconcursos")
                        ? "Ver no QConcursos"
                        : "Abrir link da questão"}
                    </a>
                  )}
                  {readingQuestao.link_video && (
                    <a
                      href={readingQuestao.link_video}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md bg-[var(--surface)] border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[#ef4444] hover:bg-red-50 dark:hover:bg-red-950/30 transition"
                    >
                      <Video size={13} />
                      Vídeo Resolução
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Barra de Ações Fixa no Rodapé da Ficha */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] bg-[var(--surface)] px-4 py-3 sm:px-6">
              <div className="flex flex-wrap items-center gap-2">
                {readingQuestao.aprendizado_chave?.trim() ? (
                  <button
                    type="button"
                    onClick={() => handleCopy(readingQuestao.id, readingQuestao.aprendizado_chave)}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--signal)] hover:text-[var(--signal)] transition active:scale-95"
                  >
                    {copiedId === readingQuestao.id ? (
                      <>
                        <Check size={13} className="text-[var(--ok)]" />
                        <span className="text-[var(--ok)] font-semibold">Copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={13} />
                        <span>Copiar Regra</span>
                      </>
                    )}
                  </button>
                ) : null}

                {onGenerateWithAI && (
                  <button
                    type="button"
                    onClick={() => {
                      const q = readingQuestao;
                      setReadingQuestao(null);
                      handleGenerateAIForQuestao(q);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] bg-[color-mix(in_srgb,var(--signal)_12%,var(--surface))] text-[var(--signal)] border border-[color-mix(in_srgb,var(--signal)_30%,transparent)] px-3.5 py-1.5 text-xs font-semibold hover:brightness-110 transition active:scale-95 shadow-2xs"
                    title="Gerar flashcards com IA a partir deste aprendizado"
                  >
                    <Sparkles size={13} />
                    <span>Gerar Flashcards com IA</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const q = readingQuestao;
                    setReadingQuestao(null);
                    setEditingQuestao(q);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_75%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--signal)] transition active:scale-95"
                >
                  <Pencil size={13} />
                  <span>Editar</span>
                </button>

                <button
                  type="button"
                  disabled={deletandoId === readingQuestao.id}
                  onClick={() => {
                    const q = readingQuestao;
                    setReadingQuestao(null);
                    setPendingDeleteQuestao(q);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-transparent px-3 py-1.5 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[color-mix(in_srgb,#ef4444_12%,transparent)] hover:text-[#ef4444] transition active:scale-95"
                >
                  <Trash2 size={13} />
                  <span>Excluir</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </DialogFrame>

      {/* Modal de Edição */}
      <DialogFrame
        open={editingQuestao !== null}
        onClose={() => setEditingQuestao(null)}
        labelledBy="edit-dialog-title"
        cardClassName="surface flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden p-0 shadow-[var(--shadow-lg)] border border-[var(--line)] rounded-[var(--radius)]"
      >
        {editingQuestao && (
          <div className="flex flex-col h-full max-h-[90vh] min-h-0">
            {/* Header fixo do Modal */}
            <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--mist)]/40 px-5 py-3.5 shrink-0">
              <div>
                <h2 id="edit-dialog-title" className="text-base font-bold text-[var(--ink)]">
                  Editar Anotação do Caderno
                </h2>
                <p className="text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                  Atualize os dados, assunto ou a regra aprendida
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingQuestao(null)}
                className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)] transition"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            {/* Conteúdo com Scroll interno perfeito */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              <QuickCaptureForm
                initialData={editingQuestao}
                onCancel={() => setEditingQuestao(null)}
                onSuccess={() => setEditingQuestao(null)}
              />
            </div>
          </div>
        )}
      </DialogFrame>

      {/* Modal de Criação de Card Manual a partir do Caderno */}
      <DialogFrame
        open={manualCardQuestao !== null}
        onClose={() => setManualCardQuestao(null)}
        labelledBy="manual-card-dialog-title"
        cardClassName="surface flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden p-0 shadow-[var(--shadow-lg)] border border-[var(--line)] rounded-[var(--radius)]"
      >
        {manualCardQuestao && (
          <div className="flex flex-col h-full max-h-[90vh] min-h-0">
            <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--mist)]/40 px-5 py-3.5 shrink-0">
              <div>
                <h2 id="manual-card-dialog-title" className="text-base font-bold text-[var(--ink)] flex items-center gap-2">
                  <Layers size={18} className="text-[var(--signal)]" />
                  Criar Flashcard Manual
                </h2>
                <p className="text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                  Crie um flashcard personalizado a partir deste aprendizado do caderno
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualCardQuestao(null)}
                className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)] transition"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* Contexto da questão */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-[var(--mist)] p-2 text-xs">
                <span className="font-semibold text-[var(--signal)]">{manualCardQuestao.disciplina}</span>
                {manualCardQuestao.banca && (
                  <span className="rounded bg-[var(--surface)] px-1.5 py-0.5 border border-[var(--line)] text-[var(--ink)]">
                    {manualCardQuestao.banca}
                  </span>
                )}
                {manualCardQuestao.assunto && (
                  <span className="text-[color-mix(in_srgb,var(--ink)_65%,transparent)] inline-flex items-center gap-1">
                    <ChevronRight size={12} className="shrink-0 opacity-50 text-[var(--signal)]" />
                    <span>{manualCardQuestao.assunto}</span>
                  </span>
                )}
              </div>

              {manualCardFeedback && (
                <div className="rounded-[var(--radius-btn)] bg-[color-mix(in_srgb,var(--ok)_12%,var(--surface))] p-2.5 text-xs font-semibold text-[var(--ok)] flex items-center gap-1.5">
                  <Check size={14} />
                  {manualCardFeedback}
                </div>
              )}

              {manualCardError && (
                <div className="rounded-[var(--radius-btn)] bg-red-500/10 border border-red-500/30 p-2.5 text-xs font-semibold text-red-400 flex items-center gap-1.5">
                  <AlertCircle size={14} />
                  {manualCardError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FlashcardSideComposer
                  side="frente"
                  label="Frente (Pergunta / Enunciado)"
                  textValue={cardFrente}
                  onTextChange={setCardFrente}
                  imageUrl={cardFrenteImg}
                  onImageChange={setCardFrenteImg}
                  disabled={savingManualCard}
                />
                <FlashcardSideComposer
                  side="verso"
                  label="Verso (Resposta / Regra)"
                  textValue={cardVerso}
                  onTextChange={setCardVerso}
                  imageUrl={cardVersoImg}
                  onImageChange={setCardVersoImg}
                  disabled={savingManualCard}
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 p-3 sm:px-5 border-t border-[var(--line)] bg-[var(--surface)] shrink-0">
              <button
                type="button"
                onClick={() => setManualCardQuestao(null)}
                className="rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--mist)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  savingManualCard ||
                  (!cardFrente.trim() && !cardFrenteImg) ||
                  (!cardVerso.trim() && !cardVersoImg)
                }
                onClick={handleSaveManualCard}
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] bg-[var(--signal)] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
              >
                {savingManualCard ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Check size={14} />
                )}
                {savingManualCard ? "Salvando…" : "Salvar Flashcard"}
              </button>
            </div>
          </div>
        )}
      </DialogFrame>

      {/* Confirmação de Exclusão */}
      <ConfirmDialog
        open={pendingDeleteQuestao !== null}
        title="Excluir questão do caderno"
        message={`Tem certeza que deseja remover esta anotação do caderno (${pendingDeleteQuestao?.codigo_questao || pendingDeleteQuestao?.disciplina || "Item"})? O aprendizado registrado e os eventuais flashcards vinculados serão excluídos.`}
        confirmLabel={deletandoId ? "Excluindo…" : "Excluir"}
        cancelLabel="Cancelar"
        confirmVariant="danger"
        onConfirm={handleDeleteConfirm}
        onCancel={() => setPendingDeleteQuestao(null)}
      />
    </div>
  );
}
