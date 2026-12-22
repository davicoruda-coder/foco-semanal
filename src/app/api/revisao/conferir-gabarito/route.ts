import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  callAIUniversal,
  checkUserQuota,
  getEffectiveAIConfig,
  recordAIUsage,
} from "@/lib/ai/client";
import { extractJsonObject } from "@/lib/ai/json";
import { parseQuestaoTexto } from "@/lib/revisao/question-variation";

/* ------------------------------------------------------------------ */
/*  POST /api/revisao/conferir-gabarito                                */
/*  Segunda opinião de IA para o gabarito da Questão-Alvo: resolve a   */
/*  questão com rigor e devolve a letra correta + explicação curta.    */
/*  Body: { enunciado } — texto atual da questão, já com alternativas  */
/*  e, se houver, a linha "Gabarito: X".                               */
/*                                                                     */
/*  Anti-ancoragem: a IA resolve SEM ver a linha de gabarito do texto  */
/*  (questão reconstruída a partir do parser local, sem a seção de    */
/*  gabarito/comentário) — caso contrário o modelo tenderia a apenas  */
/*  concordar com a resposta impressa. `confere` é calculado no       */
/*  servidor pela comparação determinística entre a letra sugerida    */
/*  pela IA e o gabarito atual parseado do texto.                      */
/* ------------------------------------------------------------------ */

/** Mesmo teto inline do enunciado usado no gerar-variacao. */
const MAX_ENUNCIADO = 6000;
/** Justificativa curta (2 a 4 linhas) — teto de segurança. */
const MAX_EXPLICACAO = 600;

const LETRAS: readonly string[] = ["A", "B", "C", "D", "E", "F"];

const SYSTEM_PROMPT = `Você é um resolvedor sênior de questões de provas e concursos, com rigor de banca examinadora. O aluno enviará o texto de uma questão (enunciado e alternativas) e você deve resolvê-la com cuidado.

REGRAS INEGOCIÁVEIS:
1. RESOLVA DE VERDADE: raciocine passo a passo antes de responder. Em exatas, refaça os cálculos conferindo valores, símbolos e unidades; em direito/interpretação, fundamente no texto da questão ou no dispositivo/teoria canônica da disciplina.
2. GABARITO: informe em "gabarito_ia" a letra da alternativa correta (A–E). Para itens Certo/Errado, use "C" para Certo e "E" para Errado. Se, mesmo após análise cuidadosa, nenhuma alternativa for inequivocamente correta (questão mal formulada, alternativas ambíguas ou texto incompleto), use null — NUNCA chute.
3. EXPLICAÇÃO: justificativa curta e direta (2 a 4 linhas) do porquê a resposta correta é a única correta. Se houver cálculo, mostre o essencial; use LaTeX ($...$) para expressões matemáticas quando ajudar a clareza.
4. NADA INVENTADO: baseie-se apenas no conteúdo da questão e em conhecimento canônico consolidado da disciplina.

FORMATO DE RESPOSTA — responda APENAS com JSON válido neste schema exato:
{
  "gabarito_ia": "B" ou null,
  "explicacao": "justificativa curta (2 a 4 linhas)"
}

- Use null (sem aspas) quando não der para determinar o gabarito.
- Sem markdown, sem cercas de código, sem texto fora do JSON.`;

/* ------------------------------------------------------------------ */
/*  Tipos e helpers                                                    */
/* ------------------------------------------------------------------ */

export interface ConferenciaGabarito {
  /** Letra correta segundo a IA (A–E; "C"/"E" para certo/errado). */
  gabarito_ia: string | null;
  /** true/false comparando com o gabarito atual do texto; null sem comparação possível. */
  confere: boolean | null;
  /** Letra do gabarito atual parseada do texto ("Gabarito: X"), se houver. */
  gabarito_atual: string | null;
  /** Justificativa curta da IA (LaTeX $...$ permitido). */
  explicacao: string;
}

/** Extrai a letra do gabarito atual conforme o formato da questão. */
function letraGabaritoAtual(enunciado: string): string | null {
  const estruturada = parseQuestaoTexto(enunciado, "");
  if (estruturada.formato === "multipla_escolha") {
    return estruturada.answerLetter;
  }
  // Certo/Errado: o parser guarda o valor de verdade em answerIndex
  // (0 = Certo, 1 = Errado) sem letra explícita
  if (estruturada.formato === "certo_errado") {
    if (estruturada.answerIndex === 0) return "C";
    if (estruturada.answerIndex === 1) return "E";
  }
  return null;
}

/**
 * Reconstrói a questão "limpa" para a IA: enunciado + alternativas com
 * letras, SEM a seção de gabarito/comentário do texto original — a IA
 * resolve de forma independente (anti-ancoragem) e o servidor faz a
 * comparação determinística depois.
 */
function montarQuestaoParaIA(enunciado: string): string {
  const estruturada = parseQuestaoTexto(enunciado, "");

  if (
    estruturada.formato === "multipla_escolha" &&
    estruturada.alternativas.length >= 2
  ) {
    const partes = [estruturada.enunciado, ""];
    estruturada.alternativas.forEach((alt, i) => {
      partes.push(`${LETRAS[i] ?? "?"}) ${alt}`);
    });
    return partes.join("\n").trim();
  }

  // Certo/Errado e abertas: enunciado já vem sem a seção de gabarito
  return estruturada.enunciado.trim();
}

/** Valida/normaliza a resposta da IA (programático, sem Zod — padrão do projeto). */
function parseConferenciaIA(
  raw: string,
): { gabarito_ia: string | null; explicacao: string } | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const gabaritoRaw =
    typeof obj.gabarito_ia === "string"
      ? obj.gabarito_ia.trim().toUpperCase()
      : "";
  const gabaritoIa = /^[A-E]$/.test(gabaritoRaw) ? gabaritoRaw : null;

  const explicacao =
    typeof obj.explicacao === "string"
      ? obj.explicacao.trim().slice(0, MAX_EXPLICACAO)
      : "";

  // Sem letra e sem justificativa não há conferência útil
  if (!gabaritoIa && !explicacao) return null;

  return { gabarito_ia: gabaritoIa, explicacao };
}

/* ------------------------------------------------------------------ */
/*  POST Handler                                                       */
/* ------------------------------------------------------------------ */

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

  // 3. IA Config (texto puro — visão não é necessária aqui)
  const aiConfig = await getEffectiveAIConfig(supabase, Boolean(isMaster));

  if (!aiConfig.isConfigured) {
    return NextResponse.json(
      {
        error:
          "IA não configurada no sistema. O Administrador Master precisa configurar a chave em Ajustes > Inteligência Artificial.",
      },
      { status: 503 },
    );
  }

  // 4. Parse body
  const body = (await request.json().catch(() => null)) as {
    enunciado?: unknown;
  } | null;

  const enunciado =
    typeof body?.enunciado === "string" ? body.enunciado.trim() : "";

  if (!enunciado) {
    return NextResponse.json(
      { error: "Cole a questão (enunciado e alternativas) antes de conferir o gabarito." },
      { status: 400 },
    );
  }
  if (enunciado.length > MAX_ENUNCIADO) {
    return NextResponse.json(
      {
        error: `O enunciado ultrapassa o limite de ${MAX_ENUNCIADO} caracteres.`,
      },
      { status: 400 },
    );
  }

  // 5. Parse local: gabarito atual + questão limpa (sem ancoragem)
  const gabaritoAtual = letraGabaritoAtual(enunciado);
  const questaoParaIA = montarQuestaoParaIA(enunciado);

  if (questaoParaIA.length < 20) {
    return NextResponse.json(
      {
        error:
          "A questão não possui enunciado/alternativas suficientes para conferência. Revise o texto colado.",
      },
      { status: 400 },
    );
  }

  // 6. Rate limiting
  const quota = await checkUserQuota(
    supabase,
    userId,
    aiConfig.dailyLimit,
    aiConfig.limitEnabled,
    Boolean(isMaster),
  );

  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: `Limite diário de uso atingido (${aiConfig.dailyLimit}/${aiConfig.dailyLimit} gerações por dia). Tente novamente amanhã.`,
      },
      { status: 429 },
    );
  }

  // 7. Chamada Universal de IA
  let aiResponseText = "";
  let tokensUsed = 0;

  try {
    const aiRes = await callAIUniversal(aiConfig, {
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        // Questão sem a linha de gabarito — resolução independente
        { role: "user", content: questaoParaIA },
      ],
      temperature: 0.1, // Resolução pede máxima determinação
      maxTokens: 1000, // Apenas letra + justificativa curta
      responseFormat: "json_object",
    });

    aiResponseText = aiRes.content;
    tokensUsed = aiRes.tokensUsed;
  } catch (err: unknown) {
    console.error("[conferir-gabarito] erro ao chamar IA:", err);
    const msg = err instanceof Error ? err.message : "erro de rede";
    return NextResponse.json(
      {
        error: `Falha na comunicação com o serviço de IA: ${msg}. Verifique o provedor e modelo em Ajustes.`,
      },
      { status: 502 },
    );
  }

  // 8. Registro de consumo — tokens usados contam mesmo se o parse falhar
  //    (honesto com a quota, mesmo comportamento do extrair-questao-print)
  if (tokensUsed > 0) {
    await recordAIUsage(supabase, userId, 0, tokensUsed);
  }

  // 9. Parse e validação da resposta
  const conferida = parseConferenciaIA(aiResponseText);
  if (!conferida) {
    console.warn(
      "[conferir-gabarito] resposta fora do schema:",
      aiResponseText.slice(0, 500),
    );
    return NextResponse.json(
      {
        error:
          "A IA não conseguiu conferir esta questão. Verifique se o texto está completo (enunciado e alternativas) e tente novamente.",
      },
      { status: 422 },
    );
  }

  // 10. Comparação determinística com o gabarito atual do texto
  const conferencia: ConferenciaGabarito = {
    gabarito_ia: conferida.gabarito_ia,
    confere:
      conferida.gabarito_ia && gabaritoAtual
        ? conferida.gabarito_ia === gabaritoAtual
        : null,
    gabarito_atual: gabaritoAtual,
    explicacao: conferida.explicacao,
  };

  // 11. Retornar resposta
  const remaining =
    quota.remaining !== null ? Math.max(0, quota.remaining - 1) : null;

  return NextResponse.json({
    ok: true,
    conferencia,
    remaining,
    limitEnabled: aiConfig.limitEnabled && !isMaster,
    dailyLimit: aiConfig.dailyLimit,
    provider: aiConfig.provider,
    model: aiConfig.model,
  });
}
