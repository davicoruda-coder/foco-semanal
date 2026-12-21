/* ------------------------------------------------------------------ */
/*  Tipos do módulo Revisão — isolados do restante do sistema          */
/* ------------------------------------------------------------------ */

/** Resultado da questão capturada. */
export type StatusResultado = "erro" | "chute" | "pegadinha";

/** Causa raiz do erro (tags rápidas). */
export type CausaErro = "atencao" | "teoria" | "interpretacao";

/**
 * Modo de variação da questão pela IA (geração de variantes para treino).
 * Valores em minúscula por convenção do banco — ver
 * supabase/migrate-questoes-exam-target.sql.
 */
export type AIVariationMode =
  | "none"
  | "permutation"
  | "semantic"
  | "hybrid";

/** Type guard: valida modo vindo de payload/UI/banco. */
export function isAIVariationMode(value: unknown): value is AIVariationMode {
  return (
    value === "none" ||
    value === "permutation" ||
    value === "semantic" ||
    value === "hybrid"
  );
}

/** Nível de domínio na revisão espaçada. */
export type NivelDominio = 0 | 1 | 2 | 3;

/** Labels amigáveis para UI. */
export const STATUS_RESULTADO_LABEL: Record<StatusResultado, string> = {
  erro: "Errei",
  chute: "Acertei no Chute",
  pegadinha: "Pegadinha da Banca",
};

export const CAUSA_ERRO_LABEL: Record<CausaErro, string> = {
  atencao: "Falta de Atenção",
  teoria: "Teoria / Conceito",
  interpretacao: "Interpretação",
};

export const NIVEL_DOMINIO_LABEL: Record<NivelDominio, string> = {
  0: "Novo",
  1: "Difícil",
  2: "Bom",
  3: "Dominado",
};

export const AI_VARIATION_MODE_LABEL: Record<AIVariationMode, string> = {
  none: "Exata (sem variação)",
  permutation: "Embaralhar alternativas",
  semantic: "Variação semântica (IA)",
  hybrid: "Adaptativo/Híbrido",
};

/** Bancas pré-sugeridas (autocomplete — campo livre). */
export const BANCAS_SUGERIDAS = [
  "FGV",
  "Cebraspe",
  "FCC",
  "Vunesp",
  "IBFC",
  "CESPE",
  "Quadrix",
  "IDECAN",
  "AOCP",
] as const;

/* ------------------------------------------------------------------ */
/*  Interfaces de dados                                                */
/* ------------------------------------------------------------------ */

export interface QuestaoCaderno {
  id: string;
  user_id: string;
  codigo_questao: string;
  link_questao: string;
  link_video: string;
  enunciado_texto: string;
  banca: string;
  disciplina: string;
  assunto: string;
  status_resultado: StatusResultado;
  causa_erro: CausaErro;
  aprendizado_chave: string;
  /** Questão-alvo de prova: priorizada em estatísticas e variantes por IA. */
  is_exam_target: boolean;
  /** Modo de variação por IA desta questão (default "none"). */
  ai_variation_mode: AIVariationMode;
  created_at: string;
}

export interface MateriaRevisao {
  id: string;
  nome: string;
  created_at: string;
}

export interface Flashcard {
  id: string;
  questao_id?: string | null;
  user_id: string;
  frente: string;
  verso: string;
  frente_imagem_url?: string | null;
  verso_imagem_url?: string | null;
  proxima_revisao: string; // "YYYY-MM-DD"
  nivel_dominio: NivelDominio;
  created_at: string;
  questao?: QuestaoCaderno;
  origem?: "caderno" | "ia" | "manual";
  disciplina?: string; // usado para cards de IA (sem questão vinculada)
}

/** Card gerado pela IA antes de ser salvo no banco. */
export interface AIGeneratedCard {
  frente: string;
  verso: string;
}

export interface PerfilUsuario {
  id: string;
  user_id: string;
  nome: string | null;
  concurso_alvo: string | null;
  plano: "free" | "pro" | "pro_ai";
  api_key_custom: string | null;
  modulos_ativos: {
    revisao: boolean;
    [key: string]: boolean;
  };
  created_at: string;
}

/* ------------------------------------------------------------------ */
/*  Payload para criação (Quick Capture)                               */
/* ------------------------------------------------------------------ */

export interface QuickCapturePayload {
  codigo_questao?: string;
  link_questao?: string;
  link_video?: string;
  enunciado_texto?: string;
  banca: string;
  disciplina: string;
  assunto: string;
  status_resultado: StatusResultado;
  causa_erro: CausaErro;
  aprendizado_chave: string;
  criar_flashcard?: boolean;
  /** Marca como questão-alvo de prova (default: false). */
  is_exam_target?: boolean;
  /** Modo de variação por IA desta questão (default: "none"). */
  ai_variation_mode?: AIVariationMode;
}

/* ------------------------------------------------------------------ */
/*  Filtros para listagem do caderno                                   */
/* ------------------------------------------------------------------ */

export interface CadernoFilters {
  banca?: string;
  disciplina?: string;
  assunto?: string;
  status_resultado?: StatusResultado;
  causa_erro?: CausaErro;
  search?: string;
}
