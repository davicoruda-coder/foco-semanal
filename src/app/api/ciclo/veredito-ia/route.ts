import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  checkUserQuota,
  callAIUniversal,
  getEffectiveAIConfig,
  recordAIUsage,
} from "@/lib/ai/client";
import { extractJsonObject } from "@/lib/ai/json";
import { evaluateCycleVerdict } from "@/lib/cycle-architect-calc";
import { analyzeCycleHealth } from "@/lib/cycle-health";
import type {
  CycleVerdictRequestPayload,
  CycleVerdictResult,
  CycleVerdictTone,
} from "@/lib/cycle-architect-types";

const VERDICT_SYSTEM_PROMPT = `Você é o mentor pedagógico do FocoHub (psicologia cognitiva e neurociência da aprendizagem).
O estudante acabou de editar manualmente os pesos (1x a 4x) e durações (minutos) sugeridos para o seu Ciclo de Estudos contínuo e pediu seu veredito final antes de salvar.

DIRETRIZES DE TOM E ANÁLISE:
1. POSITIVO, MAS REALISTA:
   - Valorize a autonomia do estudante e reconheça quando uma priorização faz sentido.
   - Porém, NÃO elogie um ciclo claramente desequilibrado. Se aumentar muito o peso de uma ou mais matérias comprometer a intercalação (>50% dos blocos ou >42% das horas totais), ou deixar a volta longa demais (<0.8 voltas/semana), ou alongar demais blocos teóricos (>45m) / encurtar demais práticos (<35m), aponte isso de forma clara, respeitosa e construtiva.
2. LINGUAGEM UNIVERSAL:
   - Não presuma área (não use termos como "edital", "concurso", "código" ou "simulado"). Sirva igualmente a idiomas, programação, faculdade, certificações ou estudos livres.
3. CONCISÃO:
   - Retorne EXCLUSIVAMENTE um JSON válido com a estrutura:
{
  "tone": "balanced" | "caution" | "warning",
  "headline": "Frase curta de resumo (máx 70 caracteres)",
  "verdict": "Análise realista e construtiva em 2 a 3 frases curtas sobre o equilíbrio final das mudanças.",
  "suggestion": "Uma sugestão prática pontual ou null se tudo estiver bem equilibrado"
}`;

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user) {
    return NextResponse.json(
      { error: "Sessão inválida ou não autenticada." },
      { status: 401 },
    );
  }
  const userId = authData.user.id;

  const body = (await request.json().catch(() => null)) as CycleVerdictRequestPayload | null;
  if (!body || !Array.isArray(body.edited_subjects) || body.edited_subjects.length === 0) {
    return NextResponse.json(
      { error: "Informe as matérias editadas para análise." },
      { status: 400 },
    );
  }

  const weeklyMinutes = Math.max(0, Number(body.weekly_minutes) || 0);
  const heuristicVerdict = evaluateCycleVerdict(body.edited_subjects, weeklyMinutes);

  const { data: isMaster } = await supabase.rpc("current_user_is_access_admin");
  const aiConfig = await getEffectiveAIConfig(supabase, Boolean(isMaster));

  if (!aiConfig.isConfigured) {
    return NextResponse.json({
      success: true,
      verdict: { ...heuristicVerdict, source: "heuristic" },
    });
  }

  const quota = await checkUserQuota(
    supabase,
    userId,
    aiConfig.dailyLimit,
    aiConfig.limitEnabled,
    Boolean(isMaster),
  );

  if (!quota.allowed) {
    return NextResponse.json({
      success: true,
      verdict: { ...heuristicVerdict, source: "heuristic" },
      notice: "Limite diário de IA atingido; exibido o veredito científico determinístico.",
    });
  }

  const totalSlots = body.edited_subjects.reduce((acc, s) => acc + Math.max(1, s.weight), 0);
  const totalCycleMinutes = body.edited_subjects.reduce(
    (acc, s) => acc + Math.max(1, s.weight) * Math.max(1, s.study_minutes),
    0,
  );
  const weeklyRounds =
    totalCycleMinutes > 0 && weeklyMinutes > 0
      ? Number((weeklyMinutes / totalCycleMinutes).toFixed(1))
      : 1.5;

  const health = analyzeCycleHealth(
    body.edited_subjects.map((s) => ({
      id: s.id || s.name,
      name: s.name,
      weight: s.weight,
      active: true,
      is_free: false,
    })),
  );

  const initialByName = new Map(
    (body.initial_subjects || []).map((s) => [s.name.trim().toLowerCase(), s]),
  );

  const diffSummary = body.edited_subjects
    .map((s) => {
      const orig = initialByName.get(s.name.trim().toLowerCase());
      const timeShare =
        totalCycleMinutes > 0
          ? Math.round(((s.weight * s.study_minutes) / totalCycleMinutes) * 100)
          : 0;
      const changed =
        orig && (orig.weight !== s.weight || orig.study_minutes !== s.study_minutes)
          ? ` (antes: ${orig.weight}x / ${orig.study_minutes}m)`
          : " (sem alteração)";
      return `- ${s.name} [${s.nature}]: ${s.weight}x de ${s.study_minutes}m = ${s.weight * s.study_minutes}m/volta (${timeShare}% do tempo)${changed}`;
    })
    .join("\n");

  const userPrompt = `DADOS DO CICLO EDITADO:
- Fase de estudos: ${body.study_phase}
- Tempo semanal disponível: ${(weeklyMinutes / 60).toFixed(1)}h
- Total da volta: ${Math.floor(totalCycleMinutes / 60)}h ${totalCycleMinutes % 60}m em ${totalSlots} blocos (~${weeklyRounds} voltas/semana)
- Saúde matemática dos slots: ${health.isHealthy ? "Equilibrado" : `Desequilibrado (${health.message})`}

MATÉRIAS E ALTERAÇÕES FEITAS PELO USUÁRIO:
${diffSummary}

Dê agora o veredito final em JSON.`;

  try {
    const aiResponse = await callAIUniversal(aiConfig, {
      messages: [
        { role: "system", content: VERDICT_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
      responseFormat: "json_object",
      maxTokens: 2048,
    });

    const parsed =
      typeof aiResponse.content === "string"
        ? extractJsonObject(aiResponse.content)
        : null;

    if (
      parsed &&
      typeof parsed.headline === "string" &&
      parsed.headline.trim() &&
      typeof parsed.verdict === "string" &&
      parsed.verdict.trim()
    ) {
      const rawTone = parsed.tone;
      const tone: CycleVerdictTone =
        rawTone === "balanced" || rawTone === "caution" || rawTone === "warning"
          ? rawTone
          : heuristicVerdict.tone;

      const finalTone: CycleVerdictTone =
        !health.isHealthy && tone === "balanced" ? "warning" : tone;

      const result: CycleVerdictResult = {
        tone: finalTone,
        headline: parsed.headline.trim(),
        verdict: parsed.verdict.trim(),
        suggestion:
          typeof parsed.suggestion === "string" && parsed.suggestion.trim()
            ? parsed.suggestion.trim()
            : null,
        source: "ai",
      };

      await recordAIUsage(supabase, userId, 1, aiResponse.tokensUsed);

      return NextResponse.json({
        success: true,
        verdict: result,
      });
    }

    return NextResponse.json({
      success: true,
      verdict: { ...heuristicVerdict, source: "heuristic" },
    });
  } catch (err) {
    console.warn("[veredito-ia] fallback para heurística:", err);
    return NextResponse.json({
      success: true,
      verdict: { ...heuristicVerdict, source: "heuristic" },
    });
  }
}
