import { analyzeCycleHealth } from "@/lib/cycle-health";
import type {
  ArchitectSubjectRecommendation,
  CycleArchitectRequestPayload,
  CycleArchitectResponsePayload,
  CycleVerdictResult,
  IntensiveTriggerRecommendation,
  SubjectAssessmentInput,
} from "./cycle-architect-types";

/**
 * Motor Heurístico Determinístico do Arquiteto de Ciclo
 *
 * Aplica os princípios de Psicologia Cognitiva e Neurociência da Aprendizagem:
 * 1. Ponderação Proporcional: Combina Dificuldade (1..5) e Relevância no Edital (1..5).
 * 2. Calibração de Bloco por Natureza:
 *    - Conceitual / Teórica: 25 a 30 min (respeita o limite da memória de trabalho de Sweller).
 *    - Prática / Resolução / Código: 45 a 60 min (permite atingir o fluxo de Csíkszentmihályi).
 *    - Mista: 35 a 45 min.
 * 3. Garantia Pigeonhole de Anti-adjacência: Corrige pesos para que w_max <= ceil(W / 2).
 * 4. Teto de Entropia Diária: Limita a diversidade de matérias a 2-4 por dia.
 */
export function calculateHeuristicCycleArchitecture(
  payload: CycleArchitectRequestPayload,
): CycleArchitectResponsePayload {
  const subjectsInput = payload.subjects.filter((s) => s.name.trim().length > 0);

  if (subjectsInput.length === 0) {
    return createEmptyResponse();
  }

  // 1. Horas totais semanais disponíveis
  const totalWeeklyMinutes = payload.daily_budgets.reduce(
    (acc, b) => acc + Math.max(0, b.availableMinutes),
    0,
  );
  const activeDaysCount = payload.daily_budgets.filter((b) => b.availableMinutes > 0).length || 5;
  const avgDailyMinutes = totalWeeklyMinutes > 0 ? totalWeeklyMinutes / activeDaysCount : 120;

  // 2. Determinação de Pesos Brutos
  // Pontuação combinada = Dificuldade * 1.2 + Prioridade na Meta * 1.5
  // Faixas calibradas para evitar inflação de pesos:
  // < 8.4  -> Peso 1 (ex: média 3/3 = 8.1)
  // >= 8.4 -> Peso 2 (ex: 3/4 = 9.6 ou 4/3 = 9.3)
  // >= 10.2 -> Peso 3 (ex: 4/4 = 10.8 ou 3/5 = 11.1)
  // >= 12.2 -> Peso 4 (ex: 4/5 = 12.3 ou 5/5 = 13.5)
  const rawRecommendations: ArchitectSubjectRecommendation[] = subjectsInput.map((s) => {
    const diff = Math.min(5, Math.max(1, s.difficulty || 3));
    const exam = Math.min(5, Math.max(1, s.exam_weight || 3));
    const score = diff * 1.2 + exam * 1.5;

    let weight = 1;
    if (score >= 12.2) weight = 4;
    else if (score >= 10.2) weight = 3;
    else if (score >= 8.4) weight = 2;
    else weight = 1;

    // Duração do bloco baseada na natureza e na fase
    let minutes = 30;
    if (s.nature === "conceptual") {
      minutes = payload.study_phase === "reta_final_revisao" ? 25 : 30;
    } else if (s.nature === "practical") {
      minutes = payload.study_phase === "iniciante_teoria" ? 45 : 50;
    } else {
      minutes = 35;
    }

    // Se o usuário tem pouco tempo diário (< 60 min), calibra para blocos menores
    if (avgDailyMinutes < 60) {
      minutes = Math.max(20, Math.min(minutes, 30));
    }

    return {
      id: s.id,
      name: s.name.trim(),
      weight,
      study_minutes: minutes,
      nature: s.nature,
      allowed_days: s.study_days ?? null,
      priority_shift: "livre",
      pedagogical_reason: "",
    };
  });

  // 3. Normalização Proporcional + Restrição Pigeonhole (Anti-adjacência)
  const compactWeights = normalizeCycleWeights(rawRecommendations);
  const normalizedSubjects = enforcePigeonholeBalance(compactWeights).map((rec, idx) => ({
    ...rec,
    pedagogical_reason: buildPedagogicalReason(
      subjectsInput[idx] ?? {
        name: rec.name,
        difficulty: 3,
        exam_weight: 3,
        nature: rec.nature,
      },
      rec.weight,
      rec.study_minutes,
    ),
  }));

  // 4. Verificação de Saúde do Ciclo com utilitário oficial
  const healthCheck = analyzeCycleHealth(
    normalizedSubjects.map((s) => ({
      id: s.id || s.name,
      name: s.name,
      weight: s.weight,
      active: true,
      is_free: false,
    })),
  );

  // 5. Cálculo de métricas da rodada
  const totalCycleMinutes = normalizedSubjects.reduce(
    (acc, s) => acc + s.weight * s.study_minutes,
    0,
  );
  const totalSlots = normalizedSubjects.reduce((acc, s) => acc + s.weight, 0);
  const averageBlockMinutes =
    totalSlots > 0 ? Math.round(totalCycleMinutes / totalSlots) : 30;
  const estimatedWeeklyRounds =
    totalCycleMinutes > 0 && totalWeeklyMinutes > 0
      ? Number((totalWeeklyMinutes / totalCycleMinutes).toFixed(1))
      : 1.5;

  // 6. Gatilhos inteligentes para Modo Intensivo
  const intensiveTriggers = buildDynamicIntensiveTriggers(normalizedSubjects, payload.study_phase);

  // 7. Orientações e avisos pedagógicos
  const cautionRisks = checkHiatusRisks(normalizedSubjects);
  const strategyName =
    payload.study_phase === "reta_final_revisao"
      ? "Ciclo Ágil de Consolidação (Alto Espaçamento)"
      : payload.study_phase === "intermediario_exercicios"
      ? "Intercalação Progressiva com Foco Prático"
      : "Construção de Base Teórica com Proteção Cognitiva";

  return {
    strategy_summary: {
      strategy_name: strategyName,
      total_cycle_minutes: totalCycleMinutes,
      estimated_weekly_rounds: Math.max(0.5, estimatedWeeklyRounds),
      daily_entropy_target: Math.min(4, Math.max(2, Math.floor(avgDailyMinutes / 35))),
      average_block_minutes: averageBlockMinutes,
    },
    subjects: normalizedSubjects,
    cycle_health: {
      is_mathematically_healthy: healthCheck.isHealthy,
      max_share_percent: healthCheck.metrics.maxSharePercent,
      adjacency_risk: healthCheck.issueType === "adjacency_risk",
      warning_message: healthCheck.message ?? null,
    },
    intensive_triggers: intensiveTriggers,
    pedagogical_guidance: {
      headline: `Ciclo calibrado para ${normalizedSubjects.length} disciplinas em ${totalSlots} blocos intercalados.`,
      strengths: `Distribuição balanceada com tempo médio de ${averageBlockMinutes} min por bloco, garantindo retenção contínua sem quebrar sua rotina com imprevistos.`,
      key_advice:
        "Avance as matérias conforme o relógio do ciclo indicar. Caso precise parar antes, o progresso continuará intacto exatamente de onde parou no próximo dia.",
      caution_warning: cautionRisks || healthCheck.message || null,
    },
  };
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * Reduz inflação de pesos mantendo prioridades relativas:
 * 1. Divide pelo MDC (GCD) quando possível para preservar proporções exatas.
 * 2. Se todos os pesos forem >= 2 e o ciclo passar de 12 slots, desloca a escala para iniciar em 1x.
 */
function normalizeCycleWeights(
  subjects: ArchitectSubjectRecommendation[],
): ArchitectSubjectRecommendation[] {
  if (subjects.length <= 1) {
    return subjects.map((s) => ({ ...s, weight: 1 }));
  }

  const list = subjects.map((s) => ({ ...s }));
  const commonDivisor = list
    .map((s) => Math.max(1, s.weight))
    .reduce((acc, w) => gcd(acc, w));

  if (commonDivisor > 1) {
    for (const s of list) {
      s.weight = Math.max(1, Math.round(s.weight / commonDivisor));
    }
  }

  const minWeight = Math.min(...list.map((s) => s.weight));
  const totalSlots = list.reduce((acc, s) => acc + s.weight, 0);
  if (minWeight >= 2 && totalSlots > 12) {
    const shift = minWeight - 1;
    for (const s of list) {
      s.weight = Math.max(1, s.weight - shift);
    }
  }

  return list;
}

/**
 * Garante que nenhuma matéria tenha w_max > ceil(W / 2) em ciclos com 2+ matérias.
 */
function enforcePigeonholeBalance(
  subjects: ArchitectSubjectRecommendation[],
): ArchitectSubjectRecommendation[] {
  if (subjects.length <= 1) return subjects;

  const list = subjects.map((s) => ({ ...s }));

  // Itera até que o critério de anti-adjacência seja satisfeito
  let attempts = 0;
  while (attempts < 10) {
    const totalSlots = list.reduce((acc, s) => acc + s.weight, 0);
    const maxAllowed = Math.ceil(totalSlots / 2);

    let hadViolation = false;
    for (const s of list) {
      if (s.weight > maxAllowed) {
        s.weight = Math.max(1, maxAllowed - 1);
        hadViolation = true;
      }
    }

    if (!hadViolation) break;
    attempts++;
  }

  return list;
}

function buildPedagogicalReason(
  s: SubjectAssessmentInput,
  weight: number,
  minutes: number,
): string {
  const diff = s.difficulty >= 4 ? "alta dificuldade" : s.difficulty <= 2 ? "boa familiaridade" : "dificuldade moderada";
  const relevance = s.exam_weight >= 4 ? "alta prioridade na meta" : "prioridade complementar";

  let natureDesc = `bloco misto de ${minutes}m equilibrando teoria e prática`;
  if (s.nature === "conceptual") {
    natureDesc = `bloco curto de ${minutes}m para proteger a memória de trabalho`;
  } else if (s.nature === "practical") {
    natureDesc = `bloco imersivo de ${minutes}m para alcançar estado de fluxo`;
  }

  return `${weight}x no ciclo por aliar ${diff} e ${relevance}; ${natureDesc}.`;
}

export function buildDynamicIntensiveTriggers(
  subjects: ArchitectSubjectRecommendation[],
  phase: string,
): IntensiveTriggerRecommendation[] {
  const triggers: IntensiveTriggerRecommendation[] = [];
  const prioritized = [...subjects].sort((a, b) => b.weight - a.weight);

  for (const s of prioritized) {
    if (s.weight >= 2 || s.nature === "practical") {
      const condition =
        s.nature === "practical"
          ? "Acionar para sessões contínuas de prática intensa ou projeto sem fragmentar o ciclo regular."
          : s.nature === "mixed"
            ? "Acionar ao travar na transição entre teoria e prática ou para aprofundamento pontual."
            : phase === "reta_final_revisao"
              ? "Acionar para revisão concentrada ao notar baixa retenção nos flashcards."
              : "Acionar ao notar baixa retenção nas revisões ou travar em tópico conceitual denso.";

      triggers.push({
        subject_name: s.name,
        condition,
        recommended_sprint_minutes:
          s.nature === "practical" ? 60 : s.nature === "mixed" ? 45 : 40,
      });
    }
  }

  if (triggers.length === 0 && subjects[0]) {
    triggers.push({
      subject_name: subjects[0].name,
      condition: "Acionar para destravamento pontual quando algum tópico exigir imersão extra.",
      recommended_sprint_minutes: 40,
    });
  }

  return triggers.slice(0, 3);
}

function checkHiatusRisks(subjects: ArchitectSubjectRecommendation[]): string | null {
  const risky = subjects.filter((s) => s.allowed_days && s.allowed_days.length === 1);
  if (risky.length > 0) {
    const names = risky.map((r) => r.name).join(", ");
    return `Atenção: A(s) disciplina(s) ${names} está(ão) restrita(s) a apenas 1 dia por semana. Em caso de imprevisto, o hiato sem contato pode chegar a 14 dias, acelerando o esquecimento.`;
  }
  return null;
}

function createEmptyResponse(): CycleArchitectResponsePayload {
  return {
    strategy_summary: {
      strategy_name: "Ciclo Padrão Equilibrado",
      total_cycle_minutes: 0,
      estimated_weekly_rounds: 0,
      daily_entropy_target: 3,
      average_block_minutes: 30,
    },
    subjects: [],
    cycle_health: {
      is_mathematically_healthy: true,
      max_share_percent: 0,
      adjacency_risk: false,
      warning_message: null,
    },
    intensive_triggers: [],
    pedagogical_guidance: {
      headline: "Cadastre suas disciplinas para que o Arquiteto elabore o ciclo ideal.",
      strengths: "O FocoHub ajusta pesos e durações automaticamente.",
      key_advice: "Adicione as disciplinas e indique seu nível de dificuldade.",
      caution_warning: null,
    },
  };
}

/**
 * Validador e Sanitizador Estrito da Resposta de IA
 *
 * Corrige discrepâncias de JSON e alucinações de valores, garantindo
 * conformidade com a arquitetura do FocoHub antes de enviar ao cliente.
 */
export function sanitizeAndAuditArchitectPayload(
  raw: unknown,
  fallbackInput: CycleArchitectRequestPayload,
): CycleArchitectResponsePayload {
  if (!raw || typeof raw !== "object") {
    return calculateHeuristicCycleArchitecture(fallbackInput);
  }

  const r = raw as Record<string, unknown>;
  const fallback = calculateHeuristicCycleArchitecture(fallbackInput);

  const rawSubjects = Array.isArray(r.subjects)
    ? r.subjects
    : Array.isArray(r.disciplinas)
      ? r.disciplinas
      : [];
  if (rawSubjects.length === 0) {
    return fallback;
  }

  const sanitizedSubjects: ArchitectSubjectRecommendation[] = rawSubjects.map(
    (item, idx) => {
      const itemId = typeof item.id === "string" ? item.id : undefined;
      const itemName = typeof item.name === "string" ? item.name.trim() : "";
      const matchFallback =
        fallbackInput.subjects.find(
          (f) =>
            (itemId && f.id === itemId) ||
            (itemName && f.name.trim().toLowerCase() === itemName.toLowerCase()),
        ) ?? fallbackInput.subjects[idx];
      const name = itemName || matchFallback?.name || `Matéria ${idx + 1}`;

      const rawWeight = Number(item.weight);
      const weight =
        Number.isFinite(rawWeight) && rawWeight >= 1 && rawWeight <= 4
          ? Math.round(rawWeight)
          : matchFallback?.exam_weight && matchFallback.exam_weight >= 4
          ? 3
          : 2;

      const rawMin = Number(item.study_minutes);
      const study_minutes =
        Number.isFinite(rawMin) && rawMin >= 15 && rawMin <= 120
          ? Math.round(rawMin)
          : 30;

      const nature =
        item.nature === "conceptual" || item.nature === "practical" || item.nature === "mixed"
          ? item.nature
          : matchFallback?.nature || "conceptual";

      const allowed_days = Array.isArray(item.allowed_days)
        ? item.allowed_days.filter((d: unknown): d is number => typeof d === "number" && d >= 0 && d <= 6)
        : matchFallback?.study_days ?? null;

      const reason =
        typeof item.pedagogical_reason === "string" && item.pedagogical_reason.trim().length > 0
          ? item.pedagogical_reason.trim()
          : `Ponderação calibrada para ${weight}x com blocos de ${study_minutes} min.`;

      return {
        id: typeof item.id === "string" ? item.id : matchFallback?.id,
        name,
        weight,
        study_minutes,
        nature,
        allowed_days: allowed_days && allowed_days.length > 0 && allowed_days.length < 7 ? allowed_days : null,
        pedagogical_reason: reason,
      };
    },
  );

  // Aplica balanceamento Pigeonhole determinístico
  const balanced = enforcePigeonholeBalance(sanitizedSubjects);

  const health = analyzeCycleHealth(
    balanced.map((s) => ({
      id: s.id || s.name,
      name: s.name,
      weight: s.weight,
      active: true,
      is_free: false,
    })),
  );

  const totalCycleMinutes = balanced.reduce(
    (acc, s) => acc + s.weight * s.study_minutes,
    0,
  );
  const totalSlots = balanced.reduce((acc, s) => acc + s.weight, 0);

  const totalWeeklyMinutes = fallbackInput.daily_budgets.reduce(
    (acc, b) => acc + Math.max(0, b.availableMinutes),
    0,
  );
  const estimatedWeeklyRounds =
    totalCycleMinutes > 0 && totalWeeklyMinutes > 0
      ? Number((totalWeeklyMinutes / totalCycleMinutes).toFixed(1))
      : fallback.strategy_summary.estimated_weekly_rounds;

  const rawGuidance = r.pedagogical_guidance as Record<string, unknown> | undefined;

  return {
    strategy_summary: {
      strategy_name:
        typeof (r.strategy_summary as any)?.strategy_name === "string"
          ? (r.strategy_summary as any).strategy_name
          : fallback.strategy_summary.strategy_name,
      total_cycle_minutes: totalCycleMinutes,
      estimated_weekly_rounds: Math.max(0.5, estimatedWeeklyRounds),
      daily_entropy_target: fallback.strategy_summary.daily_entropy_target,
      average_block_minutes:
        totalSlots > 0 ? Math.round(totalCycleMinutes / totalSlots) : 30,
    },
    subjects: balanced,
    cycle_health: {
      is_mathematically_healthy: health.isHealthy,
      max_share_percent: health.metrics.maxSharePercent,
      adjacency_risk: health.issueType === "adjacency_risk",
      warning_message: health.message ?? null,
    },
    intensive_triggers:
      Array.isArray(r.intensive_triggers) && r.intensive_triggers.length > 0
        ? (r.intensive_triggers as IntensiveTriggerRecommendation[]).map((t) => ({
            subject_name: String(t.subject_name || "Geral"),
            condition: String(t.condition || "Sprint pontual"),
            recommended_sprint_minutes: Number(t.recommended_sprint_minutes) || 40,
          }))
        : fallback.intensive_triggers,
    pedagogical_guidance: {
      headline:
        typeof rawGuidance?.headline === "string"
          ? rawGuidance.headline
          : fallback.pedagogical_guidance.headline,
      strengths:
        typeof rawGuidance?.strengths === "string"
          ? rawGuidance.strengths
          : fallback.pedagogical_guidance.strengths,
      key_advice:
        typeof rawGuidance?.key_advice === "string"
          ? rawGuidance.key_advice
          : fallback.pedagogical_guidance.key_advice,
      caution_warning:
        checkHiatusRisks(balanced) ||
        (typeof rawGuidance?.caution_warning === "string" ? rawGuidance.caution_warning : null) ||
        health.message ||
        null,
    },
  };
}

/**
 * Ordena a lista de disciplinas alternando suas naturezas cognitivas
 * (Prática ↔ Conceitual ↔ Mista) para minimizar interferência de memória
 * e fadiga mental específica de blocos semelhantes em sequência.
 */
export function orderSubjectsByCognitiveInterleaving<
  T extends { nature?: string; weight?: number },
>(subjects: T[]): T[] {
  if (subjects.length <= 2) return [...subjects];

  const buckets = new Map<string, T[]>();
  for (const s of subjects) {
    const key =
      s.nature === "practical" || s.nature === "conceptual" || s.nature === "mixed"
        ? s.nature
        : "conceptual";
    const list = buckets.get(key) ?? [];
    list.push(s);
    buckets.set(key, list);
  }

  for (const [, list] of buckets) {
    list.sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1));
  }

  const ordered: T[] = [];
  let lastNature: string | null = null;

  while (ordered.length < subjects.length) {
    let chosenKey: string | null = null;
    let bestCount = -1;

    for (const [key, list] of buckets) {
      if (list.length === 0) continue;
      if (key !== lastNature && list.length > bestCount) {
        bestCount = list.length;
        chosenKey = key;
      }
    }

    if (!chosenKey) {
      for (const [key, list] of buckets) {
        if (list.length > bestCount) {
          bestCount = list.length;
          chosenKey = key;
        }
      }
    }

    if (!chosenKey) break;
    const nextItem = buckets.get(chosenKey)?.shift();
    if (nextItem) {
      ordered.push(nextItem);
      lastNature = chosenKey;
    }
  }

  return ordered;
}

/**
 * Gera descrição e alerta cognitivo instantâneo quando o usuário altera peso ou minutos na prévia.
 */
export function describeLiveSubjectEdit(
  sub: ArchitectSubjectRecommendation,
  original?: ArchitectSubjectRecommendation,
): { reason: string; tip: string | null } {
  const isEdited =
    !original ||
    original.weight !== sub.weight ||
    original.study_minutes !== sub.study_minutes;

  let tip: string | null = null;
  if (sub.nature === "conceptual" && sub.study_minutes > 40) {
    tip = "Acima de 40m em teoria densa pode saturar a memória de trabalho.";
  } else if (sub.nature === "practical" && sub.study_minutes < 35) {
    tip = "Abaixo de 35m em prática pode interromper o raciocínio antes do fluxo.";
  }

  if (!isEdited && original?.pedagogical_reason) {
    return { reason: original.pedagogical_reason, tip };
  }

  const natureLabel =
    sub.nature === "conceptual"
      ? `bloco teórico de ${sub.study_minutes}m`
      : sub.nature === "practical"
        ? `bloco prático de ${sub.study_minutes}m`
        : `bloco misto de ${sub.study_minutes}m`;

  const freqNote =
    sub.weight >= 3
      ? "alta presença no giro"
      : sub.weight === 2
        ? "presença reforçada no giro"
        : "manutenção regular no giro";

  return {
    reason: `Ajustado para ${sub.weight}x (${freqNote}) com ${natureLabel}.`,
    tip,
  };
}

/**
 * Avalia instantaneamente a saúde e o equilíbrio das edições antes de aprovar o ciclo.
 * Mantém tom positivo, encorajador e realista.
 */
export function evaluateCycleVerdict(
  subjects: ArchitectSubjectRecommendation[],
  weeklyMinutes: number,
): CycleVerdictResult {
  if (subjects.length === 0) {
    return {
      tone: "warning",
      headline: "Nenhuma matéria no ciclo",
      verdict: "Adicione ao menos uma matéria para poder aplicar o ciclo.",
      suggestion: null,
      source: "heuristic",
    };
  }

  const totalSlots = subjects.reduce((acc, s) => acc + Math.max(1, s.weight), 0);
  const totalCycleMinutes = subjects.reduce(
    (acc, s) => acc + Math.max(1, s.weight) * Math.max(1, s.study_minutes),
    0,
  );

  const health = analyzeCycleHealth(
    subjects.map((s) => ({
      id: s.id || s.name,
      name: s.name,
      weight: s.weight,
      active: true,
      is_free: false,
    })),
  );

  let dominantTimeSubject = subjects[0];
  let maxTimeMinutes = 0;
  for (const s of subjects) {
    const t = Math.max(1, s.weight) * Math.max(1, s.study_minutes);
    if (t > maxTimeMinutes) {
      maxTimeMinutes = t;
      dominantTimeSubject = s;
    }
  }
  const maxTimeSharePercent =
    totalCycleMinutes > 0 ? Math.round((maxTimeMinutes / totalCycleMinutes) * 100) : 0;

  const weeklyRounds =
    totalCycleMinutes > 0 && weeklyMinutes > 0
      ? Number((weeklyMinutes / totalCycleMinutes).toFixed(1))
      : 1.5;

  const conceptualHeavy = subjects.filter(
    (s) => s.nature === "conceptual" && s.study_minutes > 45,
  );
  const practicalShort = subjects.filter(
    (s) => s.nature === "practical" && s.study_minutes < 35,
  );

  // Caso 1: Desequilíbrio estrutural de slots (>50% ou monopólio detectado pelo Pigeonhole)
  if (!health.isHealthy && subjects.length > 1) {
    const domName = health.dominantSubject?.name || dominantTimeSubject.name;
    return {
      tone: "warning",
      headline: `Atenção: ${domName} está dominando o ciclo`,
      verdict: `Você deu bastante prioridade para ${domName} (${health.metrics.maxSharePercent}% dos blocos), o que é ótimo se for sua urgência, mas acima de 50% o ciclo não consegue intercalar sem repetir a mesma matéria seguida.`,
      suggestion: `Reduza 1x de ${domName} ou aumente 1x em outras duas matérias para restaurar a alternância saudável.`,
      source: "heuristic",
    };
  }

  // Caso 2: Slots passaram, mas em TEMPO REAL uma matéria concentra >= 42% da carga horária (com 3+ matérias)
  if (subjects.length >= 3 && maxTimeSharePercent >= 42) {
    return {
      tone: "caution",
      headline: `Foco forte em ${dominantTimeSubject.name} (${maxTimeSharePercent}% do tempo)`,
      verdict: `O ciclo continua válido e bem intercalado nos blocos, mas pela combinação de peso e minutos ${dominantTimeSubject.name} consome ${maxTimeSharePercent}% das horas da volta.`,
      suggestion: `Se essa concentração é intencional para sua prioridade atual, pode aplicar tranquilamente; senão, reduza um pouco o peso ou duração dela.`,
      source: "heuristic",
    };
  }

  // Caso 3: Volta muito longa para o orçamento semanal (< 0.8 voltas/semana)
  if (weeklyRounds < 0.8) {
    return {
      tone: "caution",
      headline: `Volta longa (~${weeklyRounds} voltas por semana)`,
      verdict: `Com o volume atual (${Math.floor(totalCycleMinutes / 60)}h ${totalCycleMinutes % 60}m na volta), você leva mais de 9 dias para fechar uma rodada — matérias de peso 1x podem ficar com intervalo longo de esquecimento.`,
      suggestion: `Tente reduzir alguns pesos ou baixar blocos de 50m para 40m para o ciclo girar mais rápido.`,
      source: "heuristic",
    };
  }

  // Caso 4: Alerta suave de ergonomia cognitiva
  if (conceptualHeavy.length > 0 || practicalShort.length > 0) {
    const parts: string[] = [];
    if (conceptualHeavy.length > 0) {
      parts.push(
        `${conceptualHeavy.map((s) => s.name).join(", ")} (teórica com mais de 45m pode cansar a memória de trabalho)`,
      );
    }
    if (practicalShort.length > 0) {
      parts.push(
        `${practicalShort.map((s) => s.name).join(", ")} (prática abaixo de 35m pode cortar o estado de fluxo)`,
      );
    }
    return {
      tone: "caution",
      headline: "Ciclo equilibrado com pequeno ajuste ergonômico possível",
      verdict: `A distribuição de pesos está saudável (~${weeklyRounds} voltas/semana). Apenas observe: ${parts.join("; ")}.`,
      suggestion: "Se esses tempos forem confortáveis no seu dia a dia, está pronto para aplicar!",
      source: "heuristic",
    };
  }

  // Caso 5: Tudo redondo!
  return {
    tone: "balanced",
    headline: "Ciclo muito bem equilibrado",
    verdict: `Excelente combinação! Os ${totalSlots} blocos mantêm alternância limpa, carga sustentável (~${weeklyRounds} voltas/semana) e tempos compatíveis com a natureza de cada matéria.`,
    suggestion: null,
    source: "heuristic",
  };
}
