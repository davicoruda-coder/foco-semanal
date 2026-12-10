/* eslint-disable @next/next/no-img-element */
"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Check,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { Flashcard, MateriaRevisao, NivelDominio } from "@/lib/revisao/types";
import { NIVEL_DOMINIO_LABEL } from "@/lib/revisao/types";
import { filterDeckCards } from "@/lib/revisao/deck-utils";
import { DialogFrame } from "@/components/DialogFrame";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useRevisao } from "./RevisaoProvider";
import { FlashcardSideComposer } from "./FlashcardSideComposer";
import { FlashcardImageLightbox } from "./FlashcardImageLightbox";
import { FormattedRuleText } from "./FormattedRuleText";

interface FlashcardManagerModalProps {
  materia: MateriaRevisao;
  onClose: () => void;
  /** Atualiza a matéria em gestão após renomear o deck. */
  onRenamed: (materia: MateriaRevisao) => void;
}

export function FlashcardManagerModal({
  materia,
  onClose,
  onRenamed,
}: FlashcardManagerModalProps) {
  const {
    allFlashcards,
    updateFlashcard,
    deleteFlashcard,
    deleteDeckCompletely,
    addFlashcardManual,
    materias,
    renameDeck,
  } = useRevisao();

  const [search, setSearch] = useState("");
  const [showNewCard, setShowNewNewCard] = useState(false);
  const [newFrente, setNewFrente] = useState("");
  const [newVerso, setNewVerso] = useState("");
  const [newFrenteImg, setNewFrenteImg] = useState<string | null>(null);
  const [newVersoImg, setNewVersoImg] = useState<string | null>(null);
  const [savingNew, setSavingNew] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  // Edição inline
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editFrente, setEditFrente] = useState("");
  const [editVerso, setEditVerso] = useState("");
  const [editFrenteImg, setEditFrenteImg] = useState<string | null>(null);
  const [editVersoImg, setEditVersoImg] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Lightbox para visualização de imagem em tamanho real
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  // Confirmação de exclusão
  const [pendingDeleteCard, setPendingDeleteCard] = useState<Flashcard | null>(
    null,
  );

  // Confirmação de exclusão completa do deck (cards + matéria + imagens)
  const [pendingDeleteDeck, setPendingDeleteDeck] = useState(false);
  const [deletingDeck, setDeletingDeck] = useState(false);

  // Renomeação inline do deck (no título do modal)
  const [renamingDeck, setRenamingDeck] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [savingRename, setSavingRename] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const materiaNomeLower = (materia.nome || "").trim().toLowerCase();

  // Filtrar cartões desta matéria (mesma regra de casamento da listagem)
  const materiaCards = useMemo(
    () => filterDeckCards(allFlashcards, materiaNomeLower),
    [allFlashcards, materiaNomeLower],
  );

  // Filtrar pela busca
  const filteredCards = useMemo(() => {
    if (!search.trim()) return materiaCards;
    const term = search.toLowerCase();
    return materiaCards.filter(
      (c) =>
        c.frente.toLowerCase().includes(term) ||
        c.verso.toLowerCase().includes(term),
    );
  }, [materiaCards, search]);

  // Criar novo card manual (permite texto, imagem, ou ambos)
  async function handleCreateManual(e: React.FormEvent) {
    e.preventDefault();
    const hasFront = Boolean(newFrente.trim() || newFrenteImg);
    const hasBack = Boolean(newVerso.trim() || newVersoImg);
    if (!hasFront || !hasBack) return;

    setSavingNew(true);
    setCreateError(null);
    try {
      const card = await addFlashcardManual(
        materia.nome,
        newFrente.trim(),
        newVerso.trim(),
        undefined,
        newFrenteImg,
        newVersoImg,
      );
      if (!card) {
        throw new Error(
          "Não foi possível salvar o flashcard. Verifique a conexão com o banco de dados.",
        );
      }
      setNewFrente("");
      setNewVerso("");
      setNewFrenteImg(null);
      setNewVersoImg(null);
      setShowNewNewCard(false);
      setSuccessNotice("Flashcard salvo com sucesso!");
      setTimeout(() => setSuccessNotice(null), 3000);
    } catch (err: unknown) {
      console.error("[FlashcardManagerModal] erro ao salvar card:", err);
      const msg =
        err instanceof Error ? err.message : "Erro ao salvar flashcard.";
      setCreateError(msg);
    } finally {
      setSavingNew(false);
    }
  }

  // Iniciar edição
  function startEditing(card: Flashcard) {
    setEditingCardId(card.id);
    setEditFrente(card.frente || "");
    setEditVerso(card.verso || "");
    setEditFrenteImg(card.frente_imagem_url || null);
    setEditVersoImg(card.verso_imagem_url || null);
    setEditError(null);
  }

  // Salvar edição
  async function handleSaveEdit(cardId: string) {
    const hasFront = Boolean(editFrente.trim() || editFrenteImg);
    const hasBack = Boolean(editVerso.trim() || editVersoImg);
    if (!hasFront || !hasBack) return;

    setSavingEdit(true);
    setEditError(null);
    try {
      const ok = await updateFlashcard(cardId, {
        frente: editFrente.trim(),
        verso: editVerso.trim(),
        frente_imagem_url: editFrenteImg,
        verso_imagem_url: editVersoImg,
      });
      if (!ok) {
        throw new Error("Não foi possível atualizar o flashcard.");
      }
      setEditingCardId(null);
    } catch (err: unknown) {
      console.error("[FlashcardManagerModal] erro ao editar:", err);
      const msg =
        err instanceof Error ? err.message : "Erro ao atualizar flashcard.";
      setEditError(msg);
    } finally {
      setSavingEdit(false);
    }
  }

  // Confirmar exclusão
  async function handleConfirmDelete() {
    if (!pendingDeleteCard) return;
    await deleteFlashcard(pendingDeleteCard.id);
    setPendingDeleteCard(null);
    if (editingCardId === pendingDeleteCard.id) {
      setEditingCardId(null);
    }
  }

  // Confirmar exclusão completa do deck: flashcards (com imagens) + matéria
  async function handleConfirmDeleteDeck() {
    if (deletingDeck) return;
    setDeletingDeck(true);
    try {
      const ids = materiaCards.map((c) => c.id);
      const ok = await deleteDeckCompletely(materia, ids);
      if (ok) {
        setPendingDeleteDeck(false);
        onClose(); // o deck deixou de existir — fecha o gerenciador
      }
    } finally {
      setDeletingDeck(false);
    }
  }

  // Abrir edição inline do nome do deck
  function startRenaming() {
    setRenamingDeck(true);
    setRenameValue(materia.nome);
    setRenameError(null);
  }

  // Cancelar edição do nome
  function cancelRenaming() {
    setRenamingDeck(false);
    setRenameValue("");
    setRenameError(null);
  }

  // Salvar novo nome: renomeia matéria, flashcards vinculados e referências
  // (decks pausados / nomes ocultos) no estado e no Supabase
  async function handleSaveRename(e: React.FormEvent) {
    e.preventDefault();
    if (savingRename) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenameError("Digite um nome para o deck.");
      return;
    }
    if (trimmed === (materia.nome || "").trim()) {
      cancelRenaming(); // nome não mudou
      return;
    }
    const collision = materias.some(
      (m) =>
        m.id !== materia.id &&
        (m.nome || "").trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (collision) {
      setRenameError("Já existe um deck com este nome.");
      return;
    }
    setSavingRename(true);
    setRenameError(null);
    try {
      const nova = await renameDeck(materia, trimmed);
      if (nova) {
        setRenamingDeck(false);
        setRenameValue("");
        onRenamed(nova);
      } else {
        setRenameError("Não foi possível renomear o deck. Tente novamente.");
      }
    } finally {
      setSavingRename(false);
    }
  }

  const isNewCardValid =
    (Boolean(newFrente.trim()) || Boolean(newFrenteImg)) &&
    (Boolean(newVerso.trim()) || Boolean(newVersoImg));

  const isEditCardValid =
    (Boolean(editFrente.trim()) || Boolean(editFrenteImg)) &&
    (Boolean(editVerso.trim()) || Boolean(editVersoImg));

  return (
    <>
      <DialogFrame
        open={true}
        onClose={onClose}
        labelledBy="modal-materia-title"
        overlayClassName="z-[60]"
        cardClassName="surface flex max-h-[85vh] sm:max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden p-0 shadow-2xl border border-[var(--line)] rounded-[var(--radius)]"
      >
        <div className="flex flex-col h-full max-h-[85vh] sm:max-h-[88vh] min-h-0">
          {/* Header do Modal */}
          <div className="flex items-center justify-between border-b border-[var(--line)] p-4 sm:px-6 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="grid size-9 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)] shrink-0">
                <Layers size={18} />
              </div>
              <div className="min-w-0">
                {renamingDeck ? (
                  <form
                    onSubmit={handleSaveRename}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={renameValue}
                      onChange={(e) => {
                        setRenameValue(e.target.value);
                        setRenameError(null);
                      }}
                      disabled={savingRename}
                      maxLength={60}
                      aria-label="Novo nome do deck"
                      className="w-36 sm:w-52 rounded-[var(--radius-btn)] border border-[var(--signal)]/50 bg-[var(--surface)] px-2.5 py-1 text-sm font-semibold text-[var(--ink)] outline-none focus:border-[var(--signal)] disabled:opacity-60"
                    />
                    <button
                      type="submit"
                      disabled={savingRename || !renameValue.trim()}
                      title="Salvar novo nome"
                      className="rounded p-1 text-[var(--signal)] transition hover:bg-[var(--signal-soft)] disabled:opacity-50"
                    >
                      {savingRename ? (
                        <span className="text-xs font-semibold">...</span>
                      ) : (
                        <Check size={15} strokeWidth={2.5} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={cancelRenaming}
                      disabled={savingRename}
                      title="Cancelar renomeação"
                      className="rounded p-1 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] transition hover:bg-[var(--mist)] hover:text-[var(--ink)] disabled:opacity-50"
                    >
                      <X size={15} />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <h3
                      id="modal-materia-title"
                      className="font-display text-base sm:text-lg font-bold text-[var(--ink)] truncate"
                    >
                      {materia.nome}
                    </h3>
                    <button
                      type="button"
                      onClick={startRenaming}
                      title="Renomear deck"
                      aria-label="Renomear deck"
                      className="p-1 rounded-lg text-[color-mix(in_srgb,var(--ink)_40%,transparent)] transition hover:text-[var(--signal)] hover:bg-[var(--mist)] shrink-0"
                    >
                      <Pencil size={13} />
                    </button>
                  </div>
                )}
                {renamingDeck && renameError ? (
                  <p className="text-xs font-medium text-red-500 leading-relaxed">
                    {renameError}
                  </p>
                ) : (
                  <p className="text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                    {materiaCards.length}{" "}
                    {materiaCards.length === 1
                      ? "flashcard cadastrado"
                      : "flashcards cadastrados"}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!showNewCard && materiaCards.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowNewNewCard(true)}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] bg-[var(--signal)] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-95 whitespace-nowrap shrink-0"
                >
                  <Plus size={14} strokeWidth={2.5} />
                  <span className="hidden sm:inline">Novo Card</span>
                  <span className="sm:hidden">Novo</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setPendingDeleteDeck(true)}
                title="Apagar o deck junto com todos os seus flashcards (inclui imagens)"
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-red-500/40 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-red-500 transition hover:bg-red-500/10 active:scale-95 whitespace-nowrap shrink-0"
              >
                <Trash2 size={14} strokeWidth={2.5} />
                <span className="hidden sm:inline">Apagar deck</span>
                <span className="sm:hidden">Apagar</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] transition hover:bg-[var(--mist)] hover:text-[var(--ink)]"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Barra de Busca & Ações */}
          <div className="border-b border-[var(--line)] bg-[color-mix(in_srgb,var(--mist)_30%,var(--surface))] p-3 sm:px-6 shrink-0">
          <div className="relative">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[color-mix(in_srgb,var(--ink)_45%,transparent)]"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar pergunta ou resposta..."
              className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] py-1.5 pl-9 pr-3 text-xs text-[var(--ink)] placeholder:text-[color-mix(in_srgb,var(--ink)_40%,transparent)] outline-none focus:border-[var(--signal)]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] hover:text-[var(--ink)]"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

          {/* Formulário: Adicionar Novo Card Manual */}
          {/* Formulário: Adicionar Novo Card Manual com Campos Acoplados */}
          {showNewCard && (
            <form
              onSubmit={handleCreateManual}
              className="border-b border-[var(--signal)]/30 bg-[color-mix(in_srgb,var(--signal)_4%,var(--surface))] p-4 sm:px-6 space-y-3.5 shrink-0 animate-in fade-in duration-150"
            >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--signal)]">
                Criar Flashcard
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowNewNewCard(false);
                  setNewFrente("");
                  setNewVerso("");
                  setNewFrenteImg(null);
                  setNewVersoImg(null);
                  setCreateError(null);
                }}
                className="text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:text-[var(--ink)]"
              >
                Cancelar
              </button>
            </div>

            {createError && (
              <div className="flex items-center gap-2 rounded-[var(--radius-tag)] border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-400">
                <AlertCircle size={15} className="shrink-0" />
                <span>{createError}</span>
              </div>
            )}

            {/* Grid 2 Colunas: Frente e Verso lado a lado no desktop */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FlashcardSideComposer
                side="frente"
                label="Frente (Pergunta)"
                textValue={newFrente}
                onTextChange={setNewFrente}
                imageUrl={newFrenteImg}
                onImageChange={setNewFrenteImg}
                disabled={savingNew}
                onLightboxOpen={setLightboxSrc}
              />
              <FlashcardSideComposer
                side="verso"
                label="Verso (Resposta)"
                textValue={newVerso}
                onTextChange={setNewVerso}
                imageUrl={newVersoImg}
                onImageChange={setNewVersoImg}
                disabled={savingNew}
                onLightboxOpen={setLightboxSrc}
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1 border-t border-[var(--line)]/50">
              <button
                type="button"
                onClick={() => {
                  setShowNewNewCard(false);
                  setNewFrente("");
                  setNewVerso("");
                  setNewFrenteImg(null);
                  setNewVersoImg(null);
                  setCreateError(null);
                }}
                className="rounded-[var(--radius-btn)] border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--mist)] transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingNew || !isNewCardValid}
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] bg-[var(--signal)] px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-50 active:scale-95 cursor-pointer"
              >
                {savingNew ? "Salvando..." : "Salvar Flashcard"}
              </button>
            </div>
          </form>
        )}

        {/* Lista de Cards */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3 min-h-0">
          {successNotice && (
            <div className="flex items-center gap-2 rounded-[var(--radius-tag)] border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs font-semibold text-emerald-400">
              <Check size={14} className="shrink-0" />
              <span>{successNotice}</span>
            </div>
          )}
          {filteredCards.length === 0 ? (
            <div className="rounded-[var(--radius)] border border-dashed border-[var(--line)] p-6 sm:p-8 text-center space-y-3">
              <div className="mx-auto grid size-10 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)]">
                <Layers size={20} strokeWidth={2} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-[var(--ink)]">
                  {search ? "Nenhum flashcard encontrado" : "Nenhum flashcard nesta matéria ainda"}
                </p>
                <p className="text-xs text-[color-mix(in_srgb,var(--ink)_55%,transparent)] max-w-sm mx-auto leading-relaxed">
                  {search
                    ? "Tente buscar por outras palavras-chave ou limpe a pesquisa."
                    : "Comece criando seu primeiro cartão com perguntas e respostas ou anexe fotos e prints."}
                </p>
              </div>
              {!search && !showNewCard && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowNewNewCard(true)}
                    className="inline-flex items-center gap-2 rounded-[var(--radius-btn)] bg-[var(--signal)] px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-95"
                  >
                    <Plus size={15} strokeWidth={2.5} />
                    <span>Criar Primeiro Card</span>
                  </button>
                </div>
              )}
              {search && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--mist)] transition"
                  >
                    <X size={13} />
                    <span>Limpar busca</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            filteredCards.map((card, idx) => {
              const isEditing = editingCardId === card.id;
              const isAI = card.origem === "ia" || !card.questao_id;
              const isCaderno = Boolean(card.questao_id);
              const nivel = (card.nivel_dominio ?? 0) as NivelDominio;
              const hasImages = Boolean(card.frente_imagem_url || card.verso_imagem_url);

              return (
                <div
                  key={card.id}
                  className="surface rounded-[var(--radius-tag)] border border-[var(--line)] p-3.5 space-y-2.5 transition hover:border-[color-mix(in_srgb,var(--signal)_30%,var(--line))] shadow-xs"
                >
                  {/* Cabeçalho do Card (Badges & Ações) */}
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--line)]/50 pb-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-medium">
                      <span className="text-[color-mix(in_srgb,var(--ink)_45%,transparent)] font-mono-num font-semibold">
                        #{idx + 1}
                      </span>

                      {/* Badge de Origem */}
                      {isAI ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,#a855f7_12%,transparent)] px-2 py-0.5 text-[#a855f7] dark:text-[#c084fc]">
                          <Sparkles size={10} /> IA
                        </span>
                      ) : isCaderno ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-blue-600 dark:text-blue-400">
                          <BookOpen size={10} /> Caderno
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-emerald-600 dark:text-emerald-400">
                          <Pencil size={10} /> Manual
                        </span>
                      )}

                      {/* Badge de formato do card (Híbrido / Imagem / Texto) */}
                      {(() => {
                        const hasFrontImg = Boolean(card.frente_imagem_url);
                        const hasBackImg = Boolean(card.verso_imagem_url);
                        const hasFrontText = Boolean(card.frente?.trim());
                        const hasBackText = Boolean(card.verso?.trim());
                        const isHybrid =
                          (hasFrontImg && hasFrontText) ||
                          (hasBackImg && hasBackText) ||
                          (hasFrontImg && hasBackText) ||
                          (hasFrontText && hasBackImg);
                        const isOnlyImg = (hasFrontImg || hasBackImg) && !hasFrontText && !hasBackText;

                        if (isHybrid) {
                          return (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,#a855f7_12%,transparent)] px-2 py-0.5 text-[#a855f7] dark:text-[#c084fc] font-semibold">
                              <Sparkles size={10} /> Híbrido
                            </span>
                          );
                        }
                        if (isOnlyImg) {
                          return (
                            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-blue-600 dark:text-blue-400">
                              <ImageIcon size={10} /> Imagem
                            </span>
                          );
                        }
                        return null;
                      })()}

                      {/* Badge de Domínio */}
                      <span className="rounded-full bg-[var(--mist)] px-2 py-0.5 text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                        {NIVEL_DOMINIO_LABEL[nivel] || "Novo"}
                      </span>

                      {/* Próxima revisão */}
                      {card.proxima_revisao && (
                        <span className="inline-flex items-center gap-1 text-[color-mix(in_srgb,var(--ink)_45%,transparent)]">
                          <Calendar size={10} />
                          <span>
                            {card.proxima_revisao.split("-").reverse().join("/")}
                          </span>
                        </span>
                      )}
                    </div>

                    {/* Botões de Ação */}
                    <div className="flex items-center gap-1 shrink-0">
                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => startEditing(card)}
                          title="Editar este cartão"
                          className="rounded p-1 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--signal)] transition"
                        >
                          <Pencil size={13} strokeWidth={2} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPendingDeleteCard(card)}
                        title="Excluir este cartão"
                        className="rounded p-1 text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:bg-[var(--warn-soft)] hover:text-[var(--warn)] transition"
                      >
                        <Trash2 size={13} strokeWidth={2} />
                      </button>
                    </div>
                  </div>

                  {/* Conteúdo do Card */}
                  {isEditing ? (
                    <div className="space-y-2.5 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <FlashcardSideComposer
                          side="frente"
                          label="Frente (Pergunta)"
                          textValue={editFrente}
                          onTextChange={setEditFrente}
                          imageUrl={editFrenteImg}
                          onImageChange={setEditFrenteImg}
                          disabled={savingEdit}
                          onLightboxOpen={setLightboxSrc}
                          compact
                        />
                        <FlashcardSideComposer
                          side="verso"
                          label="Verso (Resposta)"
                          textValue={editVerso}
                          onTextChange={setEditVerso}
                          imageUrl={editVersoImg}
                          onImageChange={setEditVersoImg}
                          disabled={savingEdit}
                          onLightboxOpen={setLightboxSrc}
                          compact
                        />
                      </div>

                      {editError && (
                        <div className="flex items-center gap-2 rounded-[var(--radius-tag)] border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-400">
                          <AlertCircle size={14} className="shrink-0" />
                          <span>{editError}</span>
                        </div>
                      )}

                      <div className="flex justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setEditingCardId(null)}
                          className="rounded-[var(--radius-btn)] border border-[var(--line)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--mist)] transition"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit || !isEditCardValid}
                          onClick={() => handleSaveEdit(card.id)}
                          className="inline-flex items-center gap-1 rounded-[var(--radius-btn)] bg-[var(--signal)] px-3 py-1 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 transition active:scale-95"
                        >
                          <Check size={13} strokeWidth={2.5} />
                          {savingEdit ? "Salvando..." : "Salvar"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
                      {/* Frente */}
                      <div className="rounded-[var(--radius-tag)] bg-[color-mix(in_srgb,var(--mist)_45%,var(--surface))] p-3 border border-[var(--line)]/60 flex flex-col justify-between space-y-2">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-semibold tracking-wider uppercase text-[color-mix(in_srgb,var(--ink)_55%,transparent)] bg-[var(--surface)] border border-[var(--line)]/50">
                              Frente
                            </span>
                          </div>
                          {card.frente_imagem_url && (
                            <div
                              onClick={() => setLightboxSrc(card.frente_imagem_url!)}
                              className="group/img relative cursor-pointer overflow-hidden rounded-md border border-[var(--line)] bg-black/5 hover:opacity-95 transition"
                              title="Clique para ampliar"
                            >
                              <img
                                src={card.frente_imagem_url}
                                alt="Imagem da Frente"
                                className="max-h-24 w-auto object-contain mx-auto"
                              />
                              <div className="absolute right-1 bottom-1 rounded bg-black/60 p-1 text-white opacity-0 group-hover/img:opacity-100 transition">
                                <Maximize2 size={11} />
                              </div>
                            </div>
                          )}
                          {card.frente ? (
                            <FormattedRuleText
                              text={card.frente}
                              className="text-[13px] font-medium text-[var(--ink)] leading-relaxed line-clamp-4"
                            />
                          ) : (
                            <p className="text-[11px] italic text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
                              (Card visual — baseado em imagem)
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Verso */}
                      <div className="rounded-[var(--radius-tag)] bg-[color-mix(in_srgb,var(--ok,#16a34a)_5%,var(--surface))] p-3 border border-[color-mix(in_srgb,var(--ok,#16a34a)_25%,transparent)] flex flex-col justify-between space-y-2">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-semibold tracking-wider uppercase text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/20">
                              Verso
                            </span>
                          </div>
                          {card.verso_imagem_url && (
                            <div
                              onClick={() => setLightboxSrc(card.verso_imagem_url!)}
                              className="group/img relative cursor-pointer overflow-hidden rounded-md border border-[var(--line)] bg-black/5 hover:opacity-95 transition"
                              title="Clique para ampliar"
                            >
                              <img
                                src={card.verso_imagem_url}
                                alt="Imagem do Verso"
                                className="max-h-24 w-auto object-contain mx-auto"
                              />
                              <div className="absolute right-1 bottom-1 rounded bg-black/60 p-1 text-white opacity-0 group-hover/img:opacity-100 transition">
                                <Maximize2 size={11} />
                              </div>
                            </div>
                          )}
                          {card.verso ? (
                            <FormattedRuleText
                              text={card.verso}
                              className="text-[13px] text-[var(--ink)] leading-relaxed line-clamp-4"
                            />
                          ) : (
                            <p className="text-[11px] italic text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
                              (Card visual — baseado em imagem)
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

          {/* Rodapé */}
          <div className="border-t border-[var(--line)] bg-[color-mix(in_srgb,var(--mist)_20%,var(--surface))] p-3 sm:px-6 flex justify-between items-center text-xs text-[color-mix(in_srgb,var(--ink)_55%,transparent)] shrink-0">
            <span>{filteredCards.length} de {materiaCards.length} cards listados</span>
            <button
              type="button"
              onClick={onClose}
              className="rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-4 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--mist)] transition"
            >
              Fechar
            </button>
          </div>
        </div>
      </DialogFrame>

      {/* Confirmação de exclusão de card */}
      <ConfirmDialog
        open={pendingDeleteCard !== null}
        title="Excluir Flashcard"
        message="Deseja realmente excluir este cartão? O histórico de repetição espaçada deste card será apagado."
        confirmLabel="Excluir"
        cancelLabel="Cancelar"
        confirmVariant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDeleteCard(null)}
      />

      {/* Confirmação de exclusão completa do deck (junto com todos os cards) */}
      <ConfirmDialog
        open={pendingDeleteDeck}
        title="Apagar deck"
        message={
          materiaCards.length > 0
            ? `Isso apaga o deck "${materia.nome}" junto com ${materiaCards.length} ${
                materiaCards.length === 1 ? "card" : "cards"
              }, incluindo o histórico de revisão e as imagens anexadas. Esta ação não pode ser desfeita.`
            : `Isso apaga o deck "${materia.nome}". Ele não possui cards. Esta ação não pode ser desfeita.`
        }
        confirmLabel={deletingDeck ? "Apagando..." : "Apagar deck"}
        cancelLabel="Cancelar"
        confirmVariant="danger"
        onConfirm={handleConfirmDeleteDeck}
        onCancel={() => {
          if (!deletingDeck) setPendingDeleteDeck(false);
        }}
      />

      {/* Modal Lightbox para visualização em alta resolução */}
      {lightboxSrc && (
        <FlashcardImageLightbox
          src={lightboxSrc}
          onClose={() => setLightboxSrc(null)}
        />
      )}
    </>
  );
}
