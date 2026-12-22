import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  callAIUniversal,
  checkUserQuota,
  getEffectiveAIConfig,
  recordAIUsage,
} from "@/lib/ai/client";
import { extractJsonObject } from "@/lib/ai/json";
import { AI_PROVIDERS } from "@/lib/ai/providers";
import type { AIMessage } from "@/lib/ai/types";

/* ------------------------------------------------------------------ */
/*  POST /api/revisao/extrair-questao-print                            */
/*  Lê um print/foto de questão com o modelo de IA com visão e         */
/*  devolve o texto estruturado para o modal "Nova Questão-Alvo":     */
/*  enunciado com alternativas + LaTeX, gabarito sugerido (somente     */
/*  se marcado na imagem), assunto e observações de legibilidade.      */
/*  Body: { imagem: dataURL | base64 } — mesmo padrão do tira-dúvidas. */
/* ------------------------------------------------------------------ */

/** Tamanho máximo de imagem base64: ~4MB (encoded) — igual ao tira-dúvidas. */
const MAX_IMAGE_SIZE = 4 * 1024 * 1024;
/** Base64 mínimo plausível para uma imagem real (rejeita payloads vazios). */
const MIN_IMAGE_BASE64 = 256;
/** Teto de segurança do enunciado extraído (client corta no campo de 5000). */
const MAX_ENUNCIADO_EXTRAIDO = 6000;
const MAX_ASSUNTO = 60;
const MAX_OBSERVACAO = 200;

const SYSTEM_PROMPT = `Você é um transcritor especialista de questões de provas e concursos. O aluno enviará um print/foto de uma questão e você deve transcrever o conteúdo EXATAMENTE como aparece na imagem — sem corrigir, resumir, interpretar ou resolver.

REGRAS INEGOCIÁVEIS:
1. FIDELIDADE TOTAL: copie o texto integral e literal da questão (enunciado e alternativas). Não reescreva, não corte trechos, não complete informações ausentes, não traduza.
2. ALTERNATIVAS: inclua TODAS as alternativas visíveis, cada uma em sua própria linha, no formato "A) texto", "B) texto", "C) texto"… na ordem em que aparecem na imagem. Em itens Certo/Errado sem alternativas listadas, transcreva apenas o enunciado.
3. FÓRMULAS MATEMÁTICAS: transcreva expressões matemáticas em LaTeX — inline entre $...$ e blocos entre $$...$$ — preservando fielmente números, símbolos, expoentes e unidades. Texto comum não usa LaTeX.
4. GABARITO: preencha "gabarito_sugerido" SOMENTE se a alternativa correta estiver claramente marcada/destacada na própria imagem (círculo, X, check, negrito colorido, sublinhado ou um "Resposta: X" impresso). Nesse caso informe APENAS a letra (A–E; para itens Certo/Errado marcados, use "C" para Certo e "E" para Errado). Sem marcação visível → null. NUNCA resolva a questão para deduzir o gabarito.
5. ASSUNTO: "assunto_sugerido" com o tópico curto da questão (2 a 5 palavras, ex.: "Derivação Implícita", "Crase Obrigatória"); null se não conseguir identificar com confiança.
6. OBSERVAÇÃO: se algum trecho estiver ilegível, cortado pela borda ou ambíguo, avise de forma curta em "observacao"; null caso contrário.

FORMATO DE RESPOSTA — responda APENAS com JSON válido neste schema exato:
{
  "enunciado": "texto completo transcrito: enunciado seguido das alternativas A) B) C)…, com fórmulas em LaTeX ($...$ / $$...$$)",
  "gabarito_sugerido": "B" ou null,
  "assunto_sugerido": "Tópico curto" ou null,
  "observacao": "aviso curto sobre trechos ilegíveis/ambíguos" ou null
}

- Use null (sem aspas) nos campos que não se aplicam.
- Sem markdown, sem cercas de código, sem texto fora do JSON.`;

/* ------------------------------------------------------------------ */
/*  Tipos e helpers                                                    */
/* ------------------------------------------------------------------ */

export interface QuestaoExtraidaPrint {
  enunciado: string;
  gabarito_sugerido: string | null;
  assunto_sugerido: string | null;
  observacao: string | null;
}

/** Valida/normaliza a resposta da IA (programático, sem Zod — padrão do projeto). */
function parseQuestaoExtraida(raw: string): QuestaoExtraidaPrint | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const enunciado =
    typeof obj.enunciado === "string" ? obj.enunciado.trim() : "";
  // Abaixo disso não é uma questão legível — evita preencher o campo com lixo
  if (enunciado.length < 20) return null;

  const gabaritoRaw =
    typeof obj.gabarito_sugerido === "string"
      ? obj.gabarito_sugerido.trim().toUpperCase()
      : "";
  const gabarito = /^[A-E]$/.test(gabaritoRaw) ? gabaritoRaw : null;

  const assuntoRaw =
    typeof obj.assunto_sugerido === "string"
      ? obj.assunto_sugerido.trim()
      : "";
  const observacaoRaw =
    typeof obj.observacao === "string" ? obj.observacao.trim() : "";

  return {
    enunciado: enunciado.slice(0, MAX_ENUNCIADO_EXTRAIDO),
    gabarito_sugerido: gabarito,
    assunto_sugerido: assuntoRaw ? assuntoRaw.slice(0, MAX_ASSUNTO) : null,
    observacao: observacaoRaw ? observacaoRaw.slice(0, MAX_OBSERVACAO) : null,
  };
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

  // 3. IA Config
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

  // Provedores sem visão (ex.: DeepSeek direto) não conseguem ler o print —
  // falha amigável em vez de erro criptico vindo do provedor.
  if (!AI_PROVIDERS[aiConfig.provider]?.supportsVision) {
    return NextResponse.json(
      {
        error: `O provedor de IA configurado (${
          AI_PROVIDERS[aiConfig.provider]?.name ?? aiConfig.provider
        }) não suporta leitura de imagens. Configure um modelo com visão (ex.: Gemini, GPT-4o ou Claude) em Ajustes > Inteligência Artificial.`,
      },
      { status: 400 },
    );
  }

  // 4. Parse body (JSON com dataURL/base64 — mesmo contrato do tira-dúvidas)
  const body = (await request.json().catch(() => null)) as {
    imagem?: unknown;
  } | null;

  const imagemBruta = typeof body?.imagem === "string" ? body.imagem.trim() : "";

  if (!imagemBruta) {
    return NextResponse.json(
      { error: "Envie a imagem do print para a extração." },
      { status: 400 },
    );
  }
  if (imagemBruta.length > MAX_IMAGE_SIZE) {
    return NextResponse.json(
      {
        error:
          "A imagem é muito grande (máximo ~4MB). Tente tirar um print menor ou recortar a questão.",
      },
      { status: 400 },
    );
  }

  let imageUrl = imagemBruta;
  if (imageUrl.startsWith("data:")) {
    const mime = imageUrl.match(/^data:([^;,]+)[;,]/)?.[1] ?? "";
    if (!mime.startsWith("image/")) {
      return NextResponse.json(
        {
          error:
            "Arquivo enviado não é uma imagem válida (use PNG, JPG ou WEBP).",
        },
        { status: 400 },
      );
    }
  } else if (/^[A-Za-z0-9+/=\s]+$/.test(imageUrl)) {
    // Base64 puro: prefixa como JPEG (mesma resiliência do tira-dúvidas)
    imageUrl = `data:image/jpeg;base64,${imageUrl}`;
  } else {
    return NextResponse.json(
      { error: "Imagem inválida. Envie um print em PNG, JPG ou WEBP." },
      { status: 400 },
    );
  }

  const base64Payload = imageUrl.split(",")[1] ?? "";
  if (base64Payload.length < MIN_IMAGE_BASE64) {
    return NextResponse.json(
      { error: "A imagem enviada está vazia ou corrompida." },
      { status: 400 },
    );
  }

  // 5. Rate limiting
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

  // 6. Montar mensagens (imagem + instrução de transcrição)
  const userContent: AIMessage["content"] = [
    {
      type: "text",
      text: "Transcreva a questão desta imagem seguindo as regras do sistema. Lembre-se: transcrição fiel, NÃO resolva a questão e só preencha o gabarito se estiver claramente marcado na própria imagem.",
    },
    {
      type: "image_url",
      image_url: { url: imageUrl },
    },
  ];

  // 7. Chamada Universal de IA (modelo com visão já configurado no sistema)
  let aiResponseText = "";
  let tokensUsed = 0;

  try {
    const aiRes = await callAIUniversal(aiConfig, {
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userContent },
      ],
      temperature: 0.1, // Transcrição pede máxima determinação
      maxTokens: 4000, // Questões longas com LaTeX
      responseFormat: "json_object",
    });

    aiResponseText = aiRes.content;
    tokensUsed = aiRes.tokensUsed;
  } catch (err: unknown) {
    console.error("[extrair-questao-print] erro ao chamar IA:", err);
    const msg = err instanceof Error ? err.message : "erro de rede";
    return NextResponse.json(
      {
        error: `Falha na comunicação com o serviço de IA: ${msg}. Verifique o provedor e modelo em Ajustes.`,
      },
      { status: 502 },
    );
  }

  // 8. Registro de consumo — tokens usados contam mesmo se o parse falhar
  //    (honesto com a quota, mesmo comportamento do gerar-variacao)
  if (tokensUsed > 0) {
    await recordAIUsage(supabase, userId, 0, tokensUsed);
  }

  // 9. Parse e validação da resposta
  const questao = parseQuestaoExtraida(aiResponseText);
  if (!questao) {
    console.warn(
      "[extrair-questao-print] resposta fora do schema:",
      aiResponseText.slice(0, 500),
    );
    return NextResponse.json(
      {
        error:
          "A IA não conseguiu ler uma questão válida nesse print. Certifique-se de que a imagem mostra a questão completa (enunciado e alternativas) e tente novamente.",
      },
      { status: 422 },
    );
  }

  // 10. Retornar resposta
  const remaining =
    quota.remaining !== null ? Math.max(0, quota.remaining - 1) : null;

  return NextResponse.json({
    ok: true,
    questao,
    remaining,
    limitEnabled: aiConfig.limitEnabled && !isMaster,
    dailyLimit: aiConfig.dailyLimit,
    provider: aiConfig.provider,
    model: aiConfig.model,
  });
}
