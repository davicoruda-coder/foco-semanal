<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Foco Semanal (FocoHub)

PWA de organização de estudos: grade semanal, ciclo de matérias, timers, lembretes, revisão (flashcards + repetição espaçada) e estatísticas. UI em pt-BR.

## Stack

- **Next.js 16 (App Router) + React 19 + TypeScript strict** — middleware é `src/proxy.ts` (renomeado no Next 16), não `middleware.ts`
- **Tailwind CSS 4** (`@tailwindcss/postcss`), tema via CSS vars em `src/app/globals.css` (tokens em `DESIGN.md`)
- **Supabase** — auth (e-mail/senha, acesso só por convite), Postgres, storage de imagens
- **IA via OpenRouter** — rotas server-side em `src/app/api/*`; config vinda da tabela `system_settings` ou env; chaves nunca no client
- **PWA** — `public/sw.js`, `src/app/manifest.ts`
- Libs auxiliares: `date-fns`, `lucide-react`, `katex`, `jspdf`, `pdfjs-dist`
- Deploy: Vercel

## Mapa de pastas

- `src/app/` — App Router
  - `(app)/` — área autenticada (layout = `AppShell`): páginas `hoje`, `semana`, `materias`, `estatisticas`, `temporizadores`, `lembretes`, `agenda`, `revisao`, `ajustes`, `configuracoes`, `ajuda`
  - `login/`, `redefinir-senha/`, `privacidade/`, `termos/` — páginas públicas
  - `api/` — rotas server: `revisao/*` (flashcards, quiz, tira-dúvidas), `ciclo/*`, `estatisticas/analise-ia`, `access/invite`, `account/delete`, `admin/ai-settings`
- `src/proxy.ts` — refresh do cookie de auth + redirect de não autenticados para `/login`
- `src/components/` — `"use client"`; `AppProvider` (estado global), `AppShell`, subpastas `revisao/`, `ajustes/`, `estatisticas/`
- `src/lib/` — lógica sem UI
  - `types.ts` — tipos de domínio (Subject, WeekBlock, Reminder, AppData…)
  - `utils.ts` — helpers do ciclo de matérias (normalize*, resetDailyStatus…)
  - `env.ts`, `backup.ts`, `focus-log.ts`, `session-block.ts`, `demo-store.ts`
  - `supabase/` — `client`, `server`, `admin` (service role), `sync` (persistência com soft-delete), `access`, `focus-sync`
  - `ai/` — `client` (getEffectiveAIConfig, checkUserQuota, callAIUniversal), `providers`, `json`
  - `revisao/` — `revisao-store` (CRUD Supabase), `spaced-repetition`, `pdf-extract`, `image-upload`, `quiz-store`
- `supabase/` — `schema.sql` + migrações `migrate-*.sql`
- `public/` — `sw.js`, ícones PWA e de matérias
- Raiz: `README.md`, `PRODUCT.md` (escopo), `SETUP.md` (instalação), `DESIGN.md` (sistema visual)

## Comandos

```bash
npm run dev      # desenvolvimento (http://localhost:3000)
npm run build    # build de produção (roda o type-check do Next)
npm start        # servir build de produção
npm run lint     # eslint
```

Não há suite de testes. `.env.local` (ver `.env.example`): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `OPENROUTER_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (as duas últimas só no servidor/Vercel).

## Convenções

- Import alias `@/*` → `src/*`; usar `import type` para tipos
- Estado global via React Context (`AppProvider`, `RevisaoProvider`, `TimerRuntimeProvider`); dados principais na nuvem, timers/tema em `localStorage` (chaves com prefixo `foco_`/`foco_semanal_`)
- Persistência Supabase sempre com **soft-delete** (ver `SoftDeleteTable` em `src/lib/supabase/sync.ts`); stores fazem lazy import do client
- Dados vindos do banco/externos passam por funções `normalize*` antes de entrar no estado
- Rotas de IA: sempre server-side, com `checkUserQuota`/`recordAIUsage`, respostas em JSON validado (`src/lib/ai/json.ts`)
- Comentários e strings de UI em pt-BR; identificadores de código em inglês
- Segurança: CSP e headers em `next.config.ts`; paths de redirect validados com `safeNextPath`
- Validar alterações com `npx tsc --noEmit && npm run lint` antes de concluir (e `npm run build` em mudanças estruturais)
