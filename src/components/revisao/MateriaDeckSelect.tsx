"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { useRevisao } from "./RevisaoProvider";
import {
  findDeckLabelConflicts,
  normalizeDeckLabel,
  type DeckLabelInfo,
} from "@/lib/revisao/label-utils";

/**
 * Seletor unificado de matéria/deck do módulo Revisão: escolher um
 * rótulo existente (matérias do planejamento + decks/rotulagens locais)
 * ou criar um novo rapidamente — sem cadastrar matéria no planejamento
 * principal — com checagem automática de duplicidade (acentos, caixa e
 * espaços; decks pausados e arquivados incluídos).
 *
 * Convenção do valor: selecionar uma opção da lista ou clicar em
 * "Usar esta" grava o nome CANÔNICO do rótulo existente. Os formulários
 * comparam essa igualdade exata para liberar o submit — texto quase
 * igual (mesma matéria com acento/caixa diferente) é barrado.
 */
export function MateriaDeckSelect({
  label,
  value,
  onChange,
  required,
  placeholder,
  autoFocus,
  createLabel = "Nova matéria / deck",
  onUseExisting,
}: {
  label: string;
  value: string;
  onChange: (nome: string) => void;
  required?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  /** Rótulo da ação de criação rápida no rodapé da lista. */
  createLabel?: string;
  /**
   * Fluxos onde "usar a existente" vai além de selecionar (ex.: o form
   * de Novo Deck apenas fecha — o deck já existe, nada a criar).
   */
  onUseExisting?: (nome: string) => void;
}) {
  const { materias, deckLabelCandidates } = useRevisao();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Fecha ao clicar fora (mesmo padrão do ComboboxSelect do QuickCapture)
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
      };
    }
  }, [isOpen]);

  const trimmed = value.trim();

  const conflict = useMemo(
    () => findDeckLabelConflicts(trimmed, deckLabelCandidates),
    [trimmed, deckLabelCandidates],
  );

  // Aviso de duplicidade só quando o texto digitado NÃO é o nome
  // canônico da existente — selecionar (lista ou "Usar esta") grava o
  // nome exato e o aviso some, liberando o submit no formulário.
  const exactConflict: DeckLabelInfo | null =
    conflict.exact && conflict.exact.nome !== trimmed ? conflict.exact : null;
  const similar =
    !exactConflict && !conflict.exact
      ? conflict.similar.filter((s) => s.nome !== trimmed)
      : [];
  const isNewLabel = trimmed.length > 0 && !conflict.exact;

  const options = useMemo(() => materias.map((m) => m.nome), [materias]);

  const filtered = useMemo(() => {
    const q = normalizeDeckLabel(trimmed);
    if (!q) return options;
    return options.filter((opt) => normalizeDeckLabel(opt).includes(q));
  }, [options, trimmed]);

  const selectExisting = (nome: string) => {
    onChange(nome);
    setIsOpen(false);
    onUseExisting?.(nome);
  };

  const confirmCreate = () => {
    if (trimmed) {
      // Mantém o texto digitado como rótulo novo (o hint abaixo confirma)
      setIsOpen(false);
    } else {
      inputRef.current?.focus();
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
        {label}
      </label>
      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          value={value}
          required={required}
          autoFocus={autoFocus}
          placeholder={placeholder}
          onChange={(e) => {
            onChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setIsOpen(false);
            }
          }}
          className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] pl-3 pr-8 py-2.5 text-sm text-[var(--ink)] outline-none transition placeholder:text-[color-mix(in_srgb,var(--ink)_35%,transparent)] focus:border-[var(--signal)] focus:ring-2 focus:ring-[var(--signal-soft)]"
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.preventDefault();
            setIsOpen((prev) => !prev);
          }}
          className="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] hover:text-[var(--ink)] transition"
          title="Ver opções"
          aria-label="Ver matérias e decks existentes"
        >
          <ChevronDown
            size={15}
            className={`transition-transform duration-150 ${
              isOpen ? "rotate-180 text-[var(--signal)]" : ""
            }`}
          />
        </button>
      </div>

      {/* Duplicidade exata (normalizada) — pausados e arquivados contam */}
      {exactConflict && (
        <div
          role="alert"
          className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-[var(--radius-btn)] border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[color-mix(in_srgb,var(--warn)_10%,var(--surface))] px-2.5 py-2 text-[11px] leading-snug text-[var(--warn)]"
        >
          <span>
            Já existe: <strong className="font-bold">{exactConflict.nome}</strong>
            {exactConflict.paused && " (pausado)"}
            {exactConflict.archived && " (arquivado)"}
          </span>
          <button
            type="button"
            onClick={() => selectExisting(exactConflict.nome)}
            className="shrink-0 rounded-full bg-[var(--warn)] px-2.5 py-1 text-[10px] font-bold text-white transition hover:brightness-110 active:scale-95 dark:text-neutral-950"
          >
            Usar esta
          </button>
        </div>
      )}

      {/* Sugestão discreta de rótulo parecido — criação segue permitida */}
      {!exactConflict && similar.length > 0 && (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[10.5px] leading-snug text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
          <span>
            Parece com{" "}
            <strong className="font-semibold text-[var(--ink)]">
              {similar[0].nome}
            </strong>
            ?
          </span>
          <button
            type="button"
            onClick={() => selectExisting(similar[0].nome)}
            className="font-semibold text-[var(--signal)] hover:underline"
          >
            usar existente
          </button>
          <span>— ou mantenha o texto para criar um rótulo novo.</span>
        </p>
      )}

      {/* Confirmação de rótulo novo (rotulagem rápida, só na Revisão) */}
      {isNewLabel && similar.length === 0 && (
        <p className="mt-1.5 flex items-center gap-1 text-[10.5px] leading-snug text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
          <Plus size={11} className="shrink-0 text-[var(--signal)]" />
          Rótulo novo — criado aqui na Revisão ao salvar, sem ir para o
          planejamento.
        </p>
      )}

      {isOpen && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-52 overflow-y-auto rounded-[var(--radius-tag)] border border-[var(--line)] bg-[var(--surface)] py-1 shadow-lg backdrop-blur-md">
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-xs text-[color-mix(in_srgb,var(--ink)_45%,transparent)]">
              Nenhuma matéria/deck parecido — o texto digitado criará um novo.
            </div>
          ) : (
            filtered.map((opt) => {
              const isSelected =
                normalizeDeckLabel(opt) === normalizeDeckLabel(trimmed);
              return (
                <button
                  key={opt}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectExisting(opt);
                  }}
                  className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition ${
                    isSelected
                      ? "bg-[color-mix(in_srgb,var(--signal)_12%,var(--surface))] font-medium text-[var(--signal)]"
                      : "text-[var(--ink)] hover:bg-[var(--mist)] hover:text-[var(--ink)]"
                  }`}
                >
                  <span className="truncate">{opt}</span>
                  {isSelected && (
                    <span className="text-[10px] text-[var(--signal)]">✓</span>
                  )}
                </button>
              );
            })
          )}
          {/* Criação rápida de rótulo — mesmo padrão nas três abas */}
          <div className="sticky bottom-0 border-t border-[var(--line)]/60 bg-[var(--surface)] p-1">
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                confirmCreate();
              }}
              className="flex w-full items-center gap-1.5 rounded px-2.5 py-1.5 text-left text-xs font-semibold text-[var(--signal)] transition hover:bg-[var(--signal-soft)]"
            >
              <Plus size={13} className="shrink-0" />
              <span className="truncate">
                {trimmed ? `${createLabel}: “${trimmed}”` : createLabel}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
