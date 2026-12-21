/* ------------------------------------------------------------------ */
/*  CRUD Supabase para o módulo Revisão (Caderno + Flashcards + Perfil)*/
/*  Segue o padrão de focus-sync.ts: lazy import do client.           */
/* ------------------------------------------------------------------ */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured } from "@/lib/env";
import type {
  QuestaoCaderno,
  Flashcard,
  PerfilUsuario,
  QuickCapturePayload,
  CadernoFilters,
  NivelDominio,
  MateriaRevisao,
  AIGeneratedCard,
} from "./types";
import { calcularProximaRevisao, type RespostaRevisao } from "./spaced-repetition";
import { deleteFlashcardImagesByUrls } from "./image-upload";
import { isAIVariationMode } from "./types";
import { normalizeDeckLabel } from "./label-utils";

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

let cachedAuth: {
  supabase: SupabaseClient;
  userId: string;
  expiresAt: number;
} | null = null;

async function getAuthedClient(): Promise<{
  supabase: SupabaseClient;
  userId: string;
} | null> {
  if (!isSupabaseConfigured()) return null;
  const now = Date.now();
  if (cachedAuth && cachedAuth.expiresAt > now) {
    return { supabase: cachedAuth.supabase, userId: cachedAuth.userId };
  }

  try {
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();

    // Tenta primeiro via getSession (leitura instantânea de storage/memória sem round-trip HTTP)
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData?.session?.user) {
      cachedAuth = {
        supabase,
        userId: sessionData.session.user.id,
        expiresAt: now + 60_000,
      };
      return { supabase, userId: sessionData.session.user.id };
    }

    // Fallback para getUser() caso não haja sessão ativa em cache
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return null;
    cachedAuth = {
      supabase,
      userId: data.user.id,
      expiresAt: now + 60_000,
    };
    return { supabase, userId: data.user.id };
  } catch (err) {
    console.warn("[revisao] getAuthedClient auth error:", err);
    return null;
  }
}

function assertOk(label: string, error: { message: string } | null) {
  if (error) {
    console.warn(`[revisao] ${label}: ${error.message}`);
  }
}

/** Valida que URL começa com http(s):// — rejeita base64 e blobs. */
function sanitizeUrl(url: string | undefined): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 500);
  return "";
}

/** Limita texto a N caracteres. */
function clampText(text: string | undefined, max: number): string {
  if (!text) return "";
  return text.trim().slice(0, max);
}

/* ------------------------------------------------------------------ */
/*  Soft-delete helpers                                                */
/* ------------------------------------------------------------------ */

/** Colunas de imagem de um flashcard (para coletar URLs de cleanup). */
interface FlashcardImageColumns {
  frente_imagem_url?: string | null;
  verso_imagem_url?: string | null;
}

/** true quando o erro indica que a coluna deleted_at não existe (migração pendente). */
function isMissingDeletedAtColumn(
  error: { message?: string | null; code?: string | null } | null,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST204" ||
    error.code === "42703" ||
    /deleted_at/i.test(error.message ?? "")
  );
}

let softDeleteSupported: boolean | null = null;

/**
 * Detecta (1× por sessão) se as tabelas de revisão já têm a coluna
 * deleted_at (ver migrate-revisao-soft-delete.sql). Se a migração ainda
 * não foi aplicada no Supabase, o app segue funcionando com hard delete —
 * mesmo padrão de resiliência dos fallbacks de colunas de imagem.
 */
async function dbSupportsSoftDelete(
  supabase: SupabaseClient,
): Promise<boolean> {
  if (softDeleteSupported === true) return true;
  const { error } = await supabase
    .from("questoes_caderno")
    .select("id", { count: "exact", head: true })
    .is("deleted_at", null);
  if (!error) {
    softDeleteSupported = true;
    return true;
  }
  if (isMissingDeletedAtColumn(error)) {
    softDeleteSupported = false;
    return false;
  }
  // Erro transiente (rede/offline): assume suportado e deixa o fluxo
  // normal reportar — nunca degrada para o caminho antigo por instabilidade.
  return true;
}

let examTargetColumnsSupported: boolean | null = null;

/**
 * Detecta (1× por sessão) se questoes_caderno já tem as colunas
 * is_exam_target/ai_variation_mode (ver migrate-questoes-exam-target.sql).
 * Migração pendente no Supabase → o app segue funcionando sem os campos.
 *
 * Observação: usa GET com limit(1) (não head) porque browsers descartam o
 * corpo de respostas HEAD — com head:true o código PGRST204 não seria
 * legível no client (ver postgrest-js processResponse).
 */
async function dbSupportsExamTargetColumns(
  supabase: SupabaseClient,
): Promise<boolean> {
  if (examTargetColumnsSupported !== null) {
    return examTargetColumnsSupported;
  }
  const { error } = await supabase
    .from("questoes_caderno")
    .select("is_exam_target, ai_variation_mode")
    .limit(1);
  if (!error) {
    examTargetColumnsSupported = true;
  } else if (error.code === "PGRST204" || error.code === "42703") {
    examTargetColumnsSupported = false;
  } else {
    // Erro transiente (rede/offline): assume suportado e deixa o fluxo
    // normal reportar — nunca degrada para o caminho antigo por instabilidade.
    return true;
  }
  return examTargetColumnsSupported;
}

/**
 * Normaliza uma linha de questoes_caderno vinda do banco: garante
 * is_exam_target/ai_variation_mode com defaults seguros mesmo quando a
 * migração (migrate-questoes-exam-target.sql) ainda não foi aplicada.
 */
function normalizeQuestaoCaderno(
  row: Record<string, unknown> | null | undefined,
): QuestaoCaderno {
  const q = (row ?? {}) as Partial<QuestaoCaderno> & Record<string, unknown>;
  return {
    ...q,
    is_exam_target: q.is_exam_target === true,
    ai_variation_mode: isAIVariationMode(q.ai_variation_mode)
      ? q.ai_variation_mode
      : "none",
  } as QuestaoCaderno;
}

/** Coleta URLs de imagem válidas de linhas de flashcards. */
function collectImageUrls(
  rows: Array<FlashcardImageColumns | null> | null | undefined,
): string[] {
  const urls: string[] = [];
  for (const r of rows ?? []) {
    if (
      typeof r?.frente_imagem_url === "string" &&
      r.frente_imagem_url.length > 0
    )
      urls.push(r.frente_imagem_url);
    if (
      typeof r?.verso_imagem_url === "string" &&
      r.verso_imagem_url.length > 0
    )
      urls.push(r.verso_imagem_url);
  }
  return urls;
}

/**
 * Soft-delete por ids (convenção do projeto — ver supabase/migrate-soft-delete.sql).
 * Fallback para hard delete apenas quando a coluna ainda não existir no banco.
 */
async function softDeleteRows(
  supabase: SupabaseClient,
  table: "questoes_caderno" | "flashcards",
  userId: string,
  ids: string[],
): Promise<void> {
  const clean = ids.filter(Boolean);
  if (clean.length === 0) return;
  const stamp = new Date().toISOString();

  const { error } = await supabase
    .from(table)
    .update({ deleted_at: stamp })
    .eq("user_id", userId)
    .in("id", clean)
    .is("deleted_at", null);

  if (!error) return;

  if (isMissingDeletedAtColumn(error)) {
    // Migração pendente no Supabase: mantém o comportamento antigo
    const hard = await supabase
      .from(table)
      .delete()
      .eq("user_id", userId)
      .in("id", clean);
    assertOk(`${table} hard-delete fallback`, hard.error);
    return;
  }

  assertOk(`${table} soft-delete`, error);
}

/* ------------------------------------------------------------------ */
/*  Gerar flashcard automaticamente a partir de uma questão            */
/* ------------------------------------------------------------------ */

function gerarFlashcard(
  q: QuickCapturePayload,
  _questaoId?: string,
): { frente: string; verso: string } {
  const bancaTag = q.banca ? `[${q.banca}] ` : "";
  const assuntoTag = q.assunto ? `${q.disciplina} › ${q.assunto}` : q.disciplina;

  const frente = `${bancaTag}${assuntoTag}\n\n${
    q.enunciado_texto
      ? q.enunciado_texto.slice(0, 300) + (q.enunciado_texto.length > 300 ? "…" : "")
      : q.codigo_questao
        ? `Questão ${q.codigo_questao}`
        : "Revise esta questão"
  }`;

  const partes: string[] = [];
  if (q.aprendizado_chave) partes.push(`📌 ${q.aprendizado_chave}`);
  if (q.link_questao) partes.push(`🔗 ${q.link_questao}`);
  if (q.link_video) partes.push(`🎬 ${q.link_video}`);

  const verso = partes.join("\n\n") || "Sem anotação de aprendizado.";

  return { frente, verso };
}

/* ------------------------------------------------------------------ */
/*  CRUD: Questões do Caderno                                          */
/* ------------------------------------------------------------------ */

/* Colunas explícitas de questoes_caderno (todo o QuestaoCaderno;
   exclui deleted_at da resposta). */
const QUESTOES_COLUMNS =
  "id, user_id, codigo_questao, link_questao, link_video, enunciado_texto, banca, disciplina, assunto, status_resultado, causa_erro, aprendizado_chave, created_at";

/* Mesmas colunas + questões-alvo/variação IA
   (ver migrate-questoes-exam-target.sql). */
const QUESTOES_COLUMNS_EXAM_TARGET =
  "id, user_id, codigo_questao, link_questao, link_video, enunciado_texto, banca, disciplina, assunto, status_resultado, causa_erro, aprendizado_chave, is_exam_target, ai_variation_mode, created_at";

export async function addQuestao(
  payload: QuickCapturePayload,
): Promise<{
  questao: QuestaoCaderno;
  flashcard: Flashcard | null;
  flashcards?: Flashcard[];
  count?: number;
  aiError?: string;
} | null> {
  const auth = await getAuthedClient();
  if (!auth) return null;

  const row: Record<string, unknown> = {
    user_id: auth.userId,
    codigo_questao: clampText(payload.codigo_questao, 50),
    link_questao: sanitizeUrl(payload.link_questao),
    link_video: sanitizeUrl(payload.link_video),
    enunciado_texto: clampText(payload.enunciado_texto, 5000),
    banca: clampText(payload.banca, 100),
    disciplina: clampText(payload.disciplina, 100),
    assunto: clampText(payload.assunto, 100),
    status_resultado: payload.status_resultado,
    causa_erro: payload.causa_erro,
    aprendizado_chave: clampText(payload.aprendizado_chave, 8000),
    // Questões-alvo + variação por IA (migrate-questoes-exam-target.sql)
    is_exam_target: payload.is_exam_target === true,
    ai_variation_mode: isAIVariationMode(payload.ai_variation_mode)
      ? payload.ai_variation_mode
      : ("none" as const),
  };

  let { data: questao, error: qErr } = await auth.supabase
    .from("questoes_caderno")
    .insert(row)
    .select()
    .single();

  // Fallback: migração pendente no Supabase (colunas novas não existem) —
  // insere sem elas, mesmo padrão de resiliência de addFlashcardManual
  if (qErr && (qErr.code === "PGRST204" || qErr.code === "42703")) {
    const fallbackRow = { ...row };
    delete fallbackRow.is_exam_target;
    delete fallbackRow.ai_variation_mode;
    const retry = await auth.supabase
      .from("questoes_caderno")
      .insert(fallbackRow)
      .select()
      .single();
    questao = retry.data;
    qErr = retry.error;
  }

  assertOk("insert questao", qErr);

  let flashcard: Flashcard | null = null;
  let flashcards: Flashcard[] = [];
  let aiError: string | undefined = undefined;

  // Gerar flashcard com IA a partir do erro/aprendizado
  if (payload.criar_flashcard) {
    try {
      const res = await fetch("/api/revisao/gerar-flashcards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modo: "caderno",
          texto: payload.aprendizado_chave,
          disciplina: payload.disciplina,
          assunto: payload.assunto,
          banca: payload.banca,
          enunciado: payload.enunciado_texto,
          questao_id: questao.id,
        }),
      });

      const data = await res.json().catch(() => null);

      if (res.ok && data?.cards && Array.isArray(data.cards) && data.cards.length > 0) {
        flashcards = data.cards as Flashcard[];
        flashcard = flashcards[0] || null;
      } else {
        aiError = data?.error || "IA indisponível no momento.";
        console.warn("[revisao] Falha na IA ao gerar flashcard, gerando fallback:", aiError);
        // Fallback resiliente: cria flashcard básico para não perder a anotação
        const { frente, verso } = gerarFlashcard(payload, questao.id);
        const { data: fc } = await auth.supabase
          .from("flashcards")
          .insert({
            questao_id: questao.id,
            user_id: auth.userId,
            frente,
            verso,
            origem: "caderno",
            disciplina: clampText(payload.disciplina, 100),
          })
          .select()
          .single();
        if (fc) {
          flashcard = fc as Flashcard;
          flashcards = [flashcard];
        }
      }
    } catch (err) {
      console.warn("[revisao] Erro de rede na IA ao gerar flashcard:", err);
      // Fallback resiliente
      const { frente, verso } = gerarFlashcard(payload, questao.id);
      const { data: fc } = await auth.supabase
        .from("flashcards")
        .insert({
          questao_id: questao.id,
          user_id: auth.userId,
          frente,
          verso,
          origem: "caderno",
          disciplina: clampText(payload.disciplina, 100),
        })
        .select()
        .single();
      if (fc) {
        flashcard = fc as Flashcard;
        flashcards = [flashcard];
      }
    }
  }

  return {
    questao: normalizeQuestaoCaderno(questao),
    flashcard,
    flashcards,
    count: flashcards.length,
    aiError,
  };
}

export async function listQuestoes(
  filters?: CadernoFilters,
): Promise<QuestaoCaderno[]> {
  const auth = await getAuthedClient();
  if (!auth) return [];

  const alive = await dbSupportsSoftDelete(auth.supabase);
  const examTarget = await dbSupportsExamTargetColumns(auth.supabase);

  // Colunas explícitas (todo o QuestaoCaderno; exclui deleted_at da resposta).
  // Migração pendente → lista antiga, sem as colunas novas.
  const columns = examTarget
    ? QUESTOES_COLUMNS_EXAM_TARGET
    : QUESTOES_COLUMNS;

  let query = auth.supabase
    .from("questoes_caderno")
    .select(columns)
    .eq("user_id", auth.userId);

  // Soft-delete: só linhas vivas
  if (alive) query = query.is("deleted_at", null);

  query = query.order("created_at", { ascending: false });

  if (filters?.banca) query = query.eq("banca", filters.banca);
  if (filters?.disciplina) query = query.eq("disciplina", filters.disciplina);
  if (filters?.assunto) query = query.eq("assunto", filters.assunto);
  if (filters?.status_resultado)
    query = query.eq("status_resultado", filters.status_resultado);
  if (filters?.causa_erro) query = query.eq("causa_erro", filters.causa_erro);
  if (filters?.search)
    query = query.or(
      `aprendizado_chave.ilike.%${filters.search}%,enunciado_texto.ilike.%${filters.search}%,codigo_questao.ilike.%${filters.search}%`,
    );

  const { data, error } = await query;
  assertOk("list questoes", error);
  // Nota de tipos: o parser de tipos do postgrest-js só processa literais
  // individuais — com a união das duas listas o `data` volta tipado como
  // erro de parser. O client não é tipado de qualquer forma e as linhas
  // passam pelo normalizeQuestaoCaderno, que aplica os defaults seguros.
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  return rows.map(normalizeQuestaoCaderno);
}

/**
 * Soft-deleta uma questão do Caderno (convenção do projeto — ver
 * migrate-revisao-soft-delete.sql). O trigger no banco marca os
 * flashcards filhos; as imagens deles saem do Storage na hora
 * (best-effort — falhas de rede não bloqueiam a exclusão).
 */
export async function deleteQuestao(id: string): Promise<void> {
  const auth = await getAuthedClient();
  if (!auth) return;

  // Coleta as URLs de imagem dos cards filhos ANTES de marcar a questão
  // (o soft-delete os desativa em cascata, então depois não daria para achá-las)
  const { data: childCards } = await auth.supabase
    .from("flashcards")
    .select("frente_imagem_url, verso_imagem_url")
    .eq("user_id", auth.userId)
    .eq("questao_id", id);

  await softDeleteRows(auth.supabase, "questoes_caderno", auth.userId, [id]);

  await deleteFlashcardImagesByUrls(collectImageUrls(childCards));
}

export async function updateQuestao(
  id: string,
  updates: Partial<QuickCapturePayload>,
): Promise<void> {
  const auth = await getAuthedClient();
  if (!auth) return;

  const row: Record<string, unknown> = {};
  if (updates.codigo_questao !== undefined)
    row.codigo_questao = clampText(updates.codigo_questao, 50);
  if (updates.link_questao !== undefined)
    row.link_questao = sanitizeUrl(updates.link_questao);
  if (updates.link_video !== undefined)
    row.link_video = sanitizeUrl(updates.link_video);
  if (updates.enunciado_texto !== undefined)
    row.enunciado_texto = clampText(updates.enunciado_texto, 5000);
  if (updates.banca !== undefined)
    row.banca = clampText(updates.banca, 100);
  if (updates.disciplina !== undefined)
    row.disciplina = clampText(updates.disciplina, 100);
  if (updates.assunto !== undefined)
    row.assunto = clampText(updates.assunto, 100);
  if (updates.status_resultado !== undefined)
    row.status_resultado = updates.status_resultado;
  if (updates.causa_erro !== undefined)
    row.causa_erro = updates.causa_erro;
  if (updates.aprendizado_chave !== undefined)
    row.aprendizado_chave = clampText(updates.aprendizado_chave, 8000);
  // Questões-alvo + variação por IA (migrate-questoes-exam-target.sql);
  // valor inválido de modo é ignorado (mantém o atual no banco)
  if (updates.is_exam_target !== undefined)
    row.is_exam_target = updates.is_exam_target === true;
  if (isAIVariationMode(updates.ai_variation_mode))
    row.ai_variation_mode = updates.ai_variation_mode;

  let { error } = await auth.supabase
    .from("questoes_caderno")
    .update(row)
    .eq("id", id)
    .eq("user_id", auth.userId);

  // Fallback: migração pendente no Supabase (colunas novas não existem) —
  // atualiza sem elas, mesmo padrão de resiliência de updateFlashcard
  if (
    error &&
    (error.code === "PGRST204" || error.code === "42703") &&
    ("is_exam_target" in row || "ai_variation_mode" in row)
  ) {
    const fallbackRow = { ...row };
    delete fallbackRow.is_exam_target;
    delete fallbackRow.ai_variation_mode;
    if (Object.keys(fallbackRow).length > 0) {
      const retry = await auth.supabase
        .from("questoes_caderno")
        .update(fallbackRow)
        .eq("id", id)
        .eq("user_id", auth.userId);
      error = retry.error;
    } else {
      error = null;
    }
  }

  assertOk("update questao", error);
}

/* ------------------------------------------------------------------ */
/*  CRUD: Flashcards                                                   */
/* ------------------------------------------------------------------ */

/** Retorna flashcards cuja revisão é hoje ou anterior (deck do dia), com dados da questão. */
export async function getFlashcardsDoDia(): Promise<
  (Flashcard & { questao?: QuestaoCaderno })[]
> {
  const auth = await getAuthedClient();
  if (!auth) return [];

  const hoje = new Date().toISOString().slice(0, 10);
  const alive = await dbSupportsSoftDelete(auth.supabase);

  // Join enxuto: da questão vinculada, só id/disciplina são consumidos —
  // evita trasportar enunciado (5k) e aprendizado (8k) por card
  let query = auth.supabase
    .from("flashcards")
    .select(
      "id, questao_id, user_id, frente, verso, origem, disciplina, nivel_dominio, proxima_revisao, frente_imagem_url, verso_imagem_url, created_at, questoes_caderno(id, disciplina)",
    )
    .eq("user_id", auth.userId)
    .lte("proxima_revisao", hoje);
  if (alive) query = query.is("deleted_at", null);

  const { data, error } = await query.order("proxima_revisao", {
    ascending: true,
  });
  assertOk("flashcards do dia", error);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((row: any) => ({
    ...row,
    questao: row.questoes_caderno ?? undefined,
    questoes_caderno: undefined,
  })) as (Flashcard & { questao?: QuestaoCaderno })[];
}

/** Retorna apenas o total de flashcards agendados para hoje ou anterior (consulta leve de contagem). */
export async function getFlashcardsCountDoDia(
  pausedDeckNames?: string[],
): Promise<number> {
  const auth = await getAuthedClient();
  if (!auth) return 0;

  const hoje = new Date().toISOString().slice(0, 10);
  const paused = pausedDeckNames ?? getPausedDeckNames();

  const alive = await dbSupportsSoftDelete(auth.supabase);

  if (paused.length === 0) {
    let query = auth.supabase
      .from("flashcards")
      .select("id", { count: "exact", head: true })
      .eq("user_id", auth.userId)
      .lte("proxima_revisao", hoje);
    if (alive) query = query.is("deleted_at", null);

    const { count, error } = await query;

    if (error) {
      console.warn("[revisao] count flashcards do dia:", error);
      return 0;
    }

    return count ?? 0;
  }

  // Quando há decks pausados, buscamos apenas as disciplinas dos cards agendados hoje
  let pausedQuery = auth.supabase
    .from("flashcards")
    .select("disciplina, questoes_caderno(disciplina)")
    .eq("user_id", auth.userId)
    .lte("proxima_revisao", hoje);
  if (alive) pausedQuery = pausedQuery.is("deleted_at", null);

  const { data, error } = await pausedQuery;

  if (error || !data) {
    console.warn("[revisao] count flashcards filtrando pausados:", error);
    return 0;
  }

  const pausedSet = new Set(paused.map((p) => p.toLowerCase()));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeCount = (data as any[]).filter((c) => {
    const discQ =
      typeof c?.questoes_caderno?.disciplina === "string"
        ? c.questoes_caderno.disciplina.trim().toLowerCase()
        : "";
    const discF =
      typeof c?.disciplina === "string" ? c.disciplina.trim().toLowerCase() : "";
    const name = discF || discQ;
    return !name || !pausedSet.has(name);
  }).length;

  return activeCount;
}

/** Lista todos os flashcards, opcionalmente filtrados por disciplina/banca. */
export async function listFlashcards(filters?: {
  disciplina?: string;
  banca?: string;
}): Promise<(Flashcard & { questao?: QuestaoCaderno })[]> {
  const auth = await getAuthedClient();
  if (!auth) return [];

  const alive = await dbSupportsSoftDelete(auth.supabase);

  // Join enxuto: da questão vinculada, só id/disciplina são consumidos —
  // evita trasportar enunciado (5k) e aprendizado (8k) por card
  let query = auth.supabase
    .from("flashcards")
    .select(
      "id, questao_id, user_id, frente, verso, origem, disciplina, nivel_dominio, proxima_revisao, frente_imagem_url, verso_imagem_url, created_at, questoes_caderno(id, disciplina)",
    )
    .eq("user_id", auth.userId);

  if (alive) query = query.is("deleted_at", null);

  query = query.order("created_at", { ascending: false });

  // Filtros via join
  if (filters?.disciplina)
    query = query.eq("questoes_caderno.disciplina", filters.disciplina);
  if (filters?.banca)
    query = query.eq("questoes_caderno.banca", filters.banca);

  const { data, error } = await query;
  assertOk("list flashcards", error);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((row: any) => ({
    ...row,
    questao: row.questoes_caderno ?? undefined,
    questoes_caderno: undefined,
  }));
}

/** Atualiza nível de domínio e próxima revisão após resposta com proteção de timeout. */
export async function responderFlashcard(
  id: string,
  nivelAtual: NivelDominio,
  resposta: RespostaRevisao,
): Promise<void> {
  const auth = await getAuthedClient();
  if (!auth) return;

  const { novoNivel, proximaRevisao } = calcularProximaRevisao(
    nivelAtual,
    resposta,
  );

  const alive = await dbSupportsSoftDelete(auth.supabase);
  let updateQuery = auth.supabase
    .from("flashcards")
    .update({
      nivel_dominio: novoNivel,
      proxima_revisao: proximaRevisao,
    })
    .eq("id", id)
    .eq("user_id", auth.userId);
  // Card já excluído (soft-delete) não volta a ser agendado
  if (alive) updateQuery = updateQuery.is("deleted_at", null);

  const updatePromise = updateQuery;

  const timeoutPromise = new Promise<{ error: { message: string } | null }>(
    (_, reject) =>
      setTimeout(
        () => reject(new Error("Timeout de 8s ao atualizar flashcard no Supabase")),
        8000,
      ),
  );

  try {
    const res = await Promise.race([updatePromise, timeoutPromise]);
    assertOk(
      "responder flashcard",
      (res as { error?: { message: string } | null })?.error ?? null,
    );
  } catch (err) {
    console.warn("[revisao] Erro ou timeout ao responder flashcard:", err);
  }
}

/** Atualiza frente, verso e/ou imagens de um flashcard existente. */
export async function updateFlashcard(
  id: string,
  updates: {
    frente?: string;
    verso?: string;
    frente_imagem_url?: string | null;
    verso_imagem_url?: string | null;
  },
): Promise<boolean> {
  const auth = await getAuthedClient();
  if (!auth) return false;

  const patch: Record<string, unknown> = {};
  if (updates.frente !== undefined) patch.frente = clampText(updates.frente, 8000);
  if (updates.verso !== undefined) patch.verso = clampText(updates.verso, 8000);
  if (updates.frente_imagem_url !== undefined)
    patch.frente_imagem_url = updates.frente_imagem_url;
  if (updates.verso_imagem_url !== undefined)
    patch.verso_imagem_url = updates.verso_imagem_url;

  // Snapshot das imagens atuais: quando uma imagem for substituída/removida,
  // o objeto antigo sai do Storage após o update persistir com sucesso.
  let oldFront: string | null = null;
  let oldBack: string | null = null;
  if (
    updates.frente_imagem_url !== undefined ||
    updates.verso_imagem_url !== undefined
  ) {
    const { data: current } = await auth.supabase
      .from("flashcards")
      .select("frente_imagem_url, verso_imagem_url")
      .eq("id", id)
      .eq("user_id", auth.userId)
      .maybeSingle();
    const cur = current as FlashcardImageColumns | null;
    oldFront =
      typeof cur?.frente_imagem_url === "string" ? cur.frente_imagem_url : null;
    oldBack =
      typeof cur?.verso_imagem_url === "string" ? cur.verso_imagem_url : null;
  }

  const alive = await dbSupportsSoftDelete(auth.supabase);
  let query = auth.supabase
    .from("flashcards")
    .update(patch)
    .eq("id", id)
    .eq("user_id", auth.userId);
  // Card já excluído (soft-delete) não deve ser editado
  if (alive) query = query.is("deleted_at", null);
  let { error } = await query;

  // Fallback caso as colunas de imagens ainda não tenham sido migradas no Supabase
  if (
    error &&
    (error.code === "PGRST204" || error.code === "42703") &&
    ("frente_imagem_url" in patch || "verso_imagem_url" in patch)
  ) {
    console.warn(
      "[revisao] Colunas de imagem não encontradas no banco ao atualizar. Atualizando apenas texto...",
    );
    // O banco continua apontando para as imagens antigas → não limpa o Storage
    oldFront = null;
    oldBack = null;
    const fallbackPatch = { ...patch };
    delete fallbackPatch.frente_imagem_url;
    delete fallbackPatch.verso_imagem_url;
    if (Object.keys(fallbackPatch).length > 0) {
      const retry = await auth.supabase
        .from("flashcards")
        .update(fallbackPatch)
        .eq("id", id)
        .eq("user_id", auth.userId);
      error = retry.error;
    } else {
      error = null;
    }
  }

  assertOk("update flashcard", error);
  const ok = !error;

  // Limpa do Storage as imagens que saíram do card (best-effort)
  if (ok) {
    const removed: string[] = [];
    if (
      updates.frente_imagem_url !== undefined &&
      oldFront &&
      oldFront !== updates.frente_imagem_url
    ) {
      removed.push(oldFront);
    }
    if (
      updates.verso_imagem_url !== undefined &&
      oldBack &&
      oldBack !== updates.verso_imagem_url
    ) {
      removed.push(oldBack);
    }
    if (removed.length > 0) {
      await deleteFlashcardImagesByUrls(removed);
    }
  }

  return ok;
}

/**
 * Soft-deleta um flashcard e limpa suas imagens do Storage (best-effort).
 * Autocontido: busca as URLs no banco antes de marcar a linha, então os
 * chamadores não precisam passar as imagens do card.
 */
export async function deleteFlashcard(
  id: string,
  imageUrlsToCleanup?: string[],
): Promise<boolean> {
  const auth = await getAuthedClient();
  if (!auth) return false;

  const { data: card } = await auth.supabase
    .from("flashcards")
    .select("frente_imagem_url, verso_imagem_url")
    .eq("id", id)
    .eq("user_id", auth.userId)
    .maybeSingle();

  await softDeleteRows(auth.supabase, "flashcards", auth.userId, [id]);

  const urls = [
    ...collectImageUrls([card as FlashcardImageColumns | null]),
    ...(imageUrlsToCleanup ?? []),
  ];
  if (urls.length > 0) {
    await deleteFlashcardImagesByUrls(urls);
  }
  return true;
}

/**
 * Soft-deleta vários flashcards em lote (ex.: exclusão completa de deck)
 * e limpa suas imagens do Storage. Processa em chunks de 100.
 */
export async function deleteFlashcardsBatch(
  ids: string[],
  imageUrlsToCleanup?: string[],
): Promise<boolean> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return true;

  const auth = await getAuthedClient();
  if (!auth) return false;

  const CHUNK_SIZE = 100;
  const imageUrls: string[] = [];
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);

    // Coleta as imagens do chunk antes de marcar as linhas como excluídas
    const { data } = await auth.supabase
      .from("flashcards")
      .select("frente_imagem_url, verso_imagem_url")
      .eq("user_id", auth.userId)
      .in("id", chunk);
    imageUrls.push(...collectImageUrls(data));

    await softDeleteRows(auth.supabase, "flashcards", auth.userId, chunk);
  }

  const all = [...imageUrls, ...(imageUrlsToCleanup ?? [])];
  if (all.length > 0) {
    await deleteFlashcardImagesByUrls(all);
  }
  return true;
}

/**
 * Renomeia a disciplina dos flashcards vinculados a um deck:
 * - cards de caderno → atualiza a disciplina das questões vinculadas;
 * - cards de IA/manual → atualiza a coluna disciplina dos flashcards.
 * Processa em chunks de 100.
 */
export async function renameDeckCards(
  questaoIds: string[],
  flashcardIds: string[],
  novoNome: string,
): Promise<boolean> {
  const disciplina = clampText(novoNome, 100);
  const uniqueQuestaoIds = Array.from(new Set(questaoIds.filter(Boolean)));
  const uniqueFlashcardIds = Array.from(new Set(flashcardIds.filter(Boolean)));
  if (
    !disciplina ||
    (uniqueQuestaoIds.length === 0 && uniqueFlashcardIds.length === 0)
  ) {
    return true;
  }

  const auth = await getAuthedClient();
  if (!auth) return false;

  const CHUNK_SIZE = 100;
  try {
    for (let i = 0; i < uniqueQuestaoIds.length; i += CHUNK_SIZE) {
      const { error } = await auth.supabase
        .from("questoes_caderno")
        .update({ disciplina })
        .eq("user_id", auth.userId)
        .in("id", uniqueQuestaoIds.slice(i, i + CHUNK_SIZE));
      assertOk("rename deck questoes", error);
    }
    for (let i = 0; i < uniqueFlashcardIds.length; i += CHUNK_SIZE) {
      const { error } = await auth.supabase
        .from("flashcards")
        .update({ disciplina })
        .eq("user_id", auth.userId)
        .in("id", uniqueFlashcardIds.slice(i, i + CHUNK_SIZE));
      assertOk("rename deck flashcards", error);
    }
    return true;
  } catch (err) {
    console.warn("[revisao] rename deck cards:", err);
    return false;
  }
}

/** Cria um flashcard manual para uma matéria (opcionalmente com imagens e/ou vinculado a uma questão). */
export async function addFlashcardManual(
  disciplina: string,
  frente: string,
  verso: string,
  questaoId?: string,
  frenteImagemUrl?: string | null,
  versoImagemUrl?: string | null,
): Promise<Flashcard | null> {
  const auth = await getAuthedClient();
  if (!auth) return null;

  const hoje = new Date().toISOString().slice(0, 10);
  const row: Record<string, unknown> = {
    user_id: auth.userId,
    frente: clampText(frente, 8000),
    verso: clampText(verso, 8000),
    disciplina: clampText(disciplina, 100),
    origem: questaoId ? ("caderno" as const) : ("manual" as const),
    proxima_revisao: hoje,
    nivel_dominio: 0,
  };

  // Anexa colunas de imagem somente quando realmente fornecidas
  if (frenteImagemUrl && frenteImagemUrl.trim()) {
    row.frente_imagem_url = frenteImagemUrl.trim();
  }
  if (versoImagemUrl && versoImagemUrl.trim()) {
    row.verso_imagem_url = versoImagemUrl.trim();
  }

  if (questaoId) {
    row.questao_id = questaoId;
  }

  let { data, error } = await auth.supabase
    .from("flashcards")
    .insert(row)
    .select()
    .single();

  // Fallback caso as colunas de imagens ainda não tenham sido criadas no Supabase (código PGRST204 ou 42703)
  // Garante que o texto digitado pelo usuário seja salvo com sucesso!
  if (
    error &&
    (error.code === "PGRST204" || error.code === "42703") &&
    (row.frente_imagem_url || row.verso_imagem_url)
  ) {
    console.warn(
      "[revisao] Colunas de imagem não encontradas no banco. Salvando flashcard sem imagens como contingência...",
    );
    const fallbackRow = { ...row };
    delete fallbackRow.frente_imagem_url;
    delete fallbackRow.verso_imagem_url;
    const retry = await auth.supabase
      .from("flashcards")
      .insert(fallbackRow)
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  assertOk("insert manual flashcard", error);
  if (error || !data) return null;
  return data as Flashcard;
}

/* ------------------------------------------------------------------ */
/*  Perfil / Módulos                                                   */
/* ------------------------------------------------------------------ */

export async function loadPerfil(): Promise<PerfilUsuario | null> {
  const auth = await getAuthedClient();
  if (!auth) return null;

  const { data, error } = await auth.supabase
    .from("perfis")
    .select("*")
    .eq("user_id", auth.userId)
    .maybeSingle();
  if (error) {
    console.warn("[revisao] load perfil:", error.message);
    return null;
  }
  return data as PerfilUsuario | null;
}

export async function ensurePerfil(): Promise<PerfilUsuario | null> {
  const auth = await getAuthedClient();
  if (!auth) return null;

  // Tenta carregar
  const existing = await loadPerfil();
  if (existing) return existing;

  // Cria se não existe
  const { data, error } = await auth.supabase
    .from("perfis")
    .insert({ user_id: auth.userId })
    .select()
    .single();
  if (error) {
    console.warn("[revisao] ensure perfil:", error.message);
    return null;
  }
  return data as PerfilUsuario;
}

export async function setModuloAtivo(
  modulo: string,
  ativo: boolean,
): Promise<void> {
  const auth = await getAuthedClient();
  if (!auth) return;

  const perfil = await ensurePerfil();
  if (!perfil) return;

  const ativos = { ...perfil.modulos_ativos, [modulo]: ativo };

  const { error } = await auth.supabase
    .from("perfis")
    .update({ modulos_ativos: ativos })
    .eq("user_id", auth.userId);
  assertOk("set modulo ativo", error);
}

/* ------------------------------------------------------------------ */
/*  Estatísticas rápidas                                               */
/* ------------------------------------------------------------------ */

export interface RevisaoStats {
  totalQuestoes: number;
  porDisciplina: Record<string, number>;
  porBanca: Record<string, number>;
  porCausa: Record<string, number>;
  porResultado: Record<string, number>;
  flashcardsPendentes: number;
}

export async function getRevisaoStats(): Promise<RevisaoStats> {
  const auth = await getAuthedClient();
  const empty: RevisaoStats = {
    totalQuestoes: 0,
    porDisciplina: {},
    porBanca: {},
    porCausa: {},
    porResultado: {},
    flashcardsPendentes: 0,
  };
  if (!auth) return empty;

  const alive = await dbSupportsSoftDelete(auth.supabase);

  let questoesQuery = auth.supabase
    .from("questoes_caderno")
    .select("disciplina, banca, causa_erro, status_resultado")
    .eq("user_id", auth.userId);
  if (alive) questoesQuery = questoesQuery.is("deleted_at", null);

  let pendentesQuery = auth.supabase
    .from("flashcards")
    .select("id", { count: "exact", head: true })
    .eq("user_id", auth.userId)
    .lte("proxima_revisao", new Date().toISOString().slice(0, 10));
  if (alive) pendentesQuery = pendentesQuery.is("deleted_at", null);

  const [questoesRes, pendentesRes] = await Promise.all([
    questoesQuery,
    pendentesQuery,
  ]);

  const stats = { ...empty };
  if (questoesRes.data) {
    stats.totalQuestoes = questoesRes.data.length;
    for (const q of questoesRes.data) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = q as any;
      if (row.disciplina)
        stats.porDisciplina[row.disciplina] =
          (stats.porDisciplina[row.disciplina] || 0) + 1;
      if (row.banca)
        stats.porBanca[row.banca] = (stats.porBanca[row.banca] || 0) + 1;
      if (row.causa_erro)
        stats.porCausa[row.causa_erro] =
          (stats.porCausa[row.causa_erro] || 0) + 1;
      if (row.status_resultado)
        stats.porResultado[row.status_resultado] =
          (stats.porResultado[row.status_resultado] || 0) + 1;
    }
  }
  stats.flashcardsPendentes = pendentesRes.count ?? 0;
  return stats;
}

/* ------------------------------------------------------------------ */
/*  CRUD: Matérias cadastradas para Revisão                           */
/* ------------------------------------------------------------------ */

const LOCAL_STORAGE_KEY_MATERIAS = "foco_revisao_materias_v1";

export async function listMateriasRevisao(): Promise<MateriaRevisao[]> {
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY_MATERIAS);
      if (raw) {
        return JSON.parse(raw) as MateriaRevisao[];
      }
    } catch {}
  }

  const auth = await getAuthedClient();
  if (auth) {
    try {
      const perfil = await ensurePerfil();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const list = (perfil?.modulos_ativos as any)?.materias_revisao;
      if (Array.isArray(list) && list.length > 0) {
        if (typeof window !== "undefined") {
          localStorage.setItem(LOCAL_STORAGE_KEY_MATERIAS, JSON.stringify(list));
        }
        return list;
      }
    } catch {}
  }

  return [];
}

export async function addMateriaRevisao(
  nome: string,
): Promise<MateriaRevisao | null> {
  const trimmed = nome.trim();
  if (!trimmed) return null;

  const current = await listMateriasRevisao();
  // Duplicidade normalizada (acentos/caixa/espaços — ver label-utils):
  // reaproveita a existente em vez de criar um rótulo quase igual
  const exists = current.find(
    (m) => normalizeDeckLabel(m.nome) === normalizeDeckLabel(trimmed),
  );
  if (exists) return exists;

  const nova: MateriaRevisao = {
    id:
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : String(Date.now()),
    nome: trimmed,
    created_at: new Date().toISOString(),
  };

  const updated = [...current, nova];
  if (typeof window !== "undefined") {
    localStorage.setItem(LOCAL_STORAGE_KEY_MATERIAS, JSON.stringify(updated));
  }

  const auth = await getAuthedClient();
  if (auth) {
    try {
      const perfil = await ensurePerfil();
      const modulos = perfil?.modulos_ativos ?? { revisao: true };
      await auth.supabase
        .from("perfis")
        .update({
          modulos_ativos: {
            ...modulos,
            materias_revisao: updated,
          },
        })
        .eq("user_id", auth.userId);
    } catch (err) {
      console.warn("[revisao] sync materia supabase:", err);
    }
  }

  return nova;
}

export async function deleteMateriaRevisao(id: string): Promise<void> {
  const current = await listMateriasRevisao();
  const updated = current.filter((m) => m.id !== id);

  if (typeof window !== "undefined") {
    localStorage.setItem(LOCAL_STORAGE_KEY_MATERIAS, JSON.stringify(updated));
  }

  const auth = await getAuthedClient();
  if (auth) {
    try {
      const perfil = await ensurePerfil();
      const modulos = perfil?.modulos_ativos ?? { revisao: true };
      await auth.supabase
        .from("perfis")
        .update({
          modulos_ativos: {
            ...modulos,
            materias_revisao: updated,
          },
        })
        .eq("user_id", auth.userId);
    } catch (err) {
      console.warn("[revisao] delete materia supabase:", err);
    }
  }
}

/**
 * Renomeia uma matéria de Revisão. Para decks sintéticos (gerados de
 * matérias do sistema, questões do caderno ou flashcards, cujo id não
 * existe na lista manual), cria uma matéria manual com o novo nome para
 * persistir a renomeação.
 */
export async function renameMateriaRevisao(
  id: string,
  novoNome: string,
): Promise<MateriaRevisao | null> {
  const trimmed = novoNome.trim();
  if (!trimmed) return null;

  const current = await listMateriasRevisao();
  const existing = current.find((m) => m.id === id);

  // Deck sintético (sys-*, q-*, fc-*): não há entry manual — cria uma nova
  if (!existing) {
    return addMateriaRevisao(trimmed);
  }

  const target: MateriaRevisao = { ...existing, nome: trimmed };
  const updated = current.map((m) => (m.id === id ? target : m));

  if (typeof window !== "undefined") {
    localStorage.setItem(LOCAL_STORAGE_KEY_MATERIAS, JSON.stringify(updated));
  }

  const auth = await getAuthedClient();
  if (auth) {
    try {
      const perfil = await ensurePerfil();
      const modulos = perfil?.modulos_ativos ?? { revisao: true };
      await auth.supabase
        .from("perfis")
        .update({
          modulos_ativos: {
            ...modulos,
            materias_revisao: updated,
          },
        })
        .eq("user_id", auth.userId);
    } catch (err) {
      console.warn("[revisao] rename materia supabase:", err);
    }
  }

  return target;
}

/* ------------------------------------------------------------------ */
/*  Decks com Revisão Diária Pausada                                  */
/* ------------------------------------------------------------------ */

export const LOCAL_STORAGE_KEY_PAUSED_DECKS = "foco_revisao_decks_pausados_v1";

/** Retorna lista de nomes (em minúsculo) de decks com revisões diárias pausadas */
export function getPausedDeckNames(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY_PAUSED_DECKS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((s: string) => String(s).trim().toLowerCase()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

/** Verifica se determinado deck/matéria está pausado */
export function isDeckPaused(materiaNome?: string | null, customList?: string[]): boolean {
  if (!materiaNome) return false;
  const list = customList ?? getPausedDeckNames();
  const lower = materiaNome.trim().toLowerCase();
  return list.includes(lower);
}

let syncPausedDecksTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDecksToSync: string[] | null = null;

async function syncPausedDecksToCloud(list: string[]) {
  try {
    const auth = await getAuthedClient();
    if (!auth) return;
    const perfil = await ensurePerfil();
    const modulos = perfil?.modulos_ativos ?? { revisao: true };
    await auth.supabase
      .from("perfis")
      .update({
        modulos_ativos: {
          ...modulos,
          decks_pausados: list,
        },
      })
      .eq("user_id", auth.userId);
  } catch (err) {
    console.warn("[revisao] sync paused decks supabase:", err);
  }
}

/** Pausa ou retoma as revisões diárias de múltiplos decks de uma vez (operação atômica) */
export async function setDecksPaused(
  materiaNomes: string[],
  paused: boolean,
): Promise<string[]> {
  const current = getPausedDeckNames();
  const set = new Set(current);

  for (const name of materiaNomes) {
    const trimmed = (name || "").trim().toLowerCase();
    if (!trimmed) continue;
    if (paused) {
      set.add(trimmed);
    } else {
      set.delete(trimmed);
    }
  }

  const updated = Array.from(set);

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(
        LOCAL_STORAGE_KEY_PAUSED_DECKS,
        JSON.stringify(updated),
      );
      window.dispatchEvent(
        new CustomEvent("foco-paused-decks-changed", {
          detail: { pausedDecks: updated },
        }),
      );
    } catch {}
  }

  // Sincroniza em segundo plano no perfil Supabase com debounce para evitar race condition
  pendingDecksToSync = updated;
  if (syncPausedDecksTimer) {
    clearTimeout(syncPausedDecksTimer);
  }
  syncPausedDecksTimer = setTimeout(() => {
    if (pendingDecksToSync) {
      const payload = pendingDecksToSync;
      pendingDecksToSync = null;
      void syncPausedDecksToCloud(payload);
    }
  }, 350);

  return updated;
}

/** Pausa ou retoma as revisões diárias de um deck e sincroniza localmente e na nuvem */
export async function setDeckPaused(
  materiaNome: string,
  paused: boolean,
): Promise<string[]> {
  return setDecksPaused([materiaNome], paused);
}

/* ------------------------------------------------------------------ */
/*  Flashcards gerados por IA                                          */
/* ------------------------------------------------------------------ */

/** Insere flashcards gerados por IA em lote (sem questão vinculada). */
export async function addFlashcardsBatchIA(
  cards: AIGeneratedCard[],
  disciplina: string,
): Promise<Flashcard[]> {
  const auth = await getAuthedClient();
  if (!auth) return [];

  const rows = cards.map((c) => ({
    user_id: auth.userId,
    frente: clampText(c.frente, 1000),
    verso: clampText(c.verso, 2000),
    origem: "ia" as const,
    disciplina: clampText(disciplina, 100),
  }));

  const { data, error } = await auth.supabase
    .from("flashcards")
    .insert(rows)
    .select();
  assertOk("batch insert IA flashcards", error);

  return (data ?? []) as Flashcard[];
}

/** Conta gerações de IA nas últimas 24h para rate limiting na UI. */
export async function getAIGenerationsToday(): Promise<number> {
  const auth = await getAuthedClient();
  if (!auth) return 0;

  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await auth.supabase
    .from("ai_generation_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", auth.userId)
    .gte("created_at", oneDayAgo);

  if (error) {
    console.warn("[revisao] count ai generations:", error.message);
    return 0;
  }
  return count ?? 0;
}
