-- =============================================================
-- Migration: Questões-alvo de prova + Modo de variação por IA
-- Tabela: questoes_caderno (Caderno de Erros)
--
-- Segurança (auditoria antes de rodar):
--   - sem perda de dados: nenhum DROP de coluna/tabela, sem TRUNCATE
--   - NOT NULL + DEFAULT → linhas existentes preenchidas sem downtime
--   - o único DROP é o CHECK nomeado de ai_variation_mode, trocado pela
--     versão ampliada com 'hybrid' — como os valores antigos são
--     subconjunto dos novos, a revalidação das linhas sempre passa
--   - idempotente: pode ser reexecutada com segurança
--
-- Executar no Supabase SQL Editor (Dashboard → SQL → New query)
-- (mesmo fluxo de revisao-ai-migration.sql / migrate-revisao-soft-delete.sql)
-- =============================================================

-- 1. Questão-alvo de prova: priorizada em estatísticas, simulados e
--    na geração de variantes por IA. Retrocompatível: registros
--    existentes ficam com false (não são alvo por padrão).
ALTER TABLE public.questoes_caderno
  ADD COLUMN IF NOT EXISTS is_exam_target BOOLEAN NOT NULL DEFAULT false;

-- 2. Modo de variação desta questão pela IA — mesmo padrão do campo
--    `origem` dos flashcards (ver revisao-ai-migration.sql):
--      'none'        = desativado (padrão seguro)
--      'permutation' = troca valores/contexto mantendo a estrutura
--      'semantic'    = reescrita semântica do enunciado
--      'hybrid'      = adaptativo/híbrido (combina permutação e semântica)
ALTER TABLE public.questoes_caderno
  ADD COLUMN IF NOT EXISTS ai_variation_mode TEXT NOT NULL DEFAULT 'none';

-- 2b. CHECK do modo definido FORA do ADD COLUMN: em bancos onde a coluna
--     já existe (versão anterior desta migration), ADD COLUMN IF NOT EXISTS
--     é no-op e o constraint antigo continuaria sem 'hybrid'. A troca abaixo
--     com nome fixo cobre os dois casos (banco novo e banco já migrado)
--     sem duplicar o constraint.
ALTER TABLE public.questoes_caderno
  DROP CONSTRAINT IF EXISTS questoes_caderno_ai_variation_mode_valid;
ALTER TABLE public.questoes_caderno
  ADD CONSTRAINT questoes_caderno_ai_variation_mode_valid
  CHECK (ai_variation_mode IN ('none', 'permutation', 'semantic', 'hybrid'));

-- 3. Índice parcial para listagens/filtros por questão-alvo
--    (consulta futura do caderno: "só questões-alvo de prova")
CREATE INDEX IF NOT EXISTS questoes_caderno_exam_target_idx
  ON public.questoes_caderno (user_id)
  WHERE is_exam_target;
