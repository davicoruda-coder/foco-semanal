"use client";

import { useState, useMemo } from "react";
import {
  Sparkles,
  X,
  Clock,
  BookOpen,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Plus,
  Trash2,
  Zap,
  RotateCw,
  HelpCircle,
  Brain,
  Layers,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { useStudyFlow } from "@/components/StudyFlowProvider";
import {
  buildDynamicIntensiveTriggers,
  describeLiveSubjectEdit,
  evaluateCycleVerdict,
  orderSubjectsByCognitiveInterleaving,
} from "@/lib/cycle-architect-calc";
import { analyzeCycleHealth } from "@/lib/cycle-health";
import { clampInt } from "@/lib/session-block";
import { DAYS, type Subject } from "@/lib/types";
import { newId } from "@/lib/demo-store";
import type {
  ArchitectSubjectRecommendation,
  CycleArchitectRequestPayload,
  CycleArchitectResponsePayload,
  CycleVerdictResult,
  DayTimeBudget,
  StudyPhase,
  SubjectAssessmentInput,
  SubjectNature,
} from "@/lib/cycle-architect-types";

type Step = "availability" | "subjects" | "assessment" | "phase" | "preview";

function inferSubjectNature(s: Subject): SubjectNature {
  if (s.study_minutes && s.study_minutes >= 45) return "practical";
  const name = (s.name || "").toLowerCase();
  if (
    /\b(python|javascript|typescript|java|c\+\+|c#|rust|golang|php|ruby|sql|html|css|react|next|node|git|linux|docker|kubernetes|hacking|pentest|ctf|lab|labs)\b/.test(
      name,
    ) ||
    /(projeto|projetos|c[oó]digo|programa[çc][aã]o|desenvolvimento|simulado|exerc[ií]cio|pr[aá]tica)/.test(
      name,
    )
  ) {
    return "practical";
  }
  if (
    /(rlm|racioc[ií]nio|matem[aá]tica|estat[ií]stica|f[ií]sica|qu[ií]mica|algoritmo|estrutura de dados|banco de dados|redes|seguran[çc]a|ingl[eê]s|espanhol)/.test(
      name,
    )
  ) {
    return "mixed";
  }
  return "conceptual";
}

const PRESET_SCHEDULES = [
  {
    name: "Padrão (2h seg-sex, 3h sáb)",
    budgets: [120, 120, 120, 120, 120, 180, 0],
  },
  {
    name: "Intensivo (4h todos os dias)",
    budgets: [240, 240, 240, 240, 240, 240, 240],
  },
  {
    name: "Trabalho Integral (1h30 útil, 4h fds)",
    budgets: [90, 90, 90, 90, 90, 240, 180],
  },
];

export function CycleArchitectModal({
  isOpen,
  onClose,
  onApplied,
}: {
  isOpen: boolean;
  onClose: () => void;
  onApplied?: (summary: {
    count: number;
    totalSlots: number;
    formattedDuration: string;
  }) => void;
}) {
  const { data, setData, flushCloudSave } = useApp();
  const { settings: flowSettings, saveSettings: saveFlowSettings } = useStudyFlow();

  const [step, setStep] = useState<Step>("availability");
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [appliedSuccess, setAppliedSuccess] = useState<{
    count: number;
    totalSlots: number;
    formattedDuration: string;
    cloudSaved: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 1. Orçamento diário (em minutos)
  const [dailyBudgets, setDailyBudgets] = useState<number[]>(() =>
    flowSettings.dailyGoalEnabled && flowSettings.dailyGoalMinutes?.length === 7
      ? [...flowSettings.dailyGoalMinutes]
      : [120, 120, 120, 120, 120, 180, 0],
  );

  // 2. Catálogo de matérias para assessment
  const [subjectInputs, setSubjectInputs] = useState<SubjectAssessmentInput[]>(() => {
    const existing = (data.subjects ?? []).filter((s) => s.active && !s.is_free);
    if (existing.length > 0) {
      return existing.map((s) => ({
        id: s.id,
        name: s.name,
        difficulty: 3,
        exam_weight: s.weight && s.weight >= 2 ? Math.min(5, s.weight + 1) : 3,
        nature: inferSubjectNature(s),
        study_days: s.study_days ?? null,
      }));
    }
    return [
      { name: "Matéria Principal", difficulty: 3, exam_weight: 4, nature: "conceptual" },
      { name: "Prática Aplicada", difficulty: 4, exam_weight: 4, nature: "practical" },
      { name: "Revisão & Fundamentos", difficulty: 3, exam_weight: 5, nature: "conceptual" },
    ];
  });

  const [newSubjectName, setNewSubjectName] = useState("");

  // 3. Fase de Estudos & Observações
  const [studyPhase, setStudyPhase] = useState<StudyPhase>("intermediario_exercicios");
  const [userNotes, setUserNotes] = useState("");

  // 4. Resultado da IA / Heurística
  const [result, setResult] = useState<CycleArchitectResponsePayload | null>(null);
  const [resultSource, setResultSource] = useState<string | null>(null);
  const [resultNotice, setResultNotice] = useState<string | null>(null);
  const [editedSubjects, setEditedSubjects] = useState<ArchitectSubjectRecommendation[]>([]);
  const [aiVerdict, setAiVerdict] = useState<CycleVerdictResult | null>(null);
  const [verdictLoading, setVerdictLoading] = useState(false);
  const [interleaveOrder, setInterleaveOrder] = useState(true);
  const [syncBlockRange, setSyncBlockRange] = useState(true);
  const [saveDailyBudgetGoal, setSaveDailyBudgetGoal] = useState(() =>
    Boolean(flowSettings.dailyGoalEnabled),
  );

  // 5. Horas semanais e métricas ao vivo (unconditionally declared at top level)
  const totalWeeklyHours = useMemo(() => {
    const mins = dailyBudgets.reduce((a, b) => a + b, 0);
    return (mins / 60).toFixed(1);
  }, [dailyBudgets]);

  const livePreviewStats = useMemo(() => {
    const totalCycleMinutes = editedSubjects.reduce(
      (acc, s) => acc + s.weight * s.study_minutes,
      0,
    );
    const totalSlots = editedSubjects.reduce((acc, s) => acc + s.weight, 0);
    const averageBlockMinutes =
      totalSlots > 0 ? Math.round(totalCycleMinutes / totalSlots) : 30;
    const weeklyMinutes = dailyBudgets.reduce((a, b) => a + b, 0);
    const weeklyRounds =
      totalCycleMinutes > 0 && weeklyMinutes > 0
        ? Math.max(0.5, Number((weeklyMinutes / totalCycleMinutes).toFixed(1)))
        : result?.strategy_summary.estimated_weekly_rounds ?? 1.5;

    const health = analyzeCycleHealth(
      editedSubjects.map((s) => ({
        id: s.id || s.name,
        name: s.name,
        weight: s.weight,
        active: true,
        is_free: false,
      })),
    );

    const hours = Math.floor(totalCycleMinutes / 60);
    const mins = totalCycleMinutes % 60;

    return {
      totalCycleMinutes,
      totalSlots,
      averageBlockMinutes,
      weeklyRounds,
      health,
      formattedDuration: `${hours}h ${mins}m`,
    };
  }, [editedSubjects, dailyBudgets, result]);

  const hasManualEdits = useMemo(() => {
    if (!result || result.subjects.length !== editedSubjects.length) return false;
    return editedSubjects.some((sub, idx) => {
      const orig = result.subjects[idx];
      return (
        !orig ||
        orig.weight !== sub.weight ||
        orig.study_minutes !== sub.study_minutes
      );
    });
  }, [result, editedSubjects]);

  const liveVerdict = useMemo(() => {
    const weeklyMins = dailyBudgets.reduce((a, b) => a + b, 0);
    return evaluateCycleVerdict(editedSubjects, weeklyMins);
  }, [editedSubjects, dailyBudgets]);

  const liveTriggers = useMemo(() => {
    if (hasManualEdits) {
      return buildDynamicIntensiveTriggers(editedSubjects, studyPhase);
    }
    return result?.intensive_triggers ?? [];
  }, [hasManualEdits, editedSubjects, studyPhase, result]);

  if (!isOpen) return null;

  function updateDailyBudget(dayIdx: number, deltaMinutes: number) {
    setDailyBudgets((prev) => {
      const next = [...prev];
      next[dayIdx] = Math.max(0, Math.min(600, next[dayIdx] + deltaMinutes));
      return next;
    });
  }

  function applyPreset(budgets: number[]) {
    setDailyBudgets([...budgets]);
  }

  function handleAddSubject() {
    const clean = newSubjectName.trim();
    if (!clean) return;
    setSubjectInputs((prev) => [
      ...prev,
      {
        name: clean,
        difficulty: 3,
        exam_weight: 3,
        nature: "conceptual",
      },
    ]);
    setNewSubjectName("");
  }

  function handleRemoveSubject(index: number) {
    setSubjectInputs((prev) => prev.filter((_, i) => i !== index));
  }

  function updateAssessment(
    index: number,
    field: keyof SubjectAssessmentInput,
    value: any,
  ) {
    setSubjectInputs((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  }

  async function handleGenerate() {
    if (subjectInputs.length === 0) {
      setError("Cadastre ao menos 1 disciplina para calcular o ciclo.");
      return;
    }

    setLoading(true);
    setError(null);

    const payload: CycleArchitectRequestPayload = {
      study_phase: studyPhase,
      daily_budgets: dailyBudgets.map((mins, idx) => ({
        dayIndex: idx,
        availableMinutes: mins,
      })),
      subjects: subjectInputs,
      user_notes: userNotes.trim() || undefined,
    };

    try {
      const res = await fetch("/api/ciclo/arquiteto-ia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok && !json.architectResult) {
        throw new Error(json.error || "Erro ao consultar o Arquiteto de IA.");
      }

      const architectData: CycleArchitectResponsePayload = json.architectResult;
      setResult(architectData);
      setResultSource(typeof json.source === "string" ? json.source : null);
      setResultNotice(typeof json.notice === "string" ? json.notice : null);
      setEditedSubjects([...architectData.subjects]);
      setAiVerdict(null);
      setStep("preview");
    } catch (err: any) {
      console.error("[CycleArchitectModal] erro:", err);
      setError(err.message || "Falha ao gerar o ciclo. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestAiVerdict() {
    if (!result || editedSubjects.length === 0 || verdictLoading) return;
    setVerdictLoading(true);
    try {
      const weeklyMinutes = dailyBudgets.reduce((a, b) => a + b, 0);
      const res = await fetch("/api/ciclo/veredito-ia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          study_phase: studyPhase,
          weekly_minutes: weeklyMinutes,
          initial_subjects: result.subjects,
          edited_subjects: editedSubjects,
        }),
      });
      const json = await res.json();
      if (res.ok && json?.verdict) {
        setAiVerdict(json.verdict as CycleVerdictResult);
      } else {
        setAiVerdict(liveVerdict);
      }
    } catch {
      setAiVerdict(liveVerdict);
    } finally {
      setVerdictLoading(false);
    }
  }

  async function handleApplyCycle() {
    if (!result || editedSubjects.length === 0 || applying) return;
    setApplying(true);
    setError(null);

    const subjectsToApply = interleaveOrder
      ? orderSubjectsByCognitiveInterleaving(editedSubjects)
      : editedSubjects;

    setData((prev) => {
      const existingSubjects = [...(prev.subjects ?? [])];
      const updatedList: Subject[] = [];

      // Atualiza matérias existentes ou insere novas
      for (const rec of subjectsToApply) {
        const foundIndex = existingSubjects.findIndex(
          (s) => (rec.id && s.id === rec.id) || s.name.trim().toLowerCase() === rec.name.trim().toLowerCase(),
        );

        if (foundIndex >= 0) {
          const s = existingSubjects[foundIndex];
          updatedList.push({
            ...s,
            weight: rec.weight,
            study_minutes: rec.study_minutes,
            study_days: rec.allowed_days ?? s.study_days,
            cycle_order: updatedList.length + 1,
            cycle_done: 0, // Reinicia contagem de voltas para calibrar com o novo ciclo
          });
          existingSubjects.splice(foundIndex, 1);
        } else {
          updatedList.push({
            id: newId("sub"),
            name: rec.name,
            status: "prox",
            notes: "",
            cycle_order: updatedList.length + 1,
            active: true,
            study_days: rec.allowed_days,
            exclusive_days: null,
            exclusive_status: "prox",
            study_minutes: rec.study_minutes,
            is_free: false,
            rotation: null,
            icon: null,
            weight: rec.weight,
            cycle_done: 0,
          });
        }
      }

      const remaining = existingSubjects.map((s, idx) => ({
        ...s,
        cycle_order: updatedList.length + idx + 1,
      }));

      // Mantém matérias fora do ciclo após as matérias arquitetadas
      return {
        ...prev,
        subjects: [...updatedList, ...remaining],
      };
    });

    if (syncBlockRange || saveDailyBudgetGoal) {
      let nextSettings = { ...flowSettings };
      if (syncBlockRange) {
        const minsList = subjectsToApply.map((s) => s.study_minutes);
        const minBlock = Math.min(...minsList);
        const maxBlock = Math.max(...minsList);
        const nextMin = clampInt(minBlock, 15, 60);
        const nextMax = clampInt(Math.max(50, maxBlock), nextMin, 120);
        const nextTarget = clampInt(
          livePreviewStats.averageBlockMinutes,
          nextMin,
          nextMax,
        );
        nextSettings = {
          ...nextSettings,
          minMinutes: nextMin,
          maxMinutes: nextMax,
          targetMinutes: nextTarget,
        };
      }
      if (saveDailyBudgetGoal) {
        nextSettings = {
          ...nextSettings,
          dailyGoalEnabled: true,
          dailyGoalMinutes: [...dailyBudgets],
        };
      }
      saveFlowSettings(nextSettings);
    }

    const cloudSaved = await flushCloudSave();
    setApplying(false);

    const summary = {
      count: subjectsToApply.length,
      totalSlots: livePreviewStats.totalSlots,
      formattedDuration: livePreviewStats.formattedDuration,
    };
    setAppliedSuccess({ ...summary, cloudSaved });
    onApplied?.(summary);
  }

  function updateEditedSubjectWeight(index: number, delta: number) {
    setAiVerdict(null);
    setEditedSubjects((prev) => {
      const next = [...prev];
      const target = next[index];
      if (!target) return prev;
      const newWeight = Math.max(1, Math.min(4, target.weight + delta));
      next[index] = { ...target, weight: newWeight };
      return next;
    });
  }

  function updateEditedSubjectMinutes(index: number, delta: number) {
    setAiVerdict(null);
    setEditedSubjects((prev) => {
      const next = [...prev];
      const target = next[index];
      if (!target) return prev;
      const newMins = Math.max(15, Math.min(90, target.study_minutes + delta));
      next[index] = { ...target, study_minutes: newMins };
      return next;
    });
  }


  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className="surface w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--line)] shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        {/* Top Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--line)] bg-[var(--surface)]">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)] border border-[color-mix(in_srgb,var(--signal)_25%,transparent)] shadow-2xs">
              <Sparkles size={18} strokeWidth={2.3} />
            </div>
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-[var(--ink)] tracking-tight flex items-center gap-2">
                Arquiteto de Ciclo de Estudos
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-[var(--signal-soft)] text-[var(--signal)]">
                  IA & Ciência
                </span>
              </h2>
              <p className="text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                {appliedSuccess
                  ? "Concluído: Ciclo atualizado e sincronizado"
                  : step === "availability"
                    ? "Passo 1/4: Horas reais disponíveis na semana"
                    : step === "subjects"
                      ? "Passo 2/4: Catálogo de matérias"
                      : step === "assessment"
                        ? "Passo 3/4: Dificuldade e natureza das matérias"
                        : step === "phase"
                          ? "Passo 4/4: Momento de preparação e cálculo"
                          : "Revisão Interativa: Ajuste o ciclo antes de salvar"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[color-mix(in_srgb,var(--ink)_50%,transparent)] hover:text-[var(--ink)] hover:bg-[var(--mist)] transition cursor-pointer"
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        {/* Painel Fixo de Saúde & Métricas na Prévia (sempre visível durante edições) */}
        {!appliedSuccess && step === "preview" && result && (
          <div className="px-5 py-3 border-b border-[var(--line)] bg-[color-mix(in_srgb,var(--signal)_4%,var(--surface))] space-y-2 shrink-0">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="font-bold text-xs sm:text-sm text-[var(--signal)] flex items-center gap-1.5">
                <Sparkles size={14} /> {result.strategy_summary.strategy_name}
              </span>
              <div className="flex items-center gap-2">
                {resultSource && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
                    {resultSource === "ai" ? "IA + Ciência" : "Motor Científico"}
                  </span>
                )}
                <span className="text-[11px] font-semibold text-[color-mix(in_srgb,var(--ink)_75%,transparent)] font-mono-num">
                  ~{livePreviewStats.weeklyRounds} voltas/semana
                </span>
              </div>
            </div>
            {resultNotice && (
              <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                {resultNotice}
              </p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center font-mono-num">
              <div className="p-2 rounded-lg bg-[var(--surface)] border border-[var(--line)] text-xs">
                <div className="text-[10px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)] uppercase font-sans">
                  Tempo da Volta
                </div>
                <div className="font-bold text-[var(--ink)]">
                  {livePreviewStats.formattedDuration}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[var(--surface)] border border-[var(--line)] text-xs">
                <div className="text-[10px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)] uppercase font-sans">
                  Média / Bloco
                </div>
                <div className="font-bold text-[var(--ink)]">
                  {livePreviewStats.averageBlockMinutes} min
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[var(--surface)] border border-[var(--line)] text-xs">
                <div className="text-[10px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)] uppercase font-sans">
                  Slots no Ciclo
                </div>
                <div className="font-bold text-[var(--ink)]">
                  {livePreviewStats.totalSlots} blocos
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[var(--surface)] border border-[var(--line)] text-xs">
                <div className="text-[10px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)] uppercase font-sans">
                  Saúde do Ciclo
                </div>
                <div
                  className={`font-bold ${
                    livePreviewStats.health.isHealthy
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {livePreviewStats.health.isHealthy
                    ? "100% Equilibrado"
                    : `${livePreviewStats.health.metrics.maxSharePercent}% max`}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl border border-red-500/25 bg-red-500/10 text-xs text-red-700 dark:text-red-300">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-red-500" />
              <p>{error}</p>
            </div>
          )}

          {/* PASSO 1: DISPONIBILIDADE */}
          {step === "availability" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--line)] bg-[var(--mist)]/40 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-[var(--ink)]">
                  Quantas horas líquidas você realmente consegue estudar por dia?
                </p>
                <p className="text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] leading-relaxed">
                  O ciclo contínuo não engessa horários no relógio, mas precisa saber seu volume real para calibrar o número ideal de voltas e matérias por dia.
                </p>

                {/* Atalhos rápidos */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {PRESET_SCHEDULES.map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => applyPreset(preset.budgets)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--signal)] hover:text-[var(--signal)] transition cursor-pointer shadow-2xs"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Ajuste dia a dia */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {DAYS.map((dayName, idx) => {
                  const minutes = dailyBudgets[idx] || 0;
                  const hours = (minutes / 60).toFixed(1);
                  return (
                    <div
                      key={dayName}
                      className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-1.5 text-center shadow-2xs"
                    >
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                        {dayName}
                      </span>
                      <div className="text-sm font-mono-num font-bold text-[var(--ink)]">
                        {minutes === 0 ? "Descanso" : `${hours}h (${minutes}m)`}
                      </div>
                      <div className="flex items-center justify-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => updateDailyBudget(idx, -30)}
                          className="size-6 grid place-items-center rounded-md border border-[var(--line)] bg-[var(--mist)] text-[var(--ink)] hover:bg-[var(--surface)] text-xs font-bold cursor-pointer"
                        >
                          -
                        </button>
                        <button
                          type="button"
                          onClick={() => updateDailyBudget(idx, 30)}
                          className="size-6 grid place-items-center rounded-md border border-[var(--line)] bg-[var(--mist)] text-[var(--ink)] hover:bg-[var(--surface)] text-xs font-bold cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="text-right text-xs font-medium text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
                Total semanal programado: <span className="font-bold text-[var(--signal)]">{totalWeeklyHours} horas</span>
              </div>
            </div>
          )}

          {/* PASSO 2: MATÉRIAS */}
          {step === "subjects" && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[var(--ink)]">
                  Quais matérias ou frentes você precisa estudar neste ciclo?
                </p>
                <p className="text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                  Adicione ou remova itens da sua rotina atual. O recomendável para manter ritmo e constância é ter entre 4 e 8 frentes ativas no ciclo.
                </p>
              </div>

              {/* Adicionar Matéria Rápida */}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Nome da matéria ou frente de estudo..."
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddSubject();
                    }
                  }}
                  className="input flex-1 text-xs sm:text-sm"
                />
                <button
                  type="button"
                  onClick={handleAddSubject}
                  className="btn btn-primary whitespace-nowrap text-xs sm:text-sm"
                >
                  <Plus size={15} /> Adicionar
                </button>
              </div>

              {/* Lista de Matérias Cadastradas */}
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {subjectInputs.map((sub, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] shadow-2xs text-xs"
                  >
                    <span className="font-semibold text-[var(--ink)]">{sub.name}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSubject(idx)}
                      className="p-1 rounded-md text-red-500 hover:bg-red-500/10 transition cursor-pointer"
                      title="Remover matéria"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>

              <p className="text-xs text-[color-mix(in_srgb,var(--ink)_50%,transparent)] text-right">
                {subjectInputs.length} {subjectInputs.length === 1 ? "matéria selecionada" : "matérias selecionadas"}
              </p>
            </div>
          )}

          {/* PASSO 3: ASSESSMENT / COMPLEXIDADE */}
          {step === "assessment" && (
            <div className="space-y-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[var(--ink)]">
                  Classificação de Dificuldade e Natureza Cognitiva
                </p>
                <p className="text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                  A IA usará esses fatores para calibrar a duração dos blocos (20 a 60m) e os pesos (1 a 4 passadas no ciclo).
                </p>
              </div>

              <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                {subjectInputs.map((sub, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] shadow-2xs space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs sm:text-sm text-[var(--ink)]">{sub.name}</span>
                      <span className="text-[11px] font-semibold text-[var(--signal)]">
                        {sub.nature === "conceptual" ? "📖 Teórica/Densa" : sub.nature === "practical" ? "🛠️ Prática/Execução" : "⚖️ Mista"}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      {/* Dificuldade */}
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase font-bold tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                          Dificuldade (1 a 5)
                        </label>
                        <select
                          value={sub.difficulty}
                          onChange={(e) => updateAssessment(idx, "difficulty", Number(e.target.value))}
                          className="w-full p-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] text-xs"
                        >
                          <option value={1}>1 - Muito fácil</option>
                          <option value={2}>2 - Fácil</option>
                          <option value={3}>3 - Média</option>
                          <option value={4}>4 - Difícil</option>
                          <option value={5}>5 - Muito difícil</option>
                        </select>
                      </div>

                      {/* Prioridade / Importância */}
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase font-bold tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                          Prioridade / Importância
                        </label>
                        <select
                          value={sub.exam_weight}
                          onChange={(e) => updateAssessment(idx, "exam_weight", Number(e.target.value))}
                          className="w-full p-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] text-xs"
                        >
                          <option value={1}>1 - Baixa / Complementar</option>
                          <option value={2}>2 - Média-baixa</option>
                          <option value={3}>3 - Importante</option>
                          <option value={4}>4 - Muito importante</option>
                          <option value={5}>5 - Prioridade máxima</option>
                        </select>
                      </div>

                      {/* Natureza */}
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase font-bold tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                          Natureza da Matéria
                        </label>
                        <select
                          value={sub.nature}
                          onChange={(e) => updateAssessment(idx, "nature", e.target.value as SubjectNature)}
                          className="w-full p-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] text-xs"
                        >
                          <option value="conceptual">Conceitual (Leitura / Teoria)</option>
                          <option value="practical">Prática (Execução / Exercícios)</option>
                          <option value="mixed">Mista (Teoria + Prática)</option>
                        </select>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* PASSO 4: FASE DE ESTUDOS */}
          {step === "phase" && (
            <div className="space-y-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[var(--ink)]">
                  Qual é o momento atual da sua preparação?
                </p>
                <p className="text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                  Isso orienta a estratégia de retenção (se devemos priorizar blocos de base ou alto espaçamento de revisão).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  {
                    id: "iniciante_teoria",
                    title: "Construção de Base",
                    desc: "Primeiro contato com o conteúdo, foco em fundamentos e compreensão inicial.",
                  },
                  {
                    id: "intermediario_exercicios",
                    title: "Intermediário & Prática",
                    desc: "Base consolidada, foco em aplicação prática, exercícios e fixação.",
                  },
                  {
                    id: "reta_final_revisao",
                    title: "Reta Final & Consolidação",
                    desc: "Foco em consolidação máxima, revisão ativa, flashcards e rotação rápida.",
                  },
                ].map((ph) => {
                  const isSelected = studyPhase === ph.id;
                  return (
                    <button
                      key={ph.id}
                      type="button"
                      onClick={() => setStudyPhase(ph.id as StudyPhase)}
                      className={`p-3.5 rounded-xl border text-left transition cursor-pointer space-y-1.5 ${
                        isSelected
                          ? "border-[var(--signal)] bg-[var(--signal-soft)] shadow-2xs"
                          : "border-[var(--line)] bg-[var(--surface)] hover:border-[color-mix(in_srgb,var(--signal)_40%,var(--line))]"
                      }`}
                    >
                      <div className="font-bold text-xs sm:text-sm text-[var(--ink)]">{ph.title}</div>
                      <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] leading-relaxed">
                        {ph.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Observação Adicional Opcional */}
              <div className="space-y-1.5 pt-2">
                <label className="text-xs font-medium text-[var(--ink)]">
                  Observações ou metas específicas para a IA (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex: 'Quero focar nas matérias práticas aos sábados' ou 'Dar atenção extra ao tema principal'..."
                  value={userNotes}
                  onChange={(e) => setUserNotes(e.target.value)}
                  className="input text-xs sm:text-sm w-full"
                />
              </div>
            </div>
          )}

          {/* PASSO 5: PRÉVIA INTERATIVA (FLEXIBLE OVERRIDES) */}
          {/* TELA DE SUCESSO AO APLICAR */}
          {appliedSuccess ? (
            <div className="py-8 px-4 flex flex-col items-center text-center space-y-3">
              <div className="grid size-14 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shadow-xs">
                <CheckCircle2 size={30} strokeWidth={2.2} />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-lg font-bold text-[var(--ink)]">
                  Ciclo aplicado e salvo com sucesso!
                </h3>
                <p className="text-xs sm:text-sm text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
                  {appliedSuccess.count}{" "}
                  {appliedSuccess.count === 1 ? "matéria calibrada" : "matérias calibradas"} ·{" "}
                  {appliedSuccess.totalSlots} blocos ({appliedSuccess.formattedDuration})
                </p>
              </div>
              {!appliedSuccess.cloudSaved && (
                <p className="text-xs text-amber-600 dark:text-amber-400 max-w-sm">
                  Salvo neste dispositivo. A sincronização com a nuvem continuará em segundo plano.
                </p>
              )}
            </div>
          ) : (
            step === "preview" && result && (
            <div className="space-y-4">
              {/* Veredito Dinâmico / Parecer da IA sobre edições */}
              {(() => {
                const activeVerdict = aiVerdict ?? liveVerdict;
                const boxStyle =
                  activeVerdict.tone === "balanced"
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100"
                    : activeVerdict.tone === "caution"
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-950 dark:text-amber-100"
                      : "border-red-500/35 bg-red-500/10 text-red-950 dark:text-red-100";
                const iconColor =
                  activeVerdict.tone === "balanced"
                    ? "text-emerald-600 dark:text-emerald-400"
                    : activeVerdict.tone === "caution"
                      ? "text-amber-500"
                      : "text-red-500";
                return (
                  <div className={`p-3.5 rounded-xl border space-y-2 text-xs ${boxStyle}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        {activeVerdict.tone === "balanced" ? (
                          <CheckCircle2 size={16} className={`shrink-0 mt-0.5 ${iconColor}`} />
                        ) : (
                          <AlertTriangle size={16} className={`shrink-0 mt-0.5 ${iconColor}`} />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold leading-snug">{activeVerdict.headline}</span>
                            {aiVerdict && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-black/10 dark:bg-white/10">
                                {aiVerdict.source === "ai" ? "Veredito da IA" : "Análise Científica"}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 opacity-90 leading-relaxed">{activeVerdict.verdict}</p>
                          {activeVerdict.suggestion && (
                            <p className="mt-1 text-[11px] font-medium opacity-85">
                              💡 {activeVerdict.suggestion}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {hasManualEdits && !aiVerdict && (
                      <div className="pt-1 flex items-center justify-end">
                        <button
                          type="button"
                          disabled={verdictLoading}
                          onClick={() => void handleRequestAiVerdict()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-current/25 bg-[var(--surface)]/80 hover:bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ink)] transition cursor-pointer disabled:opacity-60"
                        >
                          {verdictLoading ? (
                            <>
                              <RotateCw size={12} className="animate-spin" />
                              Consultando IA sobre seus ajustes...
                            </>
                          ) : (
                            <>
                              <Sparkles size={12} className="text-[var(--signal)]" />
                              Pedir veredito da IA sobre meus ajustes
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Tabela Interativa de Matérias com Controles Rápidos */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--ink)]">
                    Disciplinas do Ciclo (Ajuste fino disponível)
                  </span>
                  <span className="text-[11px] text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
                    Você pode alterar pesos e minutos livremente
                  </span>
                </div>

                <div className="space-y-2">
                  {editedSubjects.map((sub, idx) => {
                    const orig = result.subjects[idx];
                    const isEdited =
                      orig &&
                      (orig.weight !== sub.weight || orig.study_minutes !== sub.study_minutes);
                    const { reason, tip } = describeLiveSubjectEdit(sub, orig);

                    return (
                      <div
                        key={idx}
                        className="p-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-[var(--ink)] text-xs sm:text-sm truncate">
                              {sub.name}
                            </span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_75%,transparent)]">
                              {sub.nature === "conceptual" ? "📖 Teórica" : sub.nature === "practical" ? "🛠️ Prática" : "⚖️ Mista"}
                            </span>
                            {isEdited && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--signal-soft)] text-[var(--signal)]">
                                Editado
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] leading-relaxed italic">
                            {reason}
                          </p>
                          {tip && (
                            <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                              ⚠️ {tip}
                            </p>
                          )}
                        </div>

                        {/* Controles de Peso e Minutos */}
                        <div className="flex items-center gap-3 shrink-0 self-end sm:self-center font-mono-num">
                          {/* Peso */}
                          <div className="flex items-center gap-1 bg-[var(--mist)] px-2 py-1 rounded-lg border border-[var(--line)]">
                            <span className="text-[10px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)] font-sans mr-0.5">
                              Peso:
                            </span>
                            <button
                              type="button"
                              onClick={() => updateEditedSubjectWeight(idx, -1)}
                              className="size-5 grid place-items-center rounded bg-[var(--surface)] font-bold text-[var(--ink)] hover:text-[var(--signal)] cursor-pointer"
                            >
                              -
                            </button>
                            <span className="font-bold text-xs text-[var(--ink)] px-1">{sub.weight}x</span>
                            <button
                              type="button"
                              onClick={() => updateEditedSubjectWeight(idx, 1)}
                              className="size-5 grid place-items-center rounded bg-[var(--surface)] font-bold text-[var(--ink)] hover:text-[var(--signal)] cursor-pointer"
                            >
                              +
                            </button>
                          </div>

                          {/* Tempo */}
                          <div className="flex items-center gap-1 bg-[var(--mist)] px-2 py-1 rounded-lg border border-[var(--line)]">
                            <Clock size={11} className="text-[color-mix(in_srgb,var(--ink)_55%,transparent)] mr-0.5" />
                            <button
                              type="button"
                              onClick={() => updateEditedSubjectMinutes(idx, -5)}
                              className="size-5 grid place-items-center rounded bg-[var(--surface)] font-bold text-[var(--ink)] hover:text-[var(--signal)] cursor-pointer"
                            >
                              -
                            </button>
                            <span className="font-bold text-xs text-[var(--ink)] px-1">{sub.study_minutes}m</span>
                            <button
                              type="button"
                              onClick={() => updateEditedSubjectMinutes(idx, 5)}
                              className="size-5 grid place-items-center rounded bg-[var(--surface)] font-bold text-[var(--ink)] hover:text-[var(--signal)] cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Gatilhos de Modo Intensivo (atualizados ao vivo) */}
              {liveTriggers.length > 0 && (
                <div className="p-3 rounded-xl border border-[color-mix(in_srgb,var(--signal)_25%,var(--line))] bg-[var(--mist)] space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
                    <Zap size={14} className="fill-current text-[var(--signal)]" />
                    <span>Gatilhos Estratégicos para Modo Intensivo</span>
                  </div>
                  <div className="space-y-1">
                    {liveTriggers.map((t, idx) => (
                      <p key={idx} className="text-[11px] text-[color-mix(in_srgb,var(--ink)_75%,transparent)] leading-relaxed">
                        • <strong className="text-[var(--ink)]">{t.subject_name} ({t.recommended_sprint_minutes}m):</strong> {t.condition}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {/* Opções automáticas ao aplicar */}
              <div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] space-y-2 text-xs">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={interleaveOrder}
                    onChange={(e) => setInterleaveOrder(e.target.checked)}
                    className="mt-0.5 accent-[var(--signal)] cursor-pointer"
                  />
                  <div>
                    <span className="font-semibold text-[var(--ink)]">
                      Ordenar fila intercalando Prática e Teoria (Recomendado)
                    </span>
                    <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                      Alterna matérias de naturezas diferentes para evitar fadiga e interferência entre sessões parecidas.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncBlockRange}
                    onChange={(e) => setSyncBlockRange(e.target.checked)}
                    className="mt-0.5 accent-[var(--signal)] cursor-pointer"
                  />
                  <div>
                    <span className="font-semibold text-[var(--ink)]">
                      Calibrar limites de sessão (Mín / Meta / Máx) para estes blocos
                    </span>
                    <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                      Ajusta os Ajustes de bloco automaticamente para evitar junções forçadas ou cortes de tempo.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveDailyBudgetGoal}
                    onChange={(e) => setSaveDailyBudgetGoal(e.target.checked)}
                    className="mt-0.5 accent-[var(--signal)] cursor-pointer"
                  />
                  <div>
                    <span className="font-semibold text-[var(--ink)]">
                      Salvar horas diárias (Seg–Dom) como Orçamento Diário em Ajustes
                    </span>
                    <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                      Exibe referência de progresso no Hoje e comparativo Planejado × Realizado nas Métricas (sem travar o estudo).
                    </p>
                  </div>
                </label>
              </div>

              {/* Orientação Pedagógica Geral */}
              <div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--mist)]/40 space-y-1 text-xs">
                <span className="font-bold text-[var(--ink)]">💡 Orientação do Arquiteto:</span>
                <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] leading-relaxed">
                  {result.pedagogical_guidance.key_advice}
                </p>
              </div>
            </div>
            )
          )}
        </div>

        {/* Footer Navigation */}
        <div className="flex items-center justify-between px-5 py-3.5 border-t border-[var(--line)] bg-[var(--surface)]">
          {appliedSuccess ? (
            <button
              type="button"
              onClick={onClose}
              className="btn btn-primary w-full text-xs sm:text-sm flex items-center justify-center gap-1.5 font-bold cursor-pointer"
            >
              <CheckCircle2 size={16} /> Concluir e ver matérias
            </button>
          ) : (
            <>
              {step !== "availability" && step !== "preview" ? (
            <button
              type="button"
              onClick={() => {
                if (step === "subjects") setStep("availability");
                if (step === "assessment") setStep("subjects");
                if (step === "phase") setStep("assessment");
              }}
              className="btn btn-secondary text-xs sm:text-sm flex items-center gap-1.5"
            >
              <ArrowLeft size={14} /> Voltar
            </button>
          ) : step === "preview" ? (
            <button
              type="button"
              onClick={() => setStep("phase")}
              className="btn btn-secondary text-xs sm:text-sm flex items-center gap-1.5"
            >
              <RotateCw size={14} /> Recalibrar
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="btn btn-secondary text-xs sm:text-sm"
            >
              Cancelar
            </button>
          )}

          {step === "availability" && (
            <button
              type="button"
              onClick={() => setStep("subjects")}
              className="btn btn-primary text-xs sm:text-sm flex items-center gap-1.5"
            >
              Próximo: Disciplinas <ArrowRight size={14} />
            </button>
          )}

          {step === "subjects" && (
            <button
              type="button"
              disabled={subjectInputs.length === 0}
              onClick={() => setStep("assessment")}
              className="btn btn-primary text-xs sm:text-sm flex items-center gap-1.5 disabled:opacity-50"
            >
              Próximo: Diagnóstico <ArrowRight size={14} />
            </button>
          )}

          {step === "assessment" && (
            <button
              type="button"
              onClick={() => setStep("phase")}
              className="btn btn-primary text-xs sm:text-sm flex items-center gap-1.5"
            >
              Próximo: Fase de Estudos <ArrowRight size={14} />
            </button>
          )}

          {step === "phase" && (
            <button
              type="button"
              disabled={loading}
              onClick={handleGenerate}
              className="btn btn-primary text-xs sm:text-sm flex items-center gap-2 font-bold shadow-md shadow-purple-500/10 cursor-pointer"
            >
              {loading ? (
                <>
                  <RotateCw size={15} className="animate-spin" />
                  Calculando ciclo científico...
                </>
              ) : (
                <>
                  <Sparkles size={15} />
                  Calcular Ciclo Ideal
                </>
              )}
            </button>
          )}

          {step === "preview" && (
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleApplyCycle()}
              className="btn btn-primary text-xs sm:text-sm flex items-center gap-1.5 font-bold shadow-md shadow-emerald-500/15 disabled:opacity-60 cursor-pointer"
            >
              {applying ? (
                <>
                  <RotateCw size={15} className="animate-spin" />
                  Salvando ciclo...
                </>
              ) : (
                <>
                  <CheckCircle2 size={16} /> Aplicar Ciclo Recomendado
                </>
              )}
            </button>
          )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

