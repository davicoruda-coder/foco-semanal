"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Clock,
  CornerDownRight,
  FileText,
  Link2,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SubjectIcon } from "@/components/SubjectIcon";
import { SubjectIconPicker } from "@/components/SubjectIconPicker";
import { newId } from "@/lib/demo-store";
import {
  getPausedDeckNames,
  isDeckPaused,
  setDeckPaused,
  setDecksPaused,
} from "@/lib/revisao/revisao-store";
import { analyzeCycleHealth } from "@/lib/cycle-health";
import {
  DAYS,
  STATUS_LABEL,
  type ProgressTracker,
  type Subject,
  type SubjectRotation,
  type SubjectStatus,
} from "@/lib/types";
import {
  freeRowClass,
  normalizeRotation,
  normalizeStudyDays,
  normalizeExclusiveDays,
  statusClass,
  statusRowClass,
  rotationWithItemNotes,
  rotationWithItemRecursos,
  PROGRESS_UNIT_LABELS,
  normalizeProgress,
  progressPercent,
} from "@/lib/utils";
import { SubjectResources } from "@/components/SubjectResources";
import { CycleArchitectModal } from "@/components/CycleArchitectModal";
import {
  getQueuedAfterSubject,
  readSubjectSuccession,
  removeSubjectFromSuccession,
  setSubjectSuccession,
  SUCCESSION_EVENT,
  SUCCESSION_STORAGE_KEY,
  writeSubjectSuccession,
  type SubjectSuccessionMap,
} from "@/lib/subject-succession";

type MateriasTab = "ativas" | "proximas" | "inativas";

type PendingSuccessionPrompt = {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  sourceId: string;
  successorId: string;
  pauseSource: boolean;
};

type DraftFreq = {
  mode: "all" | "days";
  days: number[];
};

function freqFromSubject(s: Pick<Subject, "study_days">): DraftFreq {
  const days = normalizeStudyDays(s.study_days);
  if (!days) return { mode: "all", days: [] };
  return { mode: "days", days };
}

function studyDaysFromFreq(freq: DraftFreq): number[] | null {
  if (freq.mode === "all") return null;
  return normalizeStudyDays(freq.days);
}

function StudyDaysPicker({
  value,
  onChange,
}: {
  value: DraftFreq;
  onChange: (next: DraftFreq) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="inline-flex items-center gap-0.5 rounded-full border border-[var(--line)] bg-[var(--mist)] p-0.5 shadow-2xs">
        <button
          type="button"
          className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
            value.mode === "all"
              ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
              : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)] hover:bg-[var(--surface)]/40"
          }`}
          onClick={() => onChange({ mode: "all", days: [] })}
        >
          Todos os dias
        </button>
        <button
          type="button"
          className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
            value.mode === "days"
              ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
              : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)] hover:bg-[var(--surface)]/40"
          }`}
          onClick={() =>
            onChange({
              mode: "days",
              days: value.days.length ? value.days : [],
            })
          }
        >
          Dias da semana
        </button>
      </div>
      {value.mode === "days" && (
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map((name, i) => {
            const on = value.days.includes(i);
            return (
              <button
                key={name}
                type="button"
                title={name}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition ring-1 ${
                  on
                    ? "bg-[var(--signal-soft)] text-[var(--signal)] ring-[color-mix(in_srgb,var(--signal)_35%,transparent)]"
                    : "text-[color-mix(in_srgb,var(--ink)_50%,transparent)] ring-[var(--line)] hover:text-[var(--ink)]"
                }`}
                onClick={() => {
                  const days = on
                    ? value.days.filter((d) => d !== i)
                    : [...value.days, i].sort((a, b) => a - b);
                  onChange({ mode: "days", days });
                }}
              >
                {name.slice(0, 3)}
              </button>
            );
          })}
        </div>
      )}
      {value.mode === "days" && value.days.length === 0 && (
        <p className="text-xs text-[var(--warn)]">
          Selecione pelo menos um dia (ou volte para todos os dias).
        </p>
      )}
    </div>
  );
}

function parseMinutes(raw: string, fallback = 25) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, 999);
}

/**
 * Editor de progresso de módulo/curso.
 * Pode ser usado tanto para uma matéria quanto para um item de rodízio.
 */
function ProgressEditor({
  progress,
  onSave,
  compact,
}: {
  progress?: ProgressTracker;
  onSave: (p: ProgressTracker | undefined) => void;
  compact?: boolean;
}) {
  const [customLabel, setCustomLabel] = useState("");

  if (!progress) {
    return (
      <button
        type="button"
        className={`btn text-sm ${compact ? "text-xs py-1" : ""}`}
        onClick={() =>
          onSave({
            unit_label: "Vídeo",
            total: 1,
            current: 0,
            auto_detect: false,
            auto_prefix: "",
          })
        }
      >
        <BarChart3 size={compact ? 13 : 15} strokeWidth={1.75} /> Ativar progresso do módulo
      </button>
    );
  }

  const p = progress;
  const pct = progressPercent(p);
  const isCustomLabel = !PROGRESS_UNIT_LABELS.includes(p.unit_label as typeof PROGRESS_UNIT_LABELS[number]);

  function update(patch: Partial<ProgressTracker>) {
    const next = normalizeProgress({ ...p, ...patch });
    onSave(next);
  }

  return (
    <div className={`w-full rounded-[var(--radius-tag)] border border-[var(--line)] bg-[var(--mist)]/50 p-3 transition-all ${
      compact ? "p-2.5" : ""
    }`}>
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink)] opacity-75">
          <BarChart3 size={13} strokeWidth={2} className="text-[var(--signal)]" />
          <span>Progresso do módulo</span>
        </span>
        <button
          type="button"
          className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] transition hover:bg-[var(--surface)] hover:text-[var(--warn)] shrink-0"
          title="Desativar progresso"
          aria-label="Desativar progresso"
          onClick={() => {
            onSave(undefined);
          }}
        >
          <X size={15} strokeWidth={2} />
        </button>
      </div>

      {/* Tipo de unidade */}
      <div className="mt-2.5 space-y-2">
        <p className="text-[11px] font-medium uppercase tracking-wider opacity-50">Tipo de unidade</p>
        <div className="flex flex-wrap gap-1">
          {PROGRESS_UNIT_LABELS.map((label) => (
            <button
              key={label}
              type="button"
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ring-1 ${
                p.unit_label === label && !isCustomLabel
                  ? "bg-[var(--signal)] text-white ring-[var(--signal)] shadow-sm"
                  : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] ring-[var(--line)] hover:text-[var(--ink)]"
              }`}
              onClick={() => update({ unit_label: label })}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className={`rounded-full px-2.5 py-1 text-xs font-medium transition ring-1 ${
              isCustomLabel
                ? "bg-[var(--signal)] text-white ring-[var(--signal)] shadow-sm"
                : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] ring-[var(--line)] hover:text-[var(--ink)]"
            }`}
            onClick={() => {
              if (!isCustomLabel) update({ unit_label: customLabel || "Item" });
            }}
          >
            Outro
          </button>
        </div>
        {isCustomLabel && (
          <input
            className="input text-sm py-1.5 max-w-[180px]"
            placeholder="Nome da unidade"
            value={p.unit_label}
            onChange={(e) => update({ unit_label: e.target.value || "Item" })}
          />
        )}
      </div>

      {/* Total e Atual */}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-[11px] font-medium uppercase tracking-wider opacity-50">Total</span>
          <input
            className="input w-20 py-1.5 text-center font-mono-num"
            type="number"
            min={1}
            max={99999}
            inputMode="numeric"
            value={p.total}
            onChange={(e) => {
              const v = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(v) && v >= 1) update({ total: Math.min(v, 99999) });
            }}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-medium uppercase tracking-wider opacity-50">Atual</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="btn p-1.5"
              disabled={p.current <= 0}
              onClick={() => update({ current: p.current - 1 })}
              aria-label="Diminuir progresso"
            >
              <Minus size={14} strokeWidth={2} />
            </button>
            <input
              className="input w-20 py-1.5 text-center font-mono-num"
              type="number"
              min={0}
              max={p.total}
              inputMode="numeric"
              value={p.current}
              onChange={(e) => {
                const v = Number.parseInt(e.target.value, 10);
                if (Number.isFinite(v)) update({ current: Math.max(0, Math.min(v, p.total)) });
              }}
            />
            <button
              type="button"
              className="btn p-1.5"
              disabled={p.current >= p.total}
              onClick={() => update({ current: p.current + 1 })}
              aria-label="Aumentar progresso"
            >
              <Plus size={14} strokeWidth={2} />
            </button>
          </div>
        </div>
      </div>

      {/* Barra de progresso */}
      <div className="mt-3">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
            {p.current}/{p.total} {p.unit_label.toLowerCase()}{p.total !== 1 ? "s" : ""}
          </span>
          <span className={`text-xs font-semibold ${
            pct >= 100
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-[var(--signal)]"
          }`}>
            {pct}%
          </span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--ink)_10%,transparent)]">
          <div
            className={`h-full rounded-full transition-all duration-500 ease-out ${
              pct >= 100
                ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                : "bg-gradient-to-r from-[var(--signal)] to-[color-mix(in_srgb,var(--signal)_70%,#6dd5ed)]"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        {pct >= 100 && (
          <p className="mt-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            🎉 Módulo concluído!
          </p>
        )}
      </div>

      {/* Auto-detect toggle */}
      <div className="mt-3 space-y-2">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="accent-[var(--signal)] w-4 h-4"
            checked={p.auto_detect}
            onChange={(e) => update({ auto_detect: e.target.checked })}
          />
          <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_75%,transparent)]">
            Detectar pelas anotações
          </span>
        </label>
        {p.auto_detect && (
          <div className="flex items-center gap-2">
            <span className="text-xs opacity-55">Prefixo:</span>
            <input
              className="input w-24 py-1 text-sm text-center font-mono-num"
              placeholder="ex: v"
              value={p.auto_prefix}
              onChange={(e) => update({ auto_prefix: e.target.value })}
            />
            <span className="text-[11px] opacity-45 leading-snug">
              Ex: “{p.auto_prefix || "v"}15” → {p.unit_label.toLowerCase()} 15
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Rodízio interno: disciplinas que se revezam dentro da matéria.
 * A "da vez" avança quando a matéria é concluída; cada item guarda
 * a própria anotação ("onde parei").
 */
function RotationEditor({
  subject,
  onSave,
}: {
  subject: Subject;
  onSave: (rotation: SubjectRotation | null) => void;
}) {
  const rot = normalizeRotation(subject.rotation);
  const [open, setOpen] = useState(Boolean(rot));
  const [newName, setNewName] = useState("");
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [confirmOff, setConfirmOff] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [isExpanded, setIsExpanded] = useState(() => !rot || rot.items.length === 0);
  const [pendingRemoveItem, setPendingRemoveItem] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const currentItem = rot ? (rot.items[rot.index] ?? rot.items[0]) : null;

  function addItem() {
    const name = newName.trim();
    if (!name) return;
    const base = rot ?? { items: [], index: 0 };
    onSave({
      items: [...base.items, { id: newId("rot"), name, notes: "" }],
      index: base.index,
    });
    setNewName("");
  }

  function removeItem(id: string) {
    if (editingNoteId === id) setEditingNoteId(null);
    if (!rot) return;
    const idx = rot.items.findIndex((it) => it.id === id);
    const items = rot.items.filter((it) => it.id !== id);
    if (items.length === 0) {
      onSave(null);
      return;
    }
    let index = rot.index;
    if (idx >= 0 && idx < rot.index) index -= 1;
    onSave({ items, index: Math.min(Math.max(0, index), items.length - 1) });
  }

  function move(id: string, dir: -1 | 1) {
    if (!rot) return;
    const idx = rot.items.findIndex((it) => it.id === id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= rot.items.length) return;
    const items = [...rot.items];
    [items[idx], items[swap]] = [items[swap], items[idx]];
    // A "da vez" segue o item, não a posição.
    const currentId = rot.items[rot.index]?.id;
    const index = Math.max(
      0,
      items.findIndex((it) => it.id === currentId),
    );
    onSave({ items, index });
  }

  function setCurrent(id: string) {
    if (!rot) return;
    const index = rot.items.findIndex((it) => it.id === id);
    if (index < 0 || index === rot.index) return;
    onSave({ ...rot, index });
  }

  function renameItem(id: string) {
    if (!rot) return;
    const draft = (nameDrafts[id] ?? "").trim();
    setNameDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (!draft) return;
    onSave({
      ...rot,
      items: rot.items.map((it) =>
        it.id === id ? { ...it, name: draft } : it,
      ),
    });
  }

  function saveNote(id: string) {
    if (!rot) return;
    const draftName = (nameDrafts[id] ?? "").trim();
    const updatedRot = {
      ...rot,
      items: rot.items.map((it) => {
        if (it.id !== id) return it;
        return {
          ...it,
          name: draftName || it.name,
          notes: noteDraft.trim(),
        };
      }),
    };
    if (draftName) {
      setNameDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
    onSave(updatedRot);
    setEditingNoteId(null);
  }

  if (!open) {
    return (
      <button
        type="button"
        className="btn text-sm"
        onClick={() => {
          setOpen(true);
          setIsExpanded(true);
        }}
      >
        <Repeat size={15} strokeWidth={1.75} /> Ativar rodízio de disciplinas
      </button>
    );
  }

  return (
    <div className="mt-1 w-full rounded-[var(--radius-tag)] border border-[var(--line)] bg-[var(--mist)]/50 p-3 transition-all">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-left group py-0.5"
          aria-expanded={isExpanded}
          aria-controls={`rotation-content-${subject.id}`}
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink)] opacity-75 group-hover:opacity-100 transition">
            <Repeat size={13} strokeWidth={2} className="text-[var(--signal)]" />
            <span>Rodízio de disciplinas</span>
          </span>

          {rot && rot.items.length > 0 && (
            <span className="rounded-full bg-[color-mix(in_srgb,var(--signal)_15%,transparent)] px-2 py-0.5 text-[11px] font-medium text-[var(--signal)] shrink-0">
              {rot.items.length} {rot.items.length === 1 ? "disciplina" : "disciplinas"}
            </span>
          )}

          {!isExpanded && currentItem && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] truncate max-w-[200px] sm:max-w-xs">
              <span className="size-1.5 rounded-full bg-[var(--signal)] shrink-0" />
              <span className="truncate">
                Da vez: <strong className="font-medium text-[var(--ink)]">{currentItem.name}</strong>
              </span>
            </span>
          )}

          <span className="ml-auto inline-flex items-center gap-1 text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)] group-hover:text-[var(--ink)] transition shrink-0">
            <span className="hidden sm:inline text-[11px]">
              {isExpanded ? "Recolher" : "Expandir"}
            </span>
            {isExpanded ? (
              <ChevronUp size={15} strokeWidth={2} />
            ) : (
              <ChevronDown size={15} strokeWidth={2} />
            )}
          </span>
        </button>

        {confirmOff ? null : (
          <button
            type="button"
            className="rounded-full p-1.5 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] transition hover:bg-[var(--surface)] hover:text-[var(--warn)] shrink-0"
            title="Desativar rodízio"
            aria-label="Desativar rodízio"
            onClick={() => {
              if (rot) setConfirmOff(true);
              else setOpen(false);
            }}
          >
            <X size={15} strokeWidth={2} />
          </button>
        )}
      </div>

      {confirmOff ? (
        <div
          className="mt-2 rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--warn)_35%,var(--line))] bg-[color-mix(in_srgb,var(--warn)_8%,var(--surface))] p-3"
          role="alertdialog"
        >
          <p className="text-sm font-semibold text-[var(--warn)]">
            Desativar rodízio?
          </p>
          <p className="mt-1 text-xs leading-snug text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
            As disciplinas e as anotações de cada uma serão removidas. Não pode
            ser desfeito.
          </p>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="btn"
              onClick={() => setConfirmOff(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn border-[var(--warn)] bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] text-[var(--warn)]"
              onClick={() => {
                setConfirmOff(false);
                setOpen(false);
                onSave(null);
              }}
            >
              Sim, desativar
            </button>
          </div>
        </div>
      ) : null}

      {isExpanded && (
        <div id={`rotation-content-${subject.id}`} className="mt-2.5 pt-2 border-t border-[color-mix(in_srgb,var(--line)_60%,transparent)]">
          <p className="text-xs leading-snug opacity-55">
            A cada conclusão desta matéria, a disciplina “da vez” passa para a
            próxima da lista. Cada uma guarda a própria anotação. Toque na bolinha
            para escolher a da vez.
          </p>

          <ul className="mt-2.5 space-y-1.5">
        {(rot?.items ?? []).map((it, i) => {
          const current = rot != null && i === rot.index;
          return (
            <li
              key={it.id}
              className={`rounded-[var(--radius-tag)] border p-2.5 transition ${
                current
                  ? "border-[color-mix(in_srgb,var(--signal)_45%,var(--line))] bg-[color-mix(in_srgb,var(--signal)_6%,var(--surface))]"
                  : "border-[color-mix(in_srgb,var(--line)_70%,transparent)] bg-[color-mix(in_srgb,var(--surface)_60%,transparent)] hover:border-[var(--line)]"
              }`}
            >
              {/* Linha Principal: Bolinha da vez + Nome da Matéria + Ações de Ordem e Exclusão */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  title={current ? "Da vez (atual)" : "Definir como a da vez"}
                  aria-label={
                    current
                      ? `${it.name} é a da vez`
                      : `Definir ${it.name} como a da vez`
                  }
                  onClick={() => setCurrent(it.id)}
                  className={`grid size-5 shrink-0 place-items-center rounded-full ring-1 transition ${
                    current
                      ? "bg-[var(--signal)] ring-[var(--signal)] shadow-2xs"
                      : "bg-[var(--surface)] ring-[var(--line)] hover:ring-[var(--signal)]"
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      current ? "bg-white" : "bg-transparent"
                    }`}
                  />
                </button>

                <div className="min-w-0 flex-1">
                  <input
                    className="input w-full py-1.5 text-sm font-medium"
                    value={nameDrafts[it.id] ?? it.name}
                    onChange={(e) =>
                      setNameDrafts((prev) => ({
                        ...prev,
                        [it.id]: e.target.value,
                      }))
                    }
                    onBlur={() => renameItem(it.id)}
                  />
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    className="rounded-full p-1 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] transition hover:bg-[var(--surface)] hover:text-[var(--ink)] disabled:opacity-30"
                    title="Subir"
                    aria-label={`Subir ${it.name}`}
                    disabled={i === 0}
                    onClick={() => move(it.id, -1)}
                  >
                    <ChevronUp size={15} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    className="rounded-full p-1 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] transition hover:bg-[var(--surface)] hover:text-[var(--ink)] disabled:opacity-30"
                    title="Descer"
                    aria-label={`Descer ${it.name}`}
                    disabled={rot != null && i === rot.items.length - 1}
                    onClick={() => move(it.id, 1)}
                  >
                    <ChevronDown size={15} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    className="rounded-full p-1 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] transition hover:bg-[var(--surface)] hover:text-[var(--warn)]"
                    title="Remover disciplina"
                    aria-label={`Remover ${it.name}`}
                    onClick={() => setPendingRemoveItem({ id: it.id, name: it.name })}
                  >
                    <Trash2 size={14} strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              {/* Conteúdo Secundário: Anotações, Recursos e Progresso (indentado e alinhado sob o nome) */}
              <div className="pl-7 pt-1.5 space-y-1.5">
                {editingNoteId === it.id ? (
                  <div className="rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--signal)_40%,var(--line))] bg-[var(--surface)] p-2 shadow-sm">
                    <textarea
                      ref={(el) => {
                        if (el) {
                          el.focus();
                          el.selectionStart = el.selectionEnd = el.value.length;
                        }
                      }}
                      className="w-full resize-none bg-transparent text-xs text-[var(--ink)] placeholder:text-[color-mix(in_srgb,var(--ink)_35%,transparent)] outline-none min-h-[48px] leading-relaxed"
                      placeholder="Anotações desta disciplina (ex.: Pg1 - Q4283039)"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                          e.preventDefault();
                          saveNote(it.id);
                        }
                        if (e.key === "Escape") {
                          setEditingNoteId(null);
                        }
                      }}
                    />
                    <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-[var(--line)] pt-1.5">
                      <span className="text-[10px] text-[color-mix(in_srgb,var(--ink)_40%,transparent)]">
                        Ctrl+Enter para salvar
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="btn py-1 px-2 text-xs border-transparent bg-transparent hover:bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_70%,transparent)]"
                          onClick={() => setEditingNoteId(null)}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          className="btn py-1 px-2.5 text-xs bg-[var(--signal)] text-white hover:opacity-90"
                          onClick={() => saveNote(it.id)}
                        >
                          Salvar
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {it.notes.trim() ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(it.id);
                          setNoteDraft(it.notes);
                        }}
                        className="group inline-flex items-center gap-1.5 rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--line)_80%,transparent)] bg-[color-mix(in_srgb,var(--surface)_75%,transparent)] px-2 py-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_80%,transparent)] transition hover:border-[var(--signal)] hover:text-[var(--signal)] hover:bg-[var(--surface)] text-left"
                        title="Clique para editar anotações"
                      >
                        <FileText size={11} strokeWidth={2} className="shrink-0 text-[var(--signal)] opacity-85" />
                        <span className="truncate max-w-[240px] sm:max-w-[340px] text-[11px]">
                          {it.notes}
                        </span>
                        <Pencil size={10} className="shrink-0 opacity-40 transition group-hover:opacity-100" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(it.id);
                          setNoteDraft("");
                        }}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[color-mix(in_srgb,var(--ink)_45%,transparent)] transition hover:bg-[var(--surface)] hover:text-[var(--signal)]"
                        title="Adicionar anotação a esta disciplina"
                      >
                        <FileText size={11} strokeWidth={1.75} />
                        <span>+ anotação</span>
                      </button>
                    )}
                  </div>
                )}
                <div>
                  <SubjectResources
                    compact
                    recursos={it.recursos}
                    onChange={(recursos) => {
                      if (!rot) return;
                      onSave({
                        ...rot,
                        items: rot.items.map((item) =>
                          item.id === it.id ? { ...item, recursos } : item
                        ),
                      });
                    }}
                  />
                </div>
                <div>
                  <ProgressEditor
                    compact
                    progress={it.progress}
                    onSave={(progress) => {
                      if (!rot) return;
                      onSave({
                        ...rot,
                        items: rot.items.map((item) =>
                          item.id === it.id ? { ...item, progress } : item
                        ),
                      });
                    }}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-2.5 flex items-center gap-2">
        <input
          className="input flex-1 py-1.5 text-sm"
          placeholder="Nova disciplina (ex.: RLM)"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addItem();
            }
          }}
        />
        <button
          type="button"
          className="btn whitespace-nowrap text-sm"
          onClick={addItem}
        >
          Adicionar
        </button>
      </div>
        </div>
      )}
      {/* Confirmação de remoção de disciplina do rodízio */}
      <ConfirmDialog
        open={pendingRemoveItem !== null}
        title="Remover disciplina do rodízio"
        message={`Deseja remover "${pendingRemoveItem?.name}" do rodízio? As anotações e progresso desta disciplina serão perdidos.`}
        confirmLabel="Remover"
        cancelLabel="Cancelar"
        confirmVariant="danger"
        onConfirm={() => {
          if (!pendingRemoveItem) return;
          removeItem(pendingRemoveItem.id);
          setPendingRemoveItem(null);
        }}
        onCancel={() => setPendingRemoveItem(null)}
      />
    </div>
  );
}

export default function MateriasPage() {
  const { data, upsertSubject, setSubjectStatus, deleteSubject, setData } = useApp();
  const [name, setName] = useState("");
  const [newMinutes, setNewMinutes] = useState("25");
  const [newIsFree, setNewIsFree] = useState(false);
  const [newWeight, setNewWeight] = useState(1);
  const [newFreq, setNewFreq] = useState<DraftFreq>({ mode: "all", days: [] });
  const [showNewAdvanced, setShowNewAdvanced] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  /** Rascunho local: permite abrir “Dias da semana” antes de marcar algum dia. */
  const [freqDrafts, setFreqDrafts] = useState<Record<string, DraftFreq>>({});
  const [minutesDraft, setMinutesDraft] = useState<Record<string, string>>({});
  const [editingMinutesId, setEditingMinutesId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [pausedDecks, setPausedDecks] = useState<string[]>(() => {
    return typeof window !== "undefined" ? getPausedDeckNames() : [];
  });
  const [architectModalOpen, setArchitectModalOpen] = useState(false);
  const [architectAppliedNotice, setArchitectAppliedNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<MateriasTab>("ativas");
  const [successionMap, setSuccessionMap] = useState<SubjectSuccessionMap>(() =>
    readSubjectSuccession(),
  );
  const [linkDraftSubjectId, setLinkDraftSubjectId] = useState("");
  const [linkDraftTargetId, setLinkDraftTargetId] = useState("");
  const [successionPrompt, setSuccessionPrompt] =
    useState<PendingSuccessionPrompt | null>(null);

  useEffect(() => {
    if (!architectAppliedNotice) return;
    const timer = window.setTimeout(() => setArchitectAppliedNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [architectAppliedNotice]);

  const cycleHealth = useMemo(
    () => analyzeCycleHealth(data.subjects ?? []),
    [data.subjects],
  );

  useEffect(() => {
    const handlePausedChanged = (e: Event) => {
      const custom = e as CustomEvent<{ pausedDecks: string[] }>;
      if (Array.isArray(custom.detail?.pausedDecks)) {
        setPausedDecks(custom.detail.pausedDecks);
      } else {
        setPausedDecks(getPausedDeckNames());
      }
    };
    window.addEventListener("foco-paused-decks-changed", handlePausedChanged);
    return () => {
      window.removeEventListener(
        "foco-paused-decks-changed",
        handlePausedChanged,
      );
    };
  }, []);

  useEffect(() => {
    const syncSuccession = () => setSuccessionMap(readSubjectSuccession());
    const onStorage = (e: StorageEvent) => {
      if (e.key === SUCCESSION_STORAGE_KEY) syncSuccession();
    };
    window.addEventListener(SUCCESSION_EVENT, syncSuccession);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SUCCESSION_EVENT, syncSuccession);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    if (!pendingDelete) return;
    document
      .getElementById(`delete-confirm-${pendingDelete.id}`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [pendingDelete]);

  const subjects = [...data.subjects].sort((a, b) => a.cycle_order - b.cycle_order);
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const activeSubjects = subjects.filter((s) => s.active !== false);
  const inactiveSubjects = subjects.filter((s) => s.active === false);
  const queuedSubjects = [...inactiveSubjects]
    .filter((s) => {
      const targetId = successionMap[s.id];
      return Boolean(targetId && subjectById.has(targetId));
    })
    .sort((a, b) => {
      const targetA = subjectById.get(successionMap[a.id]);
      const targetB = subjectById.get(successionMap[b.id]);
      const orderDiff = (targetA?.cycle_order ?? 9999) - (targetB?.cycle_order ?? 9999);
      if (orderDiff !== 0) return orderDiff;
      return a.cycle_order - b.cycle_order;
    });
  const unlinkedInactiveSubjects = inactiveSubjects.filter(
    (s) => !queuedSubjects.some((q) => q.id === s.id),
  );
  const displayedSubjects =
    activeTab === "ativas"
      ? activeSubjects
      : activeTab === "proximas"
        ? queuedSubjects
        : inactiveSubjects;

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  }

  function expandAll() {
    const all: Record<string, boolean> = { ...expandedIds };
    displayedSubjects.forEach((s) => {
      all[s.id] = true;
    });
    setExpandedIds(all);
  }

  function collapseAll() {
    setExpandedIds({});
  }

  const allExpanded =
    displayedSubjects.length > 0 &&
    displayedSubjects.every((s) => expandedIds[s.id]);

  function move(id: string, dir: -1 | 1) {
    setData((prev) => {
      const list = [...prev.subjects].sort((a, b) => {
        const byOrder = a.cycle_order - b.cycle_order;
        if (byOrder !== 0) return byOrder;
        return a.name.localeCompare(b.name, "pt-BR");
      });
      const activeIndices = list
        .map((s, i) => (s.active !== false ? i : -1))
        .filter((i) => i >= 0);
      const activePos = activeIndices.findIndex((i) => list[i]?.id === id);
      const targetActivePos = activePos + dir;
      if (
        activePos < 0 ||
        targetActivePos < 0 ||
        targetActivePos >= activeIndices.length
      ) {
        return prev;
      }

      const idx = activeIndices[activePos];
      const swap = activeIndices[targetActivePos];
      const reordered = [...list];
      const tmp = reordered[idx];
      reordered[idx] = reordered[swap];
      reordered[swap] = tmp;
      const orderById = new Map(reordered.map((s, i) => [s.id, i]));

      return {
        ...prev,
        subjects: prev.subjects.map((s) => ({
          ...s,
          cycle_order: orderById.get(s.id) ?? s.cycle_order,
        })),
      };
    });
  }

  function updateSuccession(queuedId: string, targetId: string | null) {
    setSuccessionMap(setSubjectSuccession(queuedId, targetId));
  }

  function activateSuccessorInPlace(
    sourceId: string,
    successorId: string,
    pauseSource: boolean,
  ) {
    setData((prev) => {
      const sorted = [...prev.subjects].sort((a, b) => {
        const byOrder = a.cycle_order - b.cycle_order;
        if (byOrder !== 0) return byOrder;
        return a.name.localeCompare(b.name, "pt-BR");
      });
      const source = sorted.find((s) => s.id === sourceId);
      const successor = sorted.find((s) => s.id === successorId);
      if (!source || !successor) return prev;

      const withoutSuccessor = sorted.filter((s) => s.id !== successorId);
      const sourceIdx = withoutSuccessor.findIndex((s) => s.id === sourceId);
      const insertIdx = sourceIdx >= 0 ? sourceIdx : withoutSuccessor.length;

      const updatedSuccessor: Subject = {
        ...successor,
        active: true,
        status: "prox",
        cycle_done: 0,
      };
      const nextList = [
        ...withoutSuccessor.slice(0, insertIdx),
        updatedSuccessor,
        ...withoutSuccessor.slice(insertIdx),
      ].map((s, i) => ({
        ...s,
        active: pauseSource && s.id === sourceId ? false : s.active,
        cycle_order: i,
      }));

      return {
        ...prev,
        subjects: nextList,
      };
    });

    const nextMap = { ...readSubjectSuccession() };
    delete nextMap[successorId];
    if (pauseSource) {
      for (const [qid, tid] of Object.entries(nextMap)) {
        if (tid === sourceId) nextMap[qid] = successorId;
      }
    }
    setSuccessionMap(writeSubjectSuccession(nextMap));
  }

  function openSwapPrompt(source: Subject, successor: Subject, pauseSource: boolean) {
    setSuccessionPrompt({
      title: pauseSource
        ? `Trocar “${source.name}” por “${successor.name}”?`
        : `Ativar “${successor.name}” no ciclo?`,
      message: pauseSource
        ? `“${source.name}” será pausada e “${successor.name}” assumirá a posição dela no ciclo.`
        : `Você pausou “${source.name}”. “${successor.name}” estava programada para entrar depois dela.\n\nDeseja ativar “${successor.name}” agora na posição de “${source.name}”?`,
      confirmLabel: pauseSource ? `Trocar para ${successor.name}` : "Sim, ativar agora",
      cancelLabel: pauseSource ? "Cancelar" : "Manter pausada",
      sourceId: source.id,
      successorId: successor.id,
      pauseSource,
    });
  }

  function handleToggleSubjectActive(s: Subject) {
    const isActive = s.active !== false;
    if (!isActive) {
      updateSuccession(s.id, null);
      upsertSubject({ ...s, active: true });
      return;
    }

    const queued = getQueuedAfterSubject(s.id, subjects, successionMap);
    upsertSubject({ ...s, active: false });
    if (queued.length > 0) {
      openSwapPrompt(s, queued[0], false);
    }
  }

  function handleProgressSave(s: Subject, nextProgress: ProgressTracker | undefined) {
    const wasComplete = s.progress ? progressPercent(s.progress) >= 100 : false;
    const nowComplete = nextProgress ? progressPercent(nextProgress) >= 100 : false;
    upsertSubject({ ...s, progress: nextProgress });

    if (s.active !== false && !wasComplete && nowComplete) {
      const queued = getQueuedAfterSubject(s.id, subjects, successionMap);
      if (queued.length > 0) {
        setSuccessionPrompt({
          title: `“${s.name}” chegou a 100%!`,
          message: `Você concluiu o progresso de “${s.name}”. Deseja pausá-la e ativar “${queued[0].name}” no lugar dela no ciclo?`,
          confirmLabel: `Trocar para ${queued[0].name}`,
          cancelLabel: "Manter como está",
          sourceId: s.id,
          successorId: queued[0].id,
          pauseSource: true,
        });
      }
    }
  }

  function freqForSubject(s: Subject): DraftFreq {
    return freqDrafts[s.id] ?? freqFromSubject(s);
  }

  function updateStudyDays(s: Subject, freq: DraftFreq) {
    setFreqDrafts((prev) => ({ ...prev, [s.id]: freq }));
    // Ainda sem dia marcado: só atualiza a UI; persiste ao escolher o 1º dia
    // ou ao voltar para “Todos os dias”.
    if (freq.mode === "days" && freq.days.length === 0) return;
    upsertSubject({ ...s, study_days: studyDaysFromFreq(freq) });
    if (freq.mode === "all") {
      setFreqDrafts((prev) => {
        const next = { ...prev };
        delete next[s.id];
        return next;
      });
    }
  }

  return (
    <div className="mx-auto max-w-3xl pb-16">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-[var(--ink)]">
            Matérias
          </h1>
          <p className="text-xs text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
            {activeSubjects.length} {activeSubjects.length === 1 ? "ativa no ciclo" : "ativas no ciclo"}
            {inactiveSubjects.length > 0 && ` · ${inactiveSubjects.length} ${inactiveSubjects.length === 1 ? "inativa" : "inativas"}`}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setArchitectModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--signal)_35%,var(--line))] bg-[color-mix(in_srgb,var(--signal)_8%,var(--surface))] px-3 py-1.5 text-xs font-semibold text-[var(--signal)] transition hover:bg-[color-mix(in_srgb,var(--signal)_15%,var(--surface))] shadow-2xs cursor-pointer"
            title="Calibrar pesos e tempos com IA e evidências científicas"
          >
            <Sparkles size={14} strokeWidth={2.3} />
            <span>Arquiteto de Ciclo</span>
          </button>
          {displayedSubjects.length > 0 && (
            <button
              type="button"
              onClick={allExpanded ? collapseAll : expandAll}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_75%,transparent)] transition hover:border-[color-mix(in_srgb,var(--signal)_40%,var(--line))] hover:text-[var(--ink)] cursor-pointer"
            >
              <ChevronsUpDown size={14} strokeWidth={2} className="text-[var(--signal)]" />
              <span>{allExpanded ? "Recolher todas" : "Expandir todas"}</span>
            </button>
          )}
        </div>
      </div>

      {architectAppliedNotice && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 flex items-start gap-3 rounded-[var(--radius)] border border-emerald-500/35 bg-emerald-500/12 px-4 py-3 text-emerald-950 dark:text-emerald-100 shadow-2xs"
        >
          <CheckCircle2 size={18} strokeWidth={2.2} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold leading-snug">
              Ciclo aplicado e salvo com sucesso!
            </p>
            <p className="text-xs opacity-80 mt-0.5">
              {architectAppliedNotice}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setArchitectAppliedNotice(null)}
            aria-label="Fechar aviso"
            className="rounded-lg p-1 opacity-70 hover:opacity-100 hover:bg-emerald-500/15 transition cursor-pointer shrink-0"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Formulário de Adição */}
      <form
        className="surface mt-6 flex flex-col gap-3 p-4 transition-all"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          if (newFreq.mode === "days" && newFreq.days.length === 0) return;
          upsertSubject({
            name: name.trim(),
            status: "prox",
            active: true,
            study_days: studyDaysFromFreq(newFreq),
            study_minutes: parseMinutes(newMinutes, 25),
            is_free: newIsFree,
            weight: newWeight,
          });
          setName("");
          setNewMinutes("25");
          setNewIsFree(false);
          setNewWeight(1);
          setNewFreq({ mode: "all", days: [] });
          setShowNewAdvanced(false);
        }}
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <input
            className="input flex-1"
            placeholder="Nova matéria ou frente de estudo..."
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {!newIsFree && (
            <label className="flex shrink-0 items-center gap-1.5 text-sm">
              <input
                className="input w-20 py-2 text-center font-mono-num"
                type="number"
                min={1}
                max={999}
                inputMode="numeric"
                value={newMinutes}
                onChange={(e) => setNewMinutes(e.target.value)}
                onBlur={() =>
                  setNewMinutes(String(parseMinutes(newMinutes, 25)))
                }
              />
              <span className="text-xs opacity-60">min</span>
            </label>
          )}
          <button type="submit" className="btn btn-primary whitespace-nowrap">
            <Plus size={16} strokeWidth={2.5} /> Adicionar
          </button>
        </div>

        {/* Linha de controles rápidos / toggle de opções avançadas */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 rounded-full border border-[var(--line)] bg-[var(--mist)] p-0.5 shadow-2xs">
              <button
                type="button"
                className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                  !newIsFree
                    ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
                    : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)] hover:bg-[var(--surface)]/40"
                }`}
                onClick={() => setNewIsFree(false)}
              >
                Com tempo
              </button>
              <button
                type="button"
                className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                  newIsFree
                    ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
                    : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)] hover:bg-[var(--surface)]/40"
                }`}
                onClick={() => setNewIsFree(true)}
              >
                Livre
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowNewAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_60%,transparent)] transition hover:bg-[var(--mist)] hover:text-[var(--ink)]"
            >
              <SlidersHorizontal size={12} strokeWidth={2} />
              <span>{showNewAdvanced ? "Ocultar opções" : "Mais opções (peso, dias)"}</span>
              <ChevronDown
                size={13}
                className={`transition-transform duration-200 ${showNewAdvanced ? "rotate-180" : ""}`}
              />
            </button>
          </div>
        </div>

        {/* Opções avançadas no cadastro */}
        {showNewAdvanced && (
          <div className="mt-2 space-y-3 rounded-[var(--radius-tag)] border border-[var(--line)] bg-[color-mix(in_srgb,var(--mist)_40%,var(--surface))] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
                Peso no ciclo:
              </span>
              <div className="inline-flex items-center gap-0.5 rounded-full border border-[var(--line)] bg-[var(--mist)] p-0.5 shadow-2xs">
                {[1, 2, 3, 4].map((w) => (
                  <button
                    key={w}
                    type="button"
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition ${
                      newWeight === w
                        ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
                        : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)] hover:bg-[var(--surface)]/40"
                    }`}
                    onClick={() => setNewWeight(w)}
                  >
                    {w}x
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
                Frequência de estudo:
              </p>
              <StudyDaysPicker value={newFreq} onChange={setNewFreq} />
            </div>
          </div>
        )}
      </form>

      {/* Abas de organização do ciclo */}
      <div
        role="tablist"
        aria-label="Filtrar matérias por estado"
        className="mt-6 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--mist)] p-1 shadow-2xs">
          {(
            [
              { id: "ativas", label: "Ativas", count: activeSubjects.length },
              { id: "proximas", label: "Próximas", count: queuedSubjects.length },
              { id: "inativas", label: "Inativas", count: inactiveSubjects.length },
            ] as const
          ).map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  selected
                    ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-black/[0.05] dark:ring-white/[0.08]"
                    : "text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono-num font-bold ${
                    selected
                      ? "bg-[var(--signal-soft)] text-[var(--signal)]"
                      : "bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] text-[color-mix(in_srgb,var(--ink)_65%,transparent)]"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {activeTab === "ativas" && queuedSubjects.length > 0 && (
          <button
            type="button"
            onClick={() => setActiveTab("proximas")}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--signal)] hover:underline cursor-pointer"
          >
            <Link2 size={13} />
            <span>
              {queuedSubjects.length}{" "}
              {queuedSubjects.length === 1
                ? "matéria programada na fila"
                : "matérias programadas na fila"}
            </span>
          </button>
        )}
      </div>

      {/* Vinculador rápido dentro da aba Próximas */}
      {activeTab === "proximas" &&
        unlinkedInactiveSubjects.length > 0 &&
        activeSubjects.length > 0 && (
          <div className="surface mt-3 flex flex-wrap items-center gap-2 p-3 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
              <Link2 size={14} className="text-[var(--signal)]" />
              <span>Programar entrada:</span>
            </span>
            <select
              aria-label="Selecionar matéria inativa"
              value={linkDraftSubjectId}
              onChange={(e) => setLinkDraftSubjectId(e.target.value)}
              className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] focus:border-[var(--signal)] focus:outline-none"
            >
              <option value="">Escolha a matéria pausada...</option>
              {unlinkedInactiveSubjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))}
            </select>
            <span className="text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
              entra após
            </span>
            <select
              aria-label="Selecionar matéria ativa anterior"
              value={linkDraftTargetId}
              onChange={(e) => setLinkDraftTargetId(e.target.value)}
              className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] focus:border-[var(--signal)] focus:outline-none"
            >
              <option value="">Escolha a matéria ativa...</option>
              {activeSubjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!linkDraftSubjectId || !linkDraftTargetId}
              onClick={() => {
                if (!linkDraftSubjectId || !linkDraftTargetId) return;
                updateSuccession(linkDraftSubjectId, linkDraftTargetId);
                setLinkDraftSubjectId("");
                setLinkDraftTargetId("");
              }}
              className="btn btn-primary btn-sm ml-auto cursor-pointer disabled:opacity-45"
            >
              Vincular
            </button>
          </div>
        )}

      {/* Empty states por aba */}
      {displayedSubjects.length === 0 && (
        <div className="surface mt-4 p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-[var(--ink)]">
            {activeTab === "ativas"
              ? "Nenhuma matéria ativa no ciclo"
              : activeTab === "proximas"
                ? "Nenhuma matéria na fila de sucessão ainda"
                : "Nenhuma matéria inativa"}
          </p>
          <p className="text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] max-w-md mx-auto leading-relaxed">
            {activeTab === "ativas"
              ? "Ative uma matéria pausada ou cadastre uma nova acima para rodar o ciclo no Hoje."
              : activeTab === "proximas"
                ? "Pause uma matéria que deseja deixar na reserva (ou vá em Inativas) e defina após qual matéria ativa ela deve entrar — por exemplo: depois de “Comunicação e Emocional” entrar “Ethical Hacking”."
                : "Quando você pausar uma matéria em Configurações, ela aparece aqui separada das matérias ativas."}
          </p>
        </div>
      )}

      {/* Lista de Matérias com Accordion */}
      <ul className="mt-4 space-y-3">
        {displayedSubjects.map((s, idx) => {
          const freq = freqForSubject(s);
          const free = Boolean(s.is_free);
          const isActive = s.active !== false;
          const isExpanded = Boolean(expandedIds[s.id]);
          const rot = normalizeRotation(s.rotation);
          const currentRotItem = rot ? rot.items[rot.index] ?? rot.items[0] : null;
          const customStudyDays = normalizeStudyDays(s.study_days);
          const hasRotItems = Boolean(
            rot && Array.isArray(rot.items) && rot.items.length > 0,
          );
          const isFcPaused =
            isDeckPaused(s.name, pausedDecks) ||
            Boolean(
              hasRotItems &&
                rot?.items.some((it) => it.name && isDeckPaused(it.name, pausedDecks)),
            );
          const queuedAfterThis = isActive
            ? getQueuedAfterSubject(s.id, subjects, successionMap)
            : [];
          const targetId = !isActive ? successionMap[s.id] ?? "" : "";
          const targetSubject = targetId ? subjectById.get(targetId) ?? null : null;

          return (
            <li
              key={s.id}
              className={`surface overflow-hidden rounded-[var(--radius)] transition-all ${
                !isActive
                  ? "border-[color-mix(in_srgb,var(--line)_80%,transparent)] bg-[color-mix(in_srgb,var(--mist)_45%,var(--surface))] opacity-85 hover:opacity-100 shadow-none"
                  : free
                  ? freeRowClass()
                  : statusRowClass(s.status)
              }`}
            >
              {/* CABEÇALHO DO CARD (Sempre visível / Compacto) */}
              <div className="flex flex-col gap-2 p-3 sm:p-3.5">
                <div className="flex items-center justify-between gap-2.5">
                  {/* Lado Esquerdo: Posição, Ícone, Nome */}
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {activeTab === "ativas" && (
                      <div className="flex flex-col items-center -my-1 shrink-0 text-[color-mix(in_srgb,var(--ink)_40%,transparent)]">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            move(s.id, -1);
                          }}
                          disabled={idx === 0}
                          aria-label={`Subir ${s.name}`}
                          title="Subir na ordem base do ciclo"
                          className="rounded p-0.5 hover:bg-[var(--mist)] hover:text-[var(--ink)] disabled:opacity-20 transition"
                        >
                          <ChevronUp size={13} strokeWidth={2.5} />
                        </button>
                        <span
                          className="text-[10px] font-mono-num font-semibold leading-none opacity-50 cursor-help"
                          title="Ordem base do ciclo: define a preferência de partida e desempate no rodízio"
                        >
                          {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            move(s.id, 1);
                          }}
                          disabled={idx === displayedSubjects.length - 1}
                          aria-label={`Descer ${s.name}`}
                          title="Descer na ordem base do ciclo"
                          className="rounded p-0.5 hover:bg-[var(--mist)] hover:text-[var(--ink)] disabled:opacity-20 transition"
                        >
                          <ChevronDown size={13} strokeWidth={2.5} />
                        </button>
                      </div>
                    )}

                    {/* Ícone da Matéria */}
                    <div className={`shrink-0 ${!isActive ? "opacity-75 grayscale-[25%]" : ""}`}>
                      <SubjectIcon name={s.name || "?"} icon={s.icon} size={30} />
                    </div>

                    {/* Nome da Matéria */}
                    <div className="min-w-0 flex-1">
                      <input
                        className={`input w-full font-semibold text-sm sm:text-base py-1 px-2.5 bg-transparent border-transparent hover:border-[var(--line)] focus:bg-[var(--surface)] focus:border-[var(--signal)] rounded-lg transition ${
                          !isActive ? "text-[color-mix(in_srgb,var(--ink)_70%,transparent)]" : ""
                        }`}
                        value={s.name}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => upsertSubject({ ...s, name: e.target.value })}
                        placeholder="Nome da matéria"
                      />
                    </div>
                  </div>

                  {/* Lado Direito: Status & Botão de Expandir Configurações */}
                  <div className="flex shrink-0 items-center gap-2">
                    {/* Status Badge */}
                    {!isActive ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--ink)_18%,transparent)] bg-[color-mix(in_srgb,var(--ink)_5%,transparent)] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_65%,transparent)] dark:text-[color-mix(in_srgb,var(--ink-dark)_70%,transparent)]">
                        <Pause size={10} strokeWidth={2.6} className="opacity-70" /> Pausada
                      </span>
                    ) : free ? (
                      <span className="rounded-full bg-[var(--signal-soft)] border border-[color-mix(in_srgb,var(--signal)_30%,transparent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--signal)]">
                        Livre
                      </span>
                    ) : (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${statusClass(
                          s.status
                        )}`}
                      >
                        {STATUS_LABEL[s.status]}
                      </span>
                    )}

                    {/* Botão com seta para expandir/recolher configurações */}
                    <button
                      type="button"
                      onClick={() => toggleExpanded(s.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                        isExpanded
                          ? "border-[var(--signal)] bg-[var(--signal-soft)] text-[var(--signal)]"
                          : "border-[var(--line)] bg-[var(--surface)] text-[color-mix(in_srgb,var(--ink)_75%,transparent)] hover:border-[color-mix(in_srgb,var(--signal)_40%,var(--line))] hover:text-[var(--ink)]"
                      }`}
                      aria-expanded={isExpanded}
                      title={isExpanded ? "Ocultar configurações" : "Abrir configurações"}
                    >
                      <span className="hidden sm:inline">
                        {isExpanded ? "Ocultar" : "Configurações"}
                      </span>
                      <ChevronDown
                        size={15}
                        strokeWidth={2.2}
                        className={`transition-transform duration-200 ${
                          isExpanded ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Resumo de Badges / Metadados no Card Fechado */}
                <div
                  className="flex flex-wrap items-center gap-1.5 pl-8 sm:pl-9 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] cursor-pointer"
                  onClick={() => toggleExpanded(s.id)}
                >
                  {!free && (
                    editingMinutesId === s.id ? (
                      <div
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--surface)] border border-[var(--signal)] px-1.5 py-0.5 shadow-xs"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Clock size={11} className="text-[var(--signal)] shrink-0" />
                        <input
                          type="number"
                          min={1}
                          max={999}
                          autoFocus
                          className="w-12 bg-transparent text-center font-mono-num font-semibold text-xs text-[var(--ink)] focus:outline-none"
                          value={minutesDraft[s.id] ?? String(s.study_minutes ?? 25)}
                          onChange={(e) =>
                            setMinutesDraft((prev) => ({
                              ...prev,
                              [s.id]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === "Escape") {
                              e.currentTarget.blur();
                            }
                          }}
                          onBlur={() => {
                            const next = parseMinutes(
                              minutesDraft[s.id] ?? String(s.study_minutes ?? 25),
                              s.study_minutes ?? 25,
                            );
                            setMinutesDraft((prev) => {
                              const copy = { ...prev };
                              delete copy[s.id];
                              return copy;
                            });
                            setEditingMinutesId(null);
                            if (next !== (s.study_minutes ?? 25)) {
                              upsertSubject({ ...s, study_minutes: next });
                            }
                          }}
                        />
                        <span className="text-[10px] opacity-70 pr-0.5">min</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingMinutesId(s.id);
                          setMinutesDraft((prev) => ({
                            ...prev,
                            [s.id]: String(s.study_minutes ?? 25),
                          }));
                        }}
                        className="group inline-flex items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--ink)_5%,transparent)] hover:bg-[var(--signal-soft)] hover:text-[var(--signal)] border border-transparent hover:border-[var(--signal)]/30 px-2 py-0.5 font-medium transition cursor-pointer"
                        title="Clique para alterar o tempo desta matéria"
                        aria-label="Alterar tempo de estudo da matéria"
                      >
                        <Clock size={11} className="opacity-60 group-hover:text-[var(--signal)]" />
                        <span>{s.study_minutes ?? 25} min</span>
                        <Pencil size={9} className="opacity-0 group-hover:opacity-75 transition-opacity -ml-0.5 text-[var(--signal)]" />
                      </button>
                    )
                  )}

                  {(s.weight ?? 1) > 1 && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--signal)_12%,transparent)] px-2 py-0.5 font-medium text-[var(--signal)]">
                      <span>{s.weight}x por ciclo</span>
                    </span>
                  )}

                  {customStudyDays && customStudyDays.length > 0 && (
                    <span className="rounded-md bg-[color-mix(in_srgb,var(--ink)_5%,transparent)] px-2 py-0.5 font-medium">
                      {customStudyDays.map((d) => DAYS[d]?.slice(0, 3)).join(", ")}
                    </span>
                  )}

                  {rot && rot.items.length > 0 && currentRotItem && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--signal-soft)] px-2 py-0.5 font-medium text-[var(--signal)]">
                      <Repeat size={11} strokeWidth={2} />
                      <span className="truncate max-w-[140px]">
                        {currentRotItem.name}
                      </span>
                    </span>
                  )}

                  {s.progress && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-600 dark:text-emerald-400">
                      <BarChart3 size={11} />
                      <span>{progressPercent(s.progress)}%</span>
                    </span>
                  )}

                  {/* Snippet da anotação (se houver e não for rodízio) */}
                  {!rot && s.notes && s.notes.trim() && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--ink)_4%,transparent)] px-2 py-0.5 text-[11px] text-[color-mix(in_srgb,var(--ink)_70%,transparent)] max-w-full">
                      <FileText size={11} className="opacity-50 shrink-0" />
                      <span className="truncate max-w-[220px] sm:max-w-[340px]">
                        {s.notes.trim()}
                      </span>
                    </span>
                  )}
                </div>

                {/* Correlação inline de sucessão */}
                {isActive && queuedAfterThis.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)]/50 pt-2 pl-8 sm:pl-9 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <CornerDownRight size={13} className="text-[var(--signal)] shrink-0" />
                      <span className="text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                        Depois entra:
                      </span>
                      <span className="font-semibold text-[var(--ink)] truncate">
                        {queuedAfterThis.map((q) => q.name).join(" → ")}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openSwapPrompt(s, queuedAfterThis[0], true);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--signal-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--signal)] hover:opacity-90 transition cursor-pointer shrink-0"
                    >
                      <ArrowRight size={11} />
                      <span>Trocar agora</span>
                    </button>
                  </div>
                )}

                {!isActive && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)]/50 pt-2 text-xs"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1 text-[color-mix(in_srgb,var(--ink)_65%,transparent)] font-medium">
                        <Link2 size={12} className="text-[var(--signal)] shrink-0" />
                        <span>Entrar após:</span>
                      </span>
                      <select
                        aria-label={`Entrar após qual matéria para ${s.name}`}
                        value={targetId}
                        onChange={(e) =>
                          updateSuccession(s.id, e.target.value || null)
                        }
                        className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-xs font-medium text-[var(--ink)] focus:border-[var(--signal)] focus:outline-none max-w-[220px]"
                      >
                        <option value="">Sem vínculo (apenas pausada)</option>
                        {activeSubjects.map((act) => (
                          <option key={act.id} value={act.id}>
                            {act.name}
                          </option>
                        ))}
                        {targetSubject && targetSubject.active === false && (
                          <option value={targetSubject.id}>
                            {targetSubject.name} (pausada)
                          </option>
                        )}
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {targetSubject && targetSubject.active !== false ? (
                        <button
                          type="button"
                          onClick={() => openSwapPrompt(targetSubject, s, true)}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--signal-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--signal)] hover:opacity-90 transition cursor-pointer"
                        >
                          <ArrowRight size={11} />
                          <span>Assumir vaga</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleToggleSubjectActive(s)}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--signal-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--signal)] hover:opacity-90 transition cursor-pointer"
                        >
                          <Play size={10} fill="currentColor" />
                          <span>Ativar agora</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* CORPO EXPANDIDO (Configurações detalhadas da matéria) */}
              {isExpanded && (
                <div className="border-t border-[var(--line)] bg-[color-mix(in_srgb,var(--mist)_20%,var(--surface))] p-3.5 sm:p-4 space-y-3.5 transition-all animate-in fade-in duration-150">
                  {/* PAINEL 1: PARÂMETROS DO CICLO & TEMPORIZADOR */}
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5 sm:p-4 space-y-3.5 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-[var(--line)]/50">
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--ink)] flex items-center gap-1.5">
                        <Clock size={13} className="text-[var(--signal)]" />
                        <span>Parâmetros do Ciclo</span>
                      </span>

                      <div className="flex flex-wrap items-center gap-3">
                        {/* Modo do Temporizador */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-medium text-[color-mix(in_srgb,var(--ink)_50%,transparent)] uppercase">
                            Modo:
                          </span>
                          <div className="inline-flex items-center gap-0.5 rounded-full border border-[var(--line)] bg-[var(--mist)] p-0.5 shadow-2xs">
                            <button
                              type="button"
                              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition cursor-pointer ${
                                !free
                                  ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
                                  : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
                              }`}
                              onClick={() => {
                                if (!free) return;
                                upsertSubject({ ...s, is_free: false });
                              }}
                            >
                              Com tempo
                            </button>
                            <button
                              type="button"
                              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition cursor-pointer ${
                                free
                                  ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
                                  : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
                              }`}
                              onClick={() => {
                                if (free) return;
                                upsertSubject({ ...s, is_free: true });
                              }}
                            >
                              Livre
                            </button>
                          </div>
                        </div>

                        {/* Status Imediato no Ciclo */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-medium text-[color-mix(in_srgb,var(--ink)_50%,transparent)] uppercase">
                            Ciclo:
                          </span>
                          <div className="inline-flex items-center gap-0.5 rounded-full border border-[var(--line)] bg-[var(--mist)] p-0.5">
                            {(["ok", "prox"] as SubjectStatus[]).map((st) => {
                              const active = s.status === st;
                              return (
                                <button
                                  key={st}
                                  type="button"
                                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition cursor-pointer ${
                                    active
                                      ? statusClass(st)
                                      : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
                                  }`}
                                  onClick={() => setSubjectStatus(s.id, st)}
                                >
                                  {STATUS_LABEL[st]}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Duração do Bloco (se não for livre) */}
                    {!free && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--ink)]">
                            Duração do bloco
                          </span>
                          <span className="text-[11px] text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
                            Tempo do timer para cada passagem
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          {/* Stepper com input */}
                          <div className="flex items-center rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0.5 shadow-2xs">
                            <button
                              type="button"
                              onClick={() => {
                                const cur = s.study_minutes ?? 25;
                                const next = Math.max(1, cur - 5);
                                setMinutesDraft((prev) => {
                                  const copy = { ...prev };
                                  delete copy[s.id];
                                  return copy;
                                });
                                upsertSubject({ ...s, study_minutes: next });
                              }}
                              className="size-7 flex items-center justify-center rounded-md hover:bg-[var(--mist)] text-[var(--ink)] active:scale-95 transition cursor-pointer text-sm font-bold"
                              title="Diminuir 5 minutos"
                            >
                              -
                            </button>
                            <div className="flex items-center px-1">
                              <input
                                className="w-12 bg-transparent py-0.5 text-center font-mono-num font-semibold text-xs sm:text-sm text-[var(--ink)] focus:outline-none"
                                type="number"
                                min={1}
                                max={999}
                                inputMode="numeric"
                                value={minutesDraft[s.id] ?? String(s.study_minutes ?? 25)}
                                onChange={(e) =>
                                  setMinutesDraft((prev) => ({
                                    ...prev,
                                    [s.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") e.currentTarget.blur();
                                }}
                                onBlur={() => {
                                  const next = parseMinutes(
                                    minutesDraft[s.id] ?? String(s.study_minutes ?? 25),
                                    s.study_minutes ?? 25,
                                  );
                                  setMinutesDraft((prev) => {
                                    const copy = { ...prev };
                                    delete copy[s.id];
                                    return copy;
                                  });
                                  if (next !== (s.study_minutes ?? 25)) {
                                    upsertSubject({ ...s, study_minutes: next });
                                  }
                                }}
                              />
                              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_60%,transparent)] pr-1">
                                min
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const cur = s.study_minutes ?? 25;
                                const next = Math.min(999, cur + 5);
                                setMinutesDraft((prev) => {
                                  const copy = { ...prev };
                                  delete copy[s.id];
                                  return copy;
                                });
                                upsertSubject({ ...s, study_minutes: next });
                              }}
                              className="size-7 flex items-center justify-center rounded-md hover:bg-[var(--mist)] text-[var(--ink)] active:scale-95 transition cursor-pointer text-sm font-bold"
                              title="Aumentar 5 minutos"
                            >
                              +
                            </button>
                          </div>

                          {/* Pílulas de atalho rápido */}
                          <div className="flex flex-wrap items-center gap-1">
                            {[15, 20, 25, 30, 40, 50, 60].map((mins) => {
                              const isCurrent = (s.study_minutes ?? 25) === mins;
                              return (
                                <button
                                  key={mins}
                                  type="button"
                                  onClick={() => {
                                    if (isCurrent) return;
                                    setMinutesDraft((prev) => {
                                      const copy = { ...prev };
                                      delete copy[s.id];
                                      return copy;
                                    });
                                    upsertSubject({ ...s, study_minutes: mins });
                                  }}
                                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition cursor-pointer ${
                                    isCurrent
                                      ? "bg-[var(--signal)] text-white shadow-2xs font-semibold"
                                      : "bg-[var(--surface)] border border-[var(--line)] text-[color-mix(in_srgb,var(--ink)_70%,transparent)] hover:border-[var(--signal)] hover:text-[var(--ink)] hover:bg-[var(--mist)]"
                                  }`}
                                >
                                  {mins}m
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Grid em 2 Colunas: Peso no Ciclo + Frequência */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                      {/* Peso no Ciclo */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--ink)]">
                            Peso no ciclo
                          </span>
                          <span className="text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                            {(s.weight ?? 1) > 1
                              ? `${s.weight}x por ciclo (intercalado)`
                              : "1x por ciclo (padrão)"}
                          </span>
                        </div>
                        <div className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] p-0.5 shadow-2xs">
                          {[1, 2, 3, 4].map((w) => {
                            const active = (s.weight ?? 1) === w;
                            return (
                              <button
                                key={w}
                                type="button"
                                className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                                  active
                                    ? "bg-[var(--signal)] text-white shadow-xs font-semibold"
                                    : "text-[color-mix(in_srgb,var(--ink)_55%,transparent)] hover:text-[var(--ink)]"
                                }`}
                                onClick={() => {
                                  if (active) return;
                                  upsertSubject({ ...s, weight: w });
                                }}
                              >
                                {w === 1 ? "1x (Normal)" : `${w}x`}
                              </button>
                            );
                          })}
                        </div>

                        {/* Alerta de saúde do ciclo se houver desbalanceamento */}
                        {!cycleHealth.isHealthy &&
                          cycleHealth.dominantSubject?.id === s.id && (
                            <div className="mt-2 rounded-lg border border-amber-500/25 bg-amber-500/8 p-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                              <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                                <AlertTriangle size={13} className="shrink-0" />
                                <span>{cycleHealth.title}</span>
                              </div>
                              <p className="leading-relaxed opacity-90">{cycleHealth.message}</p>
                              <p className="text-[11px] leading-relaxed opacity-75">💡 {cycleHealth.recommendation}</p>
                            </div>
                          )}
                      </div>

                      {/* Frequência */}
                      <div className="space-y-1.5">
                        <span className="text-xs font-semibold text-[var(--ink)]">
                          Frequência semanal
                        </span>
                        <StudyDaysPicker
                          value={freq}
                          onChange={(next) => updateStudyDays(s, next)}
                        />
                      </div>
                    </div>
                  </div>

                  {/* PAINEL 2: CONTEÚDO, ANOTAÇÕES & ACOMPANHAMENTO */}
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5 sm:p-4 space-y-3 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--ink)] flex items-center gap-1.5">
                        <FileText size={13} className="text-[var(--signal)]" />
                        <span>Anotações & Recursos</span>
                      </span>
                      <span className="text-[11px] text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
                        Onde parou e materiais da matéria
                      </span>
                    </div>

                    {!rot && (
                      <div className="space-y-2.5">
                        <textarea
                          className="input w-full min-h-20 text-xs sm:text-sm font-normal p-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] focus:border-[var(--signal)] focus:ring-1 focus:ring-[var(--signal)] transition leading-relaxed"
                          placeholder="Onde parou na matéria (ex: Aula 03, página 45, módulo X, resumo ou links)..."
                          value={s.notes}
                          onChange={(e) =>
                            upsertSubject({ ...s, notes: e.target.value })
                          }
                        />
                        <SubjectResources
                          recursos={s.recursos}
                          onChange={(recursos) => upsertSubject({ ...s, recursos })}
                        />
                      </div>
                    )}

                    {/* Ferramentas opcionais de avanço: Progresso e Rodízio */}
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <ProgressEditor
                        progress={s.progress}
                        onSave={(progress) => handleProgressSave(s, progress)}
                      />
                      {!free && (
                        <RotationEditor
                          subject={s}
                          onSave={(rotation) => upsertSubject({ ...s, rotation })}
                        />
                      )}
                    </div>
                  </div>

                  {/* PAINEL 3: GERENCIAMENTO & RODAPÉ */}
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5 sm:p-4 space-y-3 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      {/* Ícone */}
                      <div className="flex items-center gap-2">
                        <SubjectIconPicker
                          name={s.name}
                          value={s.icon}
                          onChange={(icon) => upsertSubject({ ...s, icon })}
                        />
                      </div>

                      {/* Diálogo de confirmação de exclusão */}
                      {pendingDelete?.id === s.id ? (
                        <div
                          id={`delete-confirm-${s.id}`}
                          className="rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--warn)_40%,var(--line))] bg-[color-mix(in_srgb,var(--warn)_10%,var(--surface))] p-3 w-full"
                          role="alertdialog"
                          aria-labelledby={`delete-title-${s.id}`}
                        >
                          <p
                            id={`delete-title-${s.id}`}
                            className="text-sm font-semibold text-[var(--warn)]"
                          >
                            Excluir “{s.name}”?
                          </p>
                          <p className="mt-1 text-xs leading-snug text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                            Essa ação não pode ser desfeita. O histórico e as configurações desta matéria serão excluídos.
                          </p>
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              className="btn"
                              onClick={() => setPendingDelete(null)}
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              className="btn ml-auto border-[var(--warn)] bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] text-[var(--warn)]"
                              onClick={() => {
                                deleteSubject(s.id);
                                setSuccessionMap(removeSubjectFromSuccession(s.id));
                                setFreqDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[s.id];
                                  return next;
                                });
                                setPendingDelete(null);
                              }}
                            >
                              <Trash2 size={16} strokeWidth={1.75} /> Sim, excluir
                            </button>
                          </div>
                        </div>
                      ) : (
                        /* Ações: Pausar e Excluir */
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            className={`btn inline-flex items-center gap-1.5 text-xs transition cursor-pointer ${
                              isActive
                                ? "text-[color-mix(in_srgb,var(--ink)_75%,transparent)] hover:text-[var(--ink)]"
                                : "btn-primary shadow-xs"
                            }`}
                            onClick={() => handleToggleSubjectActive(s)}
                            title={
                              isActive
                                ? "Pausar matéria (não aparecerá no ciclo até ser reativada)"
                                : "Reativar matéria no ciclo"
                            }
                          >
                            {isActive ? (
                              <>
                                <Pause size={13} strokeWidth={2} /> Pausar matéria
                              </>
                            ) : (
                              <>
                                <Play size={13} strokeWidth={2.5} fill="currentColor" /> Ativar matéria
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            className={`btn inline-flex items-center gap-1.5 text-xs transition cursor-pointer ${
                              isFcPaused
                                ? "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300 dark:border-slate-600/50 hover:bg-slate-500/20"
                                : "text-[color-mix(in_srgb,var(--ink)_75%,transparent)] hover:text-[var(--ink)]"
                            }`}
                            onClick={() => {
                              const next = !isFcPaused;
                              const names = [s.name];
                              if (hasRotItems && rot?.items) {
                                rot.items.forEach((it) => {
                                  if (it.name) names.push(it.name);
                                });
                              }
                              void setDecksPaused(names, next);
                            }}
                            title={
                              isFcPaused
                                ? "Flashcards desta matéria estão pausados (não aparecem no Fixar diário). Clique para retomar."
                                : "Pausar revisões de flashcards desta matéria (não aparecerão no Fixar diário até retomar)"
                            }
                          >
                            {isFcPaused ? (
                              <>
                                <Pause size={13} strokeWidth={2.5} className="text-slate-500 dark:text-slate-400" />
                                <span>Flashcards pausados</span>
                              </>
                            ) : (
                              <>
                                <Sparkles size={13} strokeWidth={2} className="text-[var(--signal)]" />
                                <span>Pausar flashcards</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            className="btn ml-auto text-[var(--warn)] hover:bg-[var(--warn-soft)] text-xs inline-flex items-center gap-1 cursor-pointer"
                            onClick={() =>
                              setPendingDelete({ id: s.id, name: s.name })
                            }
                          >
                            <Trash2 size={13} strokeWidth={1.75} /> Excluir
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Dica contextual quando a matéria está pausada */}
                    {!isActive && !isFcPaused && (
                      <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] pt-1 border-t border-[var(--line)]/40">
                        💡 Matéria pausada no ciclo. Você também pode pausar as revisões diárias de flashcards no botão acima se quiser tirar as pendências do Fixar.
                      </p>
                    )}
                    {isFcPaused && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 pt-1 border-t border-[var(--line)]/40">
                        ⏸️ Revisões de flashcards de <strong>{s.name}</strong>{hasRotItems ? " (e disciplinas do rodízio)" : ""} pausadas (não aparecem no Deck Global do Fixar).
                      </p>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {architectModalOpen && (
        <CycleArchitectModal
          isOpen={architectModalOpen}
          onClose={() => setArchitectModalOpen(false)}
          onApplied={(summary) => {
            setArchitectAppliedNotice(
              `${summary.count} ${summary.count === 1 ? "matéria calibrada" : "matérias calibradas"} · ${summary.totalSlots} blocos (${summary.formattedDuration})`,
            );
          }}
        />
      )}

      <ConfirmDialog
        open={successionPrompt !== null}
        title={successionPrompt?.title ?? ""}
        message={successionPrompt?.message ?? ""}
        confirmLabel={successionPrompt?.confirmLabel ?? "Ativar"}
        cancelLabel={successionPrompt?.cancelLabel ?? "Cancelar"}
        confirmVariant="signal"
        onConfirm={() => {
          if (successionPrompt) {
            activateSuccessorInPlace(
              successionPrompt.sourceId,
              successionPrompt.successorId,
              successionPrompt.pauseSource,
            );
          }
          setSuccessionPrompt(null);
        }}
        onCancel={() => setSuccessionPrompt(null)}
      />
    </div>
  );
}
