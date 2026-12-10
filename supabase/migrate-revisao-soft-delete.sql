-- =============================================================
-- Soft-delete + purge físico para o módulo Revisão
-- (Caderno de Erros + Flashcards)
--
-- Segue o padrão de migrate-soft-delete.sql:
--   - o app marca deleted_at (nunca .delete() no dia a dia)
--   - linhas mortas são purgadas fisicamente após 30 dias
--
-- Executar no Supabase SQL Editor (Dashboard → SQL → New query)
-- =============================================================

-- 1) Colunas de soft-delete + índices
alter table public.questoes_caderno add column if not exists deleted_at timestamptz;
alter table public.flashcards      add column if not exists deleted_at timestamptz;

-- Leitura do dia a dia (só linhas vivas) — mesmo padrão das demais tabelas
create index if not exists questoes_caderno_user_alive_idx
  on public.questoes_caderno (user_id) where deleted_at is null;
create index if not exists flashcards_user_alive_idx
  on public.flashcards (user_id) where deleted_at is null;
-- Consulta do "deck do dia" (user_id + proxima_revisao) em linhas vivas
create index if not exists flashcards_revisao_alive_idx
  on public.flashcards (user_id, proxima_revisao) where deleted_at is null;
-- Varredura do purge (só linhas mortas)
create index if not exists questoes_caderno_deleted_idx
  on public.questoes_caderno (deleted_at) where deleted_at is not null;
create index if not exists flashcards_deleted_idx
  on public.flashcards (deleted_at) where deleted_at is not null;

-- 2) Soft-cascade: questão marcada como excluída → flashcards filhos também
--    (mesma garantia do ON DELETE CASCADE, sem perder a linha para recuperação)
create or replace function public.flashcards_soft_cascade()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.flashcards
     set deleted_at = new.deleted_at
   where questao_id = new.id
     and deleted_at is null;
  return new;
end;
$$;

drop trigger if exists flashcards_soft_cascade_trg on public.questoes_caderno;
create trigger flashcards_soft_cascade_trg
  after update of deleted_at on public.questoes_caderno
  for each row
  when (old.deleted_at is null and new.deleted_at is not null)
  execute function public.flashcards_soft_cascade();

-- 3) RLS no padrão do schema.sql: só authenticated + gate de acesso
--    (antes as policies de revisão valiam para qualquer role e sem o gate)
grant execute on function public.current_user_has_access() to authenticated;

drop policy if exists questoes_select on public.questoes_caderno;
create policy questoes_select on public.questoes_caderno
  for select to authenticated
  using (user_id = auth.uid() and public.current_user_has_access());

drop policy if exists questoes_insert on public.questoes_caderno;
create policy questoes_insert on public.questoes_caderno
  for insert to authenticated
  with check (user_id = auth.uid() and public.current_user_has_access());

drop policy if exists questoes_update on public.questoes_caderno;
create policy questoes_update on public.questoes_caderno
  for update to authenticated
  using (user_id = auth.uid() and public.current_user_has_access())
  with check (user_id = auth.uid() and public.current_user_has_access());

drop policy if exists questoes_delete on public.questoes_caderno;
create policy questoes_delete on public.questoes_caderno
  for delete to authenticated
  using (user_id = auth.uid() and public.current_user_has_access());

drop policy if exists flashcards_select on public.flashcards;
create policy flashcards_select on public.flashcards
  for select to authenticated
  using (user_id = auth.uid() and public.current_user_has_access());

drop policy if exists flashcards_insert on public.flashcards;
create policy flashcards_insert on public.flashcards
  for insert to authenticated
  with check (user_id = auth.uid() and public.current_user_has_access());

drop policy if exists flashcards_update on public.flashcards;
create policy flashcards_update on public.flashcards
  for update to authenticated
  using (user_id = auth.uid() and public.current_user_has_access())
  with check (user_id = auth.uid() and public.current_user_has_access());

drop policy if exists flashcards_delete on public.flashcards;
create policy flashcards_delete on public.flashcards
  for delete to authenticated
  using (user_id = auth.uid() and public.current_user_has_access());

-- 4) Purge físico com retenção de 30 dias (soft-delete não cresce sem limite)
create or replace function public.purge_soft_deleted()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Módulo Revisão (flashcards antes das questões: há FK entre elas)
  delete from public.flashcards
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  delete from public.questoes_caderno
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  -- Entidades principais (filhos antes dos pais)
  delete from public.sticky_notes
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  delete from public.note_columns
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  delete from public.reminders
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  delete from public.week_blocks
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  delete from public.focus_timers
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  delete from public.subjects
   where deleted_at is not null and deleted_at < now() - interval '30 days';
end;
$$;

-- Só o agendador/owner executa; nunca clientes do app
revoke execute on function public.purge_soft_deleted() from public, anon, authenticated;

-- 5) Agendamento diário (requer pg_cron habilitado no projeto).
--    Sem pg_cron: rode `select public.purge_soft_deleted();` manualmente
--    (mensal é suficiente — os índices parciais mantêm as consultas baratas).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where job_name = 'foco-purge-soft-deleted') then
      perform cron.unschedule('foco-purge-soft-deleted');
    end if;
    perform cron.schedule(
      'foco-purge-soft-deleted',
      '30 3 * * *',
      'select public.purge_soft_deleted();'
    );
  else
    raise notice 'pg_cron não está habilitado: agende public.purge_soft_deleted() manualmente.';
  end if;
end $$;
