import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  callAIUniversal,
  checkUserQuota,
  getEffectiveAIConfig,
  recordAIUsage,
} from "@/lib/ai/client";
import { isAIVariationMode } from "@/lib/revisao/types";
import type { AIVariationMode, QuestaoCaderno } from "@/lib/revisao/types";
import {
  gerarVariacaoQuestao,
  type VariationAIDeps,
} from "@/lib/revisao/question-variation";

/* ------------------------------------------------------------------ */
/*  POST /api/revisao/gerar-variacao                                   */
/*  Gera a instância de treino de uma questão-alvo conforme o          */
/*  `ai_variation_mode` (permutação local, semântica via IA ou         */
/*  híbrido). Body: { questao_id } | { questao } (+ mode opcional).     */
/* ------------------------------------------------------------------ */

const MAX_ENUNCIADO_INLINE = 6000;

type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

/** Type guard programático (sem Zod — padrão do projeto). */
function isQuestaoInline(value: unknown): value is Record<string, unknown> {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as Record<string, unknown>).id === "string" &&
    typeof (value as Record<string, unknown>).user_id === "string" &&
    typeof (value as Record<string, unknown>).enunciado_texto === "string"
  );
}

/**
 * Normaliza uma linha vinda do banco/cliente: garante
 * is_exam_target/ai_variation_mode com defaults seguros mesmo quando a
 * migração (migrate-questoes-exam-target.sql) ainda não foi aplicada —
 * mesmo comportamento de normalizeQuestaoCaderno em revisao-store.ts.
 */
function normalizarQuestao(row: Record<string, unknown>): QuestaoCaderno {
  return {
    id: String(row.id ?? ""),
    user_id: String(row.user_id ?? ""),
    codigo_questao:
      typeof row.codigo_questao === "string" ? row.codigo_questao : "",
    link_questao:
      typeof row.link_questao === "string" ? row.link_questao : "",
    link_video: typeof row.link_video === "string" ? row.link_video : "",
    enunciado_texto:
      typeof row.enunciado_texto === "string" ? row.enunciado_texto : "",
    banca: typeof row.banca === "string" ? row.banca : "",
    disciplina: typeof row.disciplina === "string" ? row.disciplina : "",
    assunto: typeof row.assunto === "string" ? row.assunto : "",
    status_resultado:
      row.status_resultado === "chute" || row.status_resultado === "pegadinha"
        ? row.status_resultado
        : "erro",
    causa_erro:
      row.causa_erro === "atencao" || row.causa_erro === "interpretacao"
        ? row.causa_erro
        : "teoria",
    aprendizado_chave:
      typeof row.aprendizado_chave === "string" ? row.aprendizado_chave : "",
    is_exam_target: row.is_exam_target === true,
    ai_variation_mode: isAIVariationMode(row.ai_variation_mode)
      ? row.ai_variation_mode
      : "none",
    created_at:
      typeof row.created_at === "string"
        ? row.created_at
        : new Date().toISOString(),
  };
}

/** Carrega a questão do banco (ownership via user_id; soft-delete opcional). */
async function carregarQuestao(
  supabase: SupabaseServer,
  questaoId: string,
  userId: string,
): Promise<QuestaoCaderno | null> {
  const montarQuery = () =>
    supabase
      .from("questoes_caderno")
      .select("*")
      .eq("id", questaoId)
      .eq("user_id", userId);

  // Soft-delete quando a coluna existe (padrão de resiliência do revisao-store)
  let res = await montarQuery().is("deleted_at", null).maybeSingle();
  if (res.error && (res.error.code === "PGRST204" || res.error.code === "42703")) {
    res = await montarQuery().maybeSingle();
  }
  if (res.error) {
    console.warn("[gerar-variacao] falha ao carregar questão:", res.error.message);
    return null;
  }
  if (!res.data) return null;
  return normalizarQuestao(res.data as Record<string, unknown>);
}

export async function POST(request: Request) {
  // 1. Auth check
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();

  if (!authData.user) {
    return NextResponse.json({ error: "Sessão inválida." }, { status: 401 });
  }

  const userId = authData.user.id;

  // 2. Admin / Master check
  const { data: isMaster } = await supabase.rpc(
    "current_user_is_access_admin",
  );

  // 3. Parse body (validação programática, sem Zod)
  const body = (await request.json().catch(() => null)) as {
    questao_id?: unknown;
    questao?: unknown;
    mode?: unknown;
  } | null;

  const questaoId =
    typeof body?.questao_id === "string" ? body.questao_id.trim() : "";

  // questao_id tem prioridade (fonte autoritativa server-side);
  // a questão inline serve para instâncias ainda não persistidas.
  let questao: QuestaoCaderno | null = null;
  if (questaoId) {
    questao = await carregarQuestao(supabase, questaoId, userId);
    if (!questao) {
      return NextResponse.json(
        { error: "Questão não encontrada para este usuário." },
        { status: 404 },
      );
    }
  } else if (isQuestaoInline(body?.questao)) {
    const inline = normalizarQuestao(body.questao);
    if (inline.user_id !== userId) {
      return NextResponse.json(
        { error: "Questão não pertence ao usuário autenticado." },
        { status: 403 },
      );
    }
    questao = inline;
  } else {
    return NextResponse.json(
      { error: "Informe questao_id ou questão para gerar a variação." },
      { status: 400 },
    );
  }

  if (!questao.enunciado_texto.trim()) {
    return NextResponse.json(
      { error: "A questão não possui enunciado para gerar variação." },
      { status: 400 },
    );
  }
  if (questao.enunciado_texto.length > MAX_ENUNCIADO_INLINE) {
    return NextResponse.json(
      {
        error: `O enunciado ultrapassa o limite de ${MAX_ENUNCIADO_INLINE} caracteres.`,
      },
      { status: 400 },
    );
  }

  // 4. Modo efetivo: override validado ou o modo salvo na questão
  const modeEfetivo: AIVariationMode = isAIVariationMode(body?.mode)
    ? body.mode
    : questao.ai_variation_mode;

  // 5. Config de IA + quota (somente modos que consomem IA —
  //    'none'/'permutation' são 100% locais e não gastam quota)
  let aiConfig: Awaited<ReturnType<typeof getEffectiveAIConfig>> | null = null;
  let quota: Awaited<ReturnType<typeof checkUserQuota>> | null = null;
  let deps: VariationAIDeps | null = null;
  let motivoSemIA = "";

  if (modeEfetivo === "semantic" || modeEfetivo === "hybrid") {
    aiConfig = await getEffectiveAIConfig(supabase, Boolean(isMaster));

    if (!aiConfig.isConfigured) {
      motivoSemIA = "IA não configurada no sistema";
    } else {
      quota = await checkUserQuota(
        supabase,
        userId,
        aiConfig.dailyLimit,
        aiConfig.limitEnabled,
        Boolean(isMaster),
      );
      if (!quota.allowed) {
        motivoSemIA = `limite diário de ${aiConfig.dailyLimit} gerações de IA atingido`;
      } else {
        // const local: o narrowing de tipo não atravessa closures
        const cfg = aiConfig;
        deps = {
          callAI: (options) => callAIUniversal(cfg, options),
          customPrompt: cfg.customPrompt,
        };
      }
    }
  }

  // 6. Gera a instância (fallback interno: IA falhou → permutação local)
  const variation = await gerarVariacaoQuestao(questao, deps, {
    mode: modeEfetivo,
  });

  // Anota o motivo do bloqueio quando houve degradação
  if (motivoSemIA) {
    variation.fallback_reason = `${variation.fallback_reason} (${motivoSemIA})`.trim();
  }

  // 7. Registro de consumo (conta as tentativas falhas também — honesto
  //    com a quota; permutação local não registra nada)
  if (variation.tokens_used > 0) {
    await recordAIUsage(
      supabase,
      userId,
      variation.ai_used ? 1 : 0,
      variation.tokens_used,
    );
  }

  // 8. Resposta
  const remaining =
    quota && quota.allowed
      ? Math.max(
          0,
          (quota.remaining ?? 0) - (variation.tokens_used > 0 ? 1 : 0),
        )
      : quota?.remaining ?? null;

  return NextResponse.json({
    success: true,
    variation,
    remaining,
    limitEnabled: aiConfig ? aiConfig.limitEnabled && !isMaster : false,
    dailyLimit: aiConfig?.dailyLimit ?? null,
    provider: aiConfig?.provider ?? null,
    model: aiConfig?.model ?? null,
  });
}
