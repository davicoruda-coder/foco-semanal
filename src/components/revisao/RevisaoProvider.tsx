"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  QuestaoCaderno,
  Flashcard,
  PerfilUsuario,
  QuickCapturePayload,
  CadernoFilters,
  MateriaRevisao,
  AIGeneratedCard,
} from "@/lib/revisao/types";
import * as revisaoStore from "@/lib/revisao/revisao-store";
import type { RevisaoStats } from "@/lib/revisao/revisao-store";
import { calcularProximaRevisao } from "@/lib/revisao/spaced-repetition";
import { filterDeckCards } from "@/lib/revisao/deck-utils";
import { normalizeDeckLabel, type DeckLabelInfo } from "@/lib/revisao/label-utils";
import { useApp } from "@/components/AppProvider";
import { normalizeRotation } from "@/lib/utils";

const LOCAL_STORAGE_KEY_HIDDEN_MATERIAS = "foco_revisao_materias_hidden_v1";

// Nomes genéricos de contêiner de rodízio — não são rótulos de estudo
// (mesma exclusão da listagem combinada de matérias, já normalizada)
const GENERIC_ROTATION_PARENT_KEYS = new Set(["revisao", "ciclo", "rodizio"]);

/**
 * Nomes arquivados como foram guardados (caixa original nas entradas
 * novas; entradas legadas ficam em minúsculas) — para exibir bem o
 * aviso de duplicidade "Já existe: **Nome**".
 */
function getHiddenMateriaRawNames(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY_HIDDEN_MATERIAS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((s: unknown) => String(s)).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function getHiddenMateriaNames(): Set<string> {
  return new Set(getHiddenMateriaRawNames().map((s) => s.toLowerCase()));
}

function addHiddenMateriaName(nome: string) {
  if (typeof window === "undefined") return;
  try {
    // Guarda com a caixa original para exibir bem em avisos de duplicidade
    const raw = getHiddenMateriaRawNames();
    const lower = nome.toLowerCase();
    if (!raw.some((r) => r.toLowerCase() === lower)) {
      raw.push(nome);
      localStorage.setItem(LOCAL_STORAGE_KEY_HIDDEN_MATERIAS, JSON.stringify(raw));
    }
  } catch {}
}

function removeHiddenMateriaName(nome: string) {
  if (typeof window === "undefined") return;
  try {
    const lower = nome.toLowerCase();
    const updated = getHiddenMateriaRawNames().filter(
      (r) => r.toLowerCase() !== lower,
    );
    localStorage.setItem(LOCAL_STORAGE_KEY_HIDDEN_MATERIAS, JSON.stringify(updated));
  } catch {}
}

/* ------------------------------------------------------------------ */
/*  Context shape                                                      */
/* ------------------------------------------------------------------ */

type RevisaoContextValue = {
  ready: boolean;
  perfil: PerfilUsuario | null;
  moduloAtivo: boolean;

  // Caderno
  questoes: QuestaoCaderno[];
  questoesLoading: boolean;
  addQuestao: (
    p: QuickCapturePayload,
  ) => Promise<{ ok: boolean; count?: number; aiError?: string } | boolean>;
  updateQuestao: (
    id: string,
    updates: Partial<QuickCapturePayload>,
  ) => Promise<boolean>;
  deleteQuestao: (id: string) => Promise<void>;
  reloadQuestoes: (filters?: CadernoFilters) => Promise<void>;

  // Flashcards
  flashcardsDoDia: (Flashcard & { questao?: QuestaoCaderno })[];
  flashcardsLoading: boolean;
  allFlashcards: (Flashcard & { questao?: QuestaoCaderno })[];
  responderFlashcard: (
    id: string,
    nivelAtual: 0 | 1 | 2 | 3,
    resposta: "errei" | "dificil" | "bom" | "facil",
  ) => Promise<void>;
  updateFlashcard: (
    id: string,
    updates: {
      frente?: string;
      verso?: string;
      frente_imagem_url?: string | null;
      verso_imagem_url?: string | null;
    },
  ) => Promise<boolean>;
  deleteFlashcard: (id: string) => Promise<boolean>;
  /**
   * Exclui um deck por completo: todos os flashcards (soft-delete + limpeza
   * das imagens do Storage) e a matéria em si. Não deixa cards órfãos.
   */
  deleteDeckCompletely: (
    materia: MateriaRevisao,
    cardIds: string[],
  ) => Promise<boolean>;
  addFlashcardManual: (
    disciplina: string,
    frente: string,
    verso: string,
    questaoId?: string,
    frenteImagemUrl?: string | null,
    versoImagemUrl?: string | null,
  ) => Promise<Flashcard | null>;
  reloadFlashcards: () => Promise<void>;

  // Decks Pausados
  pausedDecks: Set<string>;
  isDeckPaused: (nome?: string | null) => boolean;
  togglePauseDeck: (nome: string) => Promise<boolean>;
  setDeckPaused: (nome: string, paused: boolean) => Promise<void>;

  // Matérias
  materias: MateriaRevisao[];
  materiasLoading: boolean;
  addMateria: (nome: string) => Promise<MateriaRevisao | null>;
  /**
   * Todos os rótulos de matéria/deck conhecidos — inclui pausados e
   * arquivados — para a checagem unificada de duplicidade
   * (ver findDeckLabelConflicts em label-utils).
   */
  deckLabelCandidates: DeckLabelInfo[];
  /**
   * Renomeia um deck: atualiza a matéria (criando uma manual quando o deck
   * é sintético), a disciplina dos flashcards vinculados (regra do
   * filterDeckCards) e as referências de decks pausados e nomes ocultos,
   * para o deck antigo não ser recriado ao recarregar. Retorna a matéria
   * renomeada ou null se o novo nome for inválido/já existir.
   */
  renameDeck: (
    materia: MateriaRevisao,
    novoNome: string,
  ) => Promise<MateriaRevisao | null>;
  reloadMaterias: () => Promise<void>;

  // Stats
  stats: RevisaoStats | null;
  reloadStats: () => Promise<void>;

  // Module toggle
  setModuloAtivo: (ativo: boolean) => Promise<void>;

  // IA
  generateFlashcardsIA: (
    texto: string,
    disciplina: string,
  ) => Promise<{ ok: boolean; cards?: AIGeneratedCard[]; count?: number; remaining?: number | null; error?: string }>;
  aiGenerationsToday: number;
  aiGenerating: boolean;
  aiConfig: {
    configured: boolean;
    isMaster: boolean;
    limitEnabled: boolean;
    dailyLimit: number;
    remaining: number | null;
    model?: string;
  } | null;
  reloadAIConfig: () => Promise<void>;
};

const RevisaoContext = createContext<RevisaoContextValue | null>(null);

export function useRevisao() {
  const ctx = useContext(RevisaoContext);
  if (!ctx)
    throw new Error("useRevisao deve ser usado dentro de <RevisaoProvider>");
  return ctx;
}

/* ------------------------------------------------------------------ */
/*  Provider                                                           */
/* ------------------------------------------------------------------ */

export function RevisaoProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [perfil, setPerfil] = useState<PerfilUsuario | null>(null);
  const [questoes, setQuestoes] = useState<QuestaoCaderno[]>([]);
  const [questoesLoading, setQuestoesLoading] = useState(false);
  const [allFlashcards, setAllFlashcards] = useState<
    (Flashcard & { questao?: QuestaoCaderno })[]
  >([]);
  const [flashcardsLoading, setFlashcardsLoading] = useState(false);
  const [flashcardsLoaded, setFlashcardsLoaded] = useState(false);
  const [pausedDecks, setPausedDecks] = useState<Set<string>>(() => {
    return new Set(revisaoStore.getPausedDeckNames());
  });

  // Deck do dia derivado de allFlashcards (elimina a 2ª consulta ao banco).
  // Mesmas regras da query anterior: proxima_revisao <= hoje (card sem data
  // conta como "hoje", como nos updates otimistas), decks pausados fora e
  // ordenação por proxima_revisao crescente (card sem data primeiro).
  const flashcardsDoDia = useMemo(() => {
    const hoje = new Date().toISOString().slice(0, 10);
    return allFlashcards
      .filter((c) => !c.proxima_revisao || c.proxima_revisao <= hoje)
      .filter((c) => {
        const disc = (c.questao?.disciplina || c.disciplina || "").trim().toLowerCase();
        return !disc || !pausedDecks.has(disc);
      })
      .sort(
        (a, b) => (a.proxima_revisao || "").localeCompare(b.proxima_revisao || ""),
      );
  }, [allFlashcards, pausedDecks]);
  const [materias, setMaterias] = useState<MateriaRevisao[]>([]);
  const [materiasLoading, setMateriasLoading] = useState(false);
  const [stats, setStats] = useState<RevisaoStats | null>(null);
  const [aiConfig, setAIConfig] = useState<{
    configured: boolean;
    isMaster: boolean;
    limitEnabled: boolean;
    dailyLimit: number;
    remaining: number | null;
    model?: string;
  } | null>(null);
  const { data: appData } = useApp();
  const [hiddenNames, setHiddenNames] = useState<Set<string>>(() =>
    getHiddenMateriaNames(),
  );
  const [aiGenerationsToday, setAIGenerationsToday] = useState(0);
  const [aiGenerating, setAIGenerating] = useState(false);

  const moduloAtivo = perfil?.modulos_ativos?.revisao ?? true;

  // Combina as matérias salvas da revisão com as matérias e rodízios cadastrados no sistema
  const combinedMaterias = useMemo(() => {
    const map = new Map<string, MateriaRevisao>();

    // 1. Matérias manuais salvas em Revisão
    for (const m of materias || []) {
      const nome = typeof m?.nome === "string" ? m.nome.trim() : "";
      const key = nome.toLowerCase();
      if (nome && !hiddenNames.has(key) && !map.has(key)) {
        map.set(key, { ...m, nome });
      }
    }

    // 2. Matérias e disciplinas do sistema (FocoHub)
    for (const s of appData?.subjects || []) {
      const rot = normalizeRotation(s?.rotation);
      if (rot && Array.isArray(rot.items) && rot.items.length > 0) {
        for (const it of rot.items) {
          const nome = typeof it?.name === "string" ? it.name.trim() : "";
          const key = nome.toLowerCase();
          if (nome && !hiddenNames.has(key) && !map.has(key)) {
            map.set(key, {
              id: `sys-rot-${it.id || key}`,
              nome,
              created_at: new Date().toISOString(),
            });
          }
        }
        // Se a matéria pai com rodízio não tiver nome genérico ("revisão", "ciclo", "rodízio")
        const parentNome = typeof s?.name === "string" ? s.name.trim() : "";
        const parentKey = parentNome.toLowerCase();
        if (
          parentNome &&
          parentKey !== "revisão" &&
          parentKey !== "revisao" &&
          parentKey !== "ciclo" &&
          parentKey !== "rodízio" &&
          parentKey !== "rodizio" &&
          !hiddenNames.has(parentKey) &&
          !map.has(parentKey)
        ) {
          map.set(parentKey, {
            id: `sys-sub-${s.id || parentKey}`,
            nome: parentNome,
            created_at: new Date().toISOString(),
          });
        }
      } else {
        const nome = typeof s?.name === "string" ? s.name.trim() : "";
        const key = nome.toLowerCase();
        if (nome && !hiddenNames.has(key) && !map.has(key)) {
          map.set(key, {
            id: `sys-sub-${s?.id || key}`,
            nome,
            created_at: new Date().toISOString(),
          });
        }
      }
    }

    // 3. Disciplinas de questões já registradas no caderno
    for (const q of questoes || []) {
      const nome = typeof q?.disciplina === "string" ? q.disciplina.trim() : "";
      if (nome) {
        const key = nome.toLowerCase();
        if (!hiddenNames.has(key) && !map.has(key)) {
          map.set(key, {
            id: `q-${key}`,
            nome,
            created_at: q.created_at || new Date().toISOString(),
          });
        }
      }
    }

    // 4. Disciplinas de flashcards (manuais, IA ou tira-dúvidas)
    for (const f of allFlashcards || []) {
      const rawNome =
        typeof f?.disciplina === "string"
          ? f.disciplina
          : typeof f?.questao?.disciplina === "string"
            ? f.questao.disciplina
            : "";
      const nome = rawNome.trim();
      if (nome) {
        const key = nome.toLowerCase();
        if (!hiddenNames.has(key) && !map.has(key)) {
          map.set(key, {
            id: `fc-${key}`,
            nome,
            created_at: f?.created_at || new Date().toISOString(),
          });
        }
      }
    }

    return Array.from(map.values()).sort((a, b) =>
      (a?.nome || "").localeCompare(b?.nome || "", "pt-BR"),
    );
  }, [materias, appData?.subjects, questoes, allFlashcards, hiddenNames]);

  /**
   * Fonte única da checagem de duplicidade de rótulos (matéria/deck):
   * matérias manuais + matérias/rodízios do sistema + disciplinas de
   * questões/flashcards + nomes arquivados — com flags de pausado/
   * arquivado. Diferente de `materias` (visível), inclui rótulos
   * ocultos: nunca deixar recriar um deck existente, mesmo pausado ou
   * já excluído. Chaves normalizadas (ver normalizeDeckLabel), com a
   * caixa original preservada para exibir no aviso "Já existe: **X**".
   */
  const deckLabelCandidates = useMemo<DeckLabelInfo[]>(() => {
    const map = new Map<string, DeckLabelInfo>();

    const add = (rawNome: unknown) => {
      const nome = typeof rawNome === "string" ? rawNome.trim() : "";
      if (!nome) return;
      const key = normalizeDeckLabel(nome);
      if (!key || map.has(key)) return;
      map.set(key, {
        nome,
        paused: pausedDecks.has(nome.toLowerCase()),
        archived: hiddenNames.has(nome.toLowerCase()),
      });
    };

    // 1. Matérias manuais salvas em Revisão
    for (const m of materias || []) add(m?.nome);

    // 2. Matérias e rodízios do sistema (FocoHub) — mesmas exclusões da
    //    listagem combinada (nomes genéricos de contêiner de rodízio)
    for (const s of appData?.subjects || []) {
      const rot = normalizeRotation(s?.rotation);
      if (rot && Array.isArray(rot.items) && rot.items.length > 0) {
        for (const it of rot.items) add(it?.name);
        const parentNome = typeof s?.name === "string" ? s.name.trim() : "";
        if (
          parentNome &&
          !GENERIC_ROTATION_PARENT_KEYS.has(normalizeDeckLabel(parentNome))
        ) {
          add(parentNome);
        }
      } else {
        add(s?.name);
      }
    }

    // 3. Disciplinas de questões já registradas no caderno
    for (const q of questoes || []) add(q?.disciplina);

    // 4. Disciplinas de flashcards (IA/manual e de questões vinculadas)
    for (const f of allFlashcards || []) {
      add(f?.disciplina);
      if (f?.questao) add(f.questao.disciplina);
    }

    // 5. Nomes arquivados (decks excluídos) — caixa original quando
    //    disponível; entradas legadas ficam em minúsculas
    for (const n of getHiddenMateriaRawNames()) add(n);

    return Array.from(map.values()).sort((a, b) =>
      a.nome.localeCompare(b.nome, "pt-BR"),
    );
  }, [
    materias,
    appData?.subjects,
    questoes,
    allFlashcards,
    hiddenNames,
    pausedDecks,
  ]);

  /* ---- Boot: carregar perfil e decks pausados ---- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const store = revisaoStore;
        const p = await store.ensurePerfil();
        if (!cancelled) {
          setPerfil(p);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const cloudPaused = (p?.modulos_ativos as any)?.decks_pausados;
          if (Array.isArray(cloudPaused) && cloudPaused.length > 0) {
            const currentLocal = store.getPausedDeckNames();
            const merged = Array.from(
              new Set([
                ...currentLocal,
                ...cloudPaused.map((s: string) =>
                  String(s).trim().toLowerCase(),
                ),
              ]),
            );
            if (typeof window !== "undefined") {
              try {
                localStorage.setItem(
                  store.LOCAL_STORAGE_KEY_PAUSED_DECKS,
                  JSON.stringify(merged),
                );
              } catch {}
            }
            setPausedDecks(new Set(merged));
          }
        }
      } catch (err) {
        console.warn("[revisao] boot perfil:", err);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Ouvinte de sincronização de decks pausados (entre abas ou com tela de matérias)
  useEffect(() => {
    const handlePausedChanged = (e: Event) => {
      const custom = e as CustomEvent<{ pausedDecks: string[] }>;
      if (Array.isArray(custom.detail?.pausedDecks)) {
        setPausedDecks(new Set(custom.detail.pausedDecks));
      } else {
        setPausedDecks(new Set(revisaoStore.getPausedDeckNames()));
      }
    };
    window.addEventListener("foco-paused-decks-changed", handlePausedChanged);
    return () => {
      window.removeEventListener(
        "foco-paused-decks-changed",
        handlePausedChanged,
      );
    };
  }, []);

  const isDeckPaused = useCallback(
    (nome?: string | null) => {
      if (!nome) return false;
      return pausedDecks.has(nome.trim().toLowerCase());
    },
    [pausedDecks],
  );

  const togglePauseDeck = useCallback(
    async (nome: string) => {
      const trimmed = nome.trim().toLowerCase();
      const next = !pausedDecks.has(trimmed);
      const updated = await revisaoStore.setDeckPaused(nome, next);
      setPausedDecks(new Set(updated));
      return next;
    },
    [pausedDecks],
  );

  const handleSetDeckPaused = useCallback(
    async (nome: string, paused: boolean) => {
      const updated = await revisaoStore.setDeckPaused(nome, paused);
      setPausedDecks(new Set(updated));
    },
    [],
  );

  /* ---- Caderno ---- */
  const reloadQuestoes = useCallback(async (filters?: CadernoFilters) => {
    setQuestoesLoading(true);
    try {
      const store = revisaoStore;
      const data = await store.listQuestoes(filters);
      setQuestoes(data);
    } catch (err) {
      console.warn("[revisao] load questoes:", err);
    } finally {
      setQuestoesLoading(false);
    }
  }, []);

  const handleAddQuestao = useCallback(
    async (
      payload: QuickCapturePayload,
    ): Promise<{ ok: boolean; count?: number; aiError?: string } | boolean> => {
      try {
        const store = revisaoStore;
        const result = await store.addQuestao(payload);
        if (result) {
          setQuestoes((prev) => [result.questao, ...prev]);
          const newCards =
            result.flashcards && result.flashcards.length > 0
              ? result.flashcards
              : result.flashcard
                ? [result.flashcard]
                : [];
          // O deck do dia deriva de allFlashcards — basta o prepend aqui
          if (newCards.length > 0) {
            setAllFlashcards((prev) => [...newCards, ...prev]);
          }
          return {
            ok: true,
            count: result.count ?? newCards.length,
            aiError: result.aiError,
          };
        }
        return false;
      } catch (err) {
        console.warn("[revisao] add questao:", err);
        return false;
      }
    },
    [],
  );

  const handleUpdateQuestao = useCallback(
    async (
      id: string,
      updates: Partial<QuickCapturePayload>,
    ): Promise<boolean> => {
      try {
        const store = revisaoStore;
        await store.updateQuestao(id, updates);
        setQuestoes((prev) =>
          prev.map((q) => (q.id === id ? { ...q, ...updates } : q)),
        );
        return true;
      } catch (err) {
        console.warn("[revisao] update questao:", err);
        return false;
      }
    },
    [],
  );

  const handleDeleteQuestao = useCallback(async (id: string) => {
    try {
      const store = revisaoStore;
      await store.deleteQuestao(id);
      setQuestoes((prev) => prev.filter((q) => q.id !== id));
      // A questão desativa os cards vinculados — limpa a listagem completa
      // (o deck do dia deriva dela e acompanha automaticamente)
      setAllFlashcards((prev) => prev.filter((f) => f.questao_id !== id));
    } catch (err) {
      console.warn("[revisao] delete questao:", err);
    }
  }, []);

  /* ---- Flashcards ---- */
  const reloadFlashcards = useCallback(async () => {
    setFlashcardsLoading(true);
    try {
      const store = revisaoStore;
      // Uma única consulta: o deck do dia é derivado no cliente (memo)
      const todos = await store.listFlashcards();
      setAllFlashcards(todos);
      setFlashcardsLoaded(true);
    } catch (err) {
      console.warn("[revisao] load flashcards:", err);
    } finally {
      setFlashcardsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (flashcardsLoaded && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("foco-flashcards-count-changed", {
          detail: { count: flashcardsDoDia.length },
        }),
      );
    }
  }, [flashcardsLoaded, flashcardsDoDia.length]);

  /* ---- Matérias ---- */
  const reloadMaterias = useCallback(async () => {
    setMateriasLoading(true);
    try {
      const store = revisaoStore;
      const list = await store.listMateriasRevisao();
      setMaterias(list);
    } catch (err) {
      console.warn("[revisao] load materias:", err);
    } finally {
      setMateriasLoading(false);
    }
  }, []);

  const handleAddMateria = useCallback(async (nome: string) => {
    const trimmed = nome.trim();
    if (!trimmed) return null;
    removeHiddenMateriaName(trimmed);
    setHiddenNames((prev) => {
      const next = new Set(prev);
      next.delete(trimmed.toLowerCase());
      return next;
    });
    try {
      const store = revisaoStore;
      const nova = await store.addMateriaRevisao(trimmed);
      if (nova) {
        setMaterias((prev) =>
          prev.some((m) => m.id === nova.id) ? prev : [...prev, nova],
        );
      }
      return nova;
    } catch (err) {
      console.warn("[revisao] add materia:", err);
      return null;
    }
  }, []);

  const handleDeleteMateria = useCallback(async (target: MateriaRevisao) => {
    // Oculta o nome da matéria: questões do caderno com a mesma disciplina
    // não devem recriar o deck na listagem combinada após a exclusão
    addHiddenMateriaName(target.nome);
    setHiddenNames((prev) => {
      const next = new Set(prev);
      next.add(target.nome.toLowerCase());
      return next;
    });
    // Remove o deck da lista de pausados (local + nuvem) para não
    // deixar referência antiga após a exclusão da matéria
    try {
      const updated = await revisaoStore.setDeckPaused(target.nome, false);
      setPausedDecks(new Set(updated));
    } catch (err) {
      console.warn("[revisao] despausar deck ao excluir materia:", err);
    }
    try {
      const store = revisaoStore;
      await store.deleteMateriaRevisao(target.id);
      setMaterias((prev) => prev.filter((m) => m.id !== target.id));
    } catch (err) {
      console.warn("[revisao] delete materia:", err);
    }
  }, []);

  /* ---- Renomear deck: matéria + flashcards + referências ---- */
  const handleRenameDeck = useCallback(
    async (
      materia: MateriaRevisao,
      novoNome: string,
    ): Promise<MateriaRevisao | null> => {
      const oldNome = (materia.nome || "").trim();
      const trimmed = novoNome.trim();
      if (!trimmed || trimmed === oldNome) {
        return null;
      }

      const oldLower = oldNome.toLowerCase();
      const newLower = trimmed.toLowerCase();

      // Não permite renomear para um nome que já existe em outro deck
      const collision = combinedMaterias.some(
        (m) =>
          m.id !== materia.id &&
          (m.nome || "").trim().toLowerCase() === newLower,
      );
      if (collision) return null;

      // 1) Renomeia os flashcards vinculados (mesma regra de casamento da
      //    listagem): questões do caderno e cards de IA/manual
      const deckCards = filterDeckCards(allFlashcards, oldLower);
      const questaoIds = Array.from(
        new Set(
          deckCards
            .filter((c) => c.questao_id)
            .map((c) => c.questao_id as string),
        ),
      );
      const plainCardIds = deckCards
        .filter((c) => !c.questao_id)
        .map((c) => c.id);
      const cardsOk = await revisaoStore.renameDeckCards(
        questaoIds,
        plainCardIds,
        trimmed,
      );
      if (!cardsOk) return null;

      // 2) Renomeia a matéria manual — ou cria uma nova para decks sintéticos
      const nova = await revisaoStore.renameMateriaRevisao(
        materia.id,
        trimmed,
      );
      if (!nova) return null;

      const isManual = materias.some((m) => m.id === materia.id);
      if (isManual) {
        setMaterias((prev) =>
          prev.map((m) => (m.id === nova.id ? { ...m, nome: trimmed } : m)),
        );
      } else {
        setMaterias((prev) =>
          prev.some((m) => m.id === nova.id) ? prev : [...prev, nova],
        );
      }

      // 3) Estado local: questões e flashcards passam a exibir o novo nome
      const questaoSet = new Set(questaoIds);
      const plainSet = new Set(plainCardIds);
      setQuestoes((prev) =>
        prev.map((q) =>
          questaoSet.has(q.id) ? { ...q, disciplina: trimmed } : q,
        ),
      );
      setAllFlashcards((prev) =>
        prev.map((f) => {
          if (plainSet.has(f.id)) return { ...f, disciplina: trimmed };
          if (f.questao && questaoSet.has(f.questao.id)) {
            return { ...f, questao: { ...f.questao, disciplina: trimmed } };
          }
          return f;
        }),
      );

      // 4) Referências de ocultação: esconde o nome antigo (o deck antigo
      //    não é recriado ao recarregar) e desoculta o novo
      addHiddenMateriaName(oldNome);
      removeHiddenMateriaName(trimmed);
      setHiddenNames((prev) => {
        const next = new Set(prev);
        next.add(oldLower);
        next.delete(newLower);
        return next;
      });

      // 5) Migra o estado de pausado para o novo nome, se houver
      if (pausedDecks.has(oldLower)) {
        try {
          await revisaoStore.setDeckPaused(oldNome, false);
          const updated = await revisaoStore.setDeckPaused(trimmed, true);
          setPausedDecks(new Set(updated));
        } catch (err) {
          console.warn("[revisao] migrar pausa ao renomear deck:", err);
        }
      }

      return nova;
    },
    [combinedMaterias, materias, allFlashcards, pausedDecks],
  );

  useEffect(() => {
    reloadMaterias();
  }, [reloadMaterias]);

  const handleResponderFlashcard = useCallback(
    async (
      id: string,
      nivelAtual: 0 | 1 | 2 | 3,
      resposta: "errei" | "dificil" | "bom" | "facil",
    ) => {
      // Atualização otimista imediata no estado local
      const { novoNivel, proximaRevisao } = calcularProximaRevisao(
        nivelAtual,
        resposta,
      );
      // Atualização otimista: a nova proxima_revisao é sempre > hoje, então
      // o card sai do deck do dia derivado sem um write adicional de estado
      setAllFlashcards((prev) =>
        prev.map((f) =>
          f.id === id
            ? { ...f, nivel_dominio: novoNivel, proxima_revisao: proximaRevisao }
            : f,
        ),
      );

      try {
        const store = revisaoStore;
        await store.responderFlashcard(id, nivelAtual, resposta);
      } catch (err) {
        console.warn("[revisao] responder flashcard:", err);
      }
    },
    [],
  );

  const handleUpdateFlashcard = useCallback(
    async (
      id: string,
      updates: {
        frente?: string;
        verso?: string;
        frente_imagem_url?: string | null;
        verso_imagem_url?: string | null;
      },
    ): Promise<boolean> => {
      try {
        const store = revisaoStore;
        const ok = await store.updateFlashcard(id, updates);
        if (ok) {
          setAllFlashcards((prev) =>
            prev.map((f) => (f.id === id ? { ...f, ...updates } : f)),
          );
        }
        return ok;
      } catch (err) {
        console.warn("[revisao] update flashcard:", err);
        return false;
      }
    },
    [],
  );

  const handleDeleteFlashcard = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const store = revisaoStore;
        const ok = await store.deleteFlashcard(id);
        if (ok) {
          setAllFlashcards((prev) => prev.filter((f) => f.id !== id));
        }
        return ok;
      } catch (err) {
        console.warn("[revisao] delete flashcard:", err);
        return false;
      }
    },
    [],
  );

  /* ---- Stats ---- */
  const reloadStats = useCallback(async () => {
    try {
      const store = revisaoStore;
      const s = await store.getRevisaoStats();
      setStats(s);
    } catch (err) {
      console.warn("[revisao] load stats:", err);
    }
  }, []);

  /* ---- Exclusão em lote de flashcards ---- */
  const handleDeleteDeckCards = useCallback(
    async (cardIds: string[]): Promise<boolean> => {
      try {
        const store = revisaoStore;
        const ok = await store.deleteFlashcardsBatch(cardIds);
        if (ok) {
          const ids = new Set(cardIds);
          setAllFlashcards((prev) => prev.filter((f) => !ids.has(f.id)));
          void reloadStats();
        }
        return ok;
      } catch (err) {
        console.warn("[revisao] delete deck cards:", err);
        return false;
      }
    },
    [reloadStats],
  );

  /* ---- Exclusão completa de deck: flashcards + matéria ---- */
  const handleDeleteDeckCompletely = useCallback(
    async (materia: MateriaRevisao, cardIds: string[]): Promise<boolean> => {
      // 1) Exclui os flashcards (soft-delete + limpeza das imagens do
      //    Storage). Se falhar, aborta sem excluir o deck para não gerar
      //    flashcards órfãos.
      const cardsOk = await handleDeleteDeckCards(cardIds);
      if (!cardsOk) return false;
      // 2) Exclui a matéria em si (também despausa o deck e oculta o nome)
      await handleDeleteMateria(materia);
      return true;
    },
    [handleDeleteDeckCards, handleDeleteMateria],
  );

  const handleAddFlashcardManual = useCallback(
    async (
      disciplina: string,
      frente: string,
      verso: string,
      questaoId?: string,
      frenteImagemUrl?: string | null,
      versoImagemUrl?: string | null,
    ): Promise<Flashcard | null> => {
      try {
        const store = revisaoStore;
        const card = await store.addFlashcardManual(
          disciplina,
          frente,
          verso,
          questaoId,
          frenteImagemUrl,
          versoImagemUrl,
        );
        if (card) {
          setAllFlashcards((prev) => [card, ...prev]);
          void reloadStats();
        }
        return card;
      } catch (err) {
        console.warn("[revisao] add manual flashcard:", err);
        return null;
      }
    },
    [reloadStats],
  );

  /* ---- Module toggle ---- */
  const handleSetModuloAtivo = useCallback(async (ativo: boolean) => {
    try {
      const store = revisaoStore;
      await store.setModuloAtivo("revisao", ativo);
      setPerfil((prev) =>
        prev
          ? { ...prev, modulos_ativos: { ...prev.modulos_ativos, revisao: ativo } }
          : prev,
      );
    } catch (err) {
      console.warn("[revisao] toggle modulo:", err);
    }
  }, []);

  /* ---- IA Flashcards ---- */
  const handleGenerateFlashcardsIA = useCallback(
    async (
      texto: string,
      disciplina: string,
    ): Promise<{
      ok: boolean;
      cards?: AIGeneratedCard[];
      count?: number;
      remaining?: number;
      error?: string;
    }> => {
      setAIGenerating(true);
      try {
        const res = await fetch("/api/revisao/gerar-flashcards", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ texto, disciplina }),
        });

        const data = await res.json();

        if (!res.ok) {
          return { ok: false, error: data.error || "Erro desconhecido." };
        }

        // Atualizar lista de flashcards localmente (o deck do dia deriva dela)
        if (data.cards && Array.isArray(data.cards)) {
          setAllFlashcards((prev) => [...data.cards, ...prev]);
        }

        // Atualizar contagem de gerações
        if (typeof data.remaining === "number") {
          setAIGenerationsToday(15 - data.remaining);
        }

        return {
          ok: true,
          cards: data.cards,
          count: data.count,
          remaining: data.remaining,
        };
      } catch (err) {
        console.warn("[revisao] generate IA:", err);
        return { ok: false, error: "Falha de conexão. Tente novamente." };
      } finally {
        setAIGenerating(false);
      }
    },
    [],
  );

  // Carregar status da IA ao boot
  const reloadAIConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/revisao/config-ia");
      if (res.ok) {
        const data = await res.json();
        setAIConfig(data);
        if (typeof data.generationsToday === "number") {
          setAIGenerationsToday(data.generationsToday);
        }
      }
    } catch (err) {
      console.warn("[revisao] config-ia error:", err);
    }
  }, []);

  useEffect(() => {
    void reloadAIConfig();
  }, [reloadAIConfig]);

  // Objeto de contexto memoizado: sem isto, cada render do provider (cada
  // flag de loading, cada lista chegando) re-renderiza TODOS os consumers.
  const value = useMemo<RevisaoContextValue>(
    () => ({
      ready,
      perfil,
      moduloAtivo,
      questoes,
      questoesLoading,
      addQuestao: handleAddQuestao,
      updateQuestao: handleUpdateQuestao,
      deleteQuestao: handleDeleteQuestao,
      reloadQuestoes,
      flashcardsDoDia,
      flashcardsLoading,
      allFlashcards,
      responderFlashcard: handleResponderFlashcard,
      updateFlashcard: handleUpdateFlashcard,
      deleteFlashcard: handleDeleteFlashcard,
      deleteDeckCompletely: handleDeleteDeckCompletely,
      addFlashcardManual: handleAddFlashcardManual,
      reloadFlashcards,
      pausedDecks,
      isDeckPaused,
      togglePauseDeck,
      setDeckPaused: handleSetDeckPaused,
      materias: combinedMaterias,
      materiasLoading,
      addMateria: handleAddMateria,
      deckLabelCandidates,
      renameDeck: handleRenameDeck,
      reloadMaterias,
      stats,
      reloadStats,
      setModuloAtivo: handleSetModuloAtivo,
      generateFlashcardsIA: handleGenerateFlashcardsIA,
      aiGenerationsToday,
      aiGenerating,
      aiConfig,
      reloadAIConfig,
    }),
    [
      ready,
      perfil,
      moduloAtivo,
      questoes,
      questoesLoading,
      handleAddQuestao,
      handleUpdateQuestao,
      handleDeleteQuestao,
      reloadQuestoes,
      flashcardsDoDia,
      flashcardsLoading,
      allFlashcards,
      handleResponderFlashcard,
      handleUpdateFlashcard,
      handleDeleteFlashcard,
      handleDeleteDeckCompletely,
      handleAddFlashcardManual,
      reloadFlashcards,
      pausedDecks,
      isDeckPaused,
      togglePauseDeck,
      handleSetDeckPaused,
      combinedMaterias,
      deckLabelCandidates,
      materiasLoading,
      handleAddMateria,
      handleRenameDeck,
      reloadMaterias,
      stats,
      reloadStats,
      handleSetModuloAtivo,
      handleGenerateFlashcardsIA,
      aiGenerationsToday,
      aiGenerating,
      aiConfig,
      reloadAIConfig,
    ],
  );

  return (
    <RevisaoContext.Provider value={value}>{children}</RevisaoContext.Provider>
  );
}
