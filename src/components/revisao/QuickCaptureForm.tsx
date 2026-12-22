"use client";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Link2,
  Loader2,
  Plus,
  ScanText,
  ShieldCheck,
  Sparkles,
  Target,
  Video,
  X,
} from "lucide-react";
import {
  AI_VARIATION_MODE_LABEL,
  BANCAS_SUGERIDAS,
  CAUSA_ERRO_LABEL,
  STATUS_RESULTADO_LABEL,
  type AIVariationMode,
  type CausaErro,
  type QuestaoCaderno,
  type QuickCapturePayload,
  type StatusResultado,
} from "@/lib/revisao/types";
import { useRevisao } from "./RevisaoProvider";
import { MateriaDeckSelect } from "./MateriaDeckSelect";
import { findDeckLabelConflicts } from "@/lib/revisao/label-utils";
import { compressImage } from "@/lib/revisao/image-upload";
import { FormattedRuleText } from "./FormattedRuleText";

const URL_REGEX = /^https?:\/\/.+/i;

/* Importar de print (IA) — limites/formatos espelham a validação do server */
const PRINT_MAX_BYTES = 4 * 1024 * 1024;
const PRINT_ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"];
/** Mesmo teto do campo de enunciado (maxLength do textarea). */
const ENUNCIADO_FIELD_MAX = 5000;

/* ------------------------------------------------------------------ */
/*  Custom Combobox Select (elimina flickering gráfico do datalist)    */
/* ------------------------------------------------------------------ */

function ComboboxSelect({
  label,
  required,
  value,
  onChange,
  options,
  placeholder,
}: {
  label: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  options: readonly string[];
  placeholder?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
      };
    }
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return options;
    const matches = options.filter((opt) => opt.toLowerCase().includes(q));
    if (matches.length <= 1 && options.some((opt) => opt.toLowerCase() === q)) {
      return options;
    }
    return matches.length > 0 ? matches : options;
  }, [options, value]);

  return (
    <div ref={containerRef} className="relative">
      <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
        {label}
      </label>
      <div className="relative">
        <input
          type="text"
          value={value}
          required={required}
          placeholder={placeholder}
          onChange={(e) => {
            onChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setIsOpen(false);
            }
          }}
          className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] pl-3 pr-8 py-2.5 text-sm text-[var(--ink)] outline-none transition placeholder:text-[color-mix(in_srgb,var(--ink)_35%,transparent)] focus:border-[var(--signal)] focus:ring-2 focus:ring-[var(--signal-soft)]"
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.preventDefault();
            setIsOpen((prev) => !prev);
          }}
          className="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] hover:text-[var(--ink)] transition"
          title="Ver opções"
        >
          <ChevronDown
            size={15}
            className={`transition-transform duration-150 ${
              isOpen ? "rotate-180 text-[var(--signal)]" : ""
            }`}
          />
        </button>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-52 overflow-y-auto rounded-[var(--radius-tag)] border border-[var(--line)] bg-[var(--surface)] py-1 shadow-lg backdrop-blur-md">
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-xs text-[color-mix(in_srgb,var(--ink)_45%,transparent)]">
              Nenhuma sugestão encontrada.
            </div>
          ) : (
            filtered.map((opt) => {
              const isSelected =
                opt.toLowerCase() === value.trim().toLowerCase();
              return (
                <button
                  key={opt}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChange(opt);
                    setIsOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition ${
                    isSelected
                      ? "bg-[color-mix(in_srgb,var(--signal)_12%,var(--surface))] font-medium text-[var(--signal)]"
                      : "text-[var(--ink)] hover:bg-[var(--mist)] hover:text-[var(--ink)]"
                  }`}
                >
                  <span className="truncate">{opt}</span>
                  {isSelected && (
                    <span className="text-[10px] text-[var(--signal)]">✓</span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Quick Capture Form                                                 */
/* ------------------------------------------------------------------ */

export function QuickCaptureForm({
  onSuccess,
  initialData,
  onCancel,
  onSwitchToAI,
  defaultIsExamTarget = false,
  defaultVariationMode = "none",
}: {
  onSuccess?: () => void;
  initialData?: QuestaoCaderno;
  onCancel?: () => void;
  onSwitchToAI?: () => void;
  /** Pré-marcagem de Questão-Alvo para novas capturas (aba Alvos). */
  defaultIsExamTarget?: boolean;
  /** Modo de variação inicial para novas capturas (ignorado em edição). */
  defaultVariationMode?: AIVariationMode;
}) {
  const { addQuestao, updateQuestao, addMateria, deckLabelCandidates } =
    useRevisao();
  const isEditing = Boolean(initialData);
  // Fluxo da aba Alvos: nova captura pré-marcada como Questão-Alvo. Em
  // edição (ficha do Caderno ou de um alvo existente) e no fluxo normal do
  // Caderno de Erros, layout e textos permanecem exatamente como antes.
  const isAlvosFlow = !isEditing && defaultIsExamTarget;

  /* State */
  const [codigoOuLink, setCodigoOuLink] = useState(
    initialData?.codigo_questao || initialData?.link_questao || "",
  );
  const [banca, setBanca] = useState(initialData?.banca || "");
  const [disciplina, setDisciplina] = useState(initialData?.disciplina || "");
  const [assunto, setAssunto] = useState(initialData?.assunto || "");
  const [resultado, setResultado] = useState<StatusResultado>(
    initialData?.status_resultado || "erro",
  );
  const [causa, setCausa] = useState<CausaErro>(
    initialData?.causa_erro || "teoria",
  );
  const [aprendizado, setAprendizado] = useState(
    initialData?.aprendizado_chave || "",
  );
  const [linkVideo, setLinkVideo] = useState(initialData?.link_video || "");
  const [enunciado, setEnunciado] = useState(
    initialData?.enunciado_texto || "",
  );
  // No fluxo Alvos o enunciado vive no topo do formulário (fora da seção
  // expansível), então ela só guarda o vídeo e pode nascer recolhida
  const [expandido, setExpandido] = useState(
    Boolean(initialData?.enunciado_texto || initialData?.link_video),
  );

  /* Questão-Alvo de prova + modo de variação por IA */
  const [isExamTarget, setIsExamTarget] = useState(
    initialData
      ? Boolean(initialData.is_exam_target)
      : defaultIsExamTarget,
  );
  const [variationMode, setVariationMode] = useState<AIVariationMode>(
    initialData
      ? initialData.ai_variation_mode || "none"
      : defaultIsExamTarget
        ? defaultVariationMode
        : "none",
  );

  const [saving, setSaving] = useState(false);
  const [criarFlashcard, setCriarFlashcard] = useState(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    msg: string;
  } | null>(null);

  /* Importar de print (IA) — fluxo Alvos: imagem anexada, extração
     em andamento e avisos específicos do bloco (isolados do feedback
     de salvamento para não poluírem a área geral do modal) */
  const [printImagem, setPrintImagem] = useState("");
  const [printExtraindo, setPrintExtraindo] = useState(false);
  const [printErro, setPrintErro] = useState("");
  const [printAviso, setPrintAviso] = useState("");
  const [printPreenchido, setPrintPreenchido] = useState(false);
  const printInputRef = useRef<HTMLInputElement>(null);

  /* Conferir gabarito (IA) — fluxo Alvos: segunda opinião sob demanda
     (nunca automática). Aviso compacto isolado abaixo do enunciado. */
  const [conferindoGabarito, setConferindoGabarito] = useState(false);
  const [conferencia, setConferencia] = useState<{
    /** Letra correta segundo a IA (A–E; "C"/"E" para certo/errado). */
    gabarito_ia: string | null;
    /** Compara com o gabarito atual do texto; null sem comparação possível. */
    confere: boolean | null;
    /** Letra do gabarito atual parseada do texto, se houver. */
    gabarito_atual: string | null;
    /** Justificativa curta da IA (LaTeX $...$ permitido). */
    explicacao: string;
    /** Erro amigável do fluxo de conferência (substitui o resultado). */
    erro?: string;
    /** true após "Aplicar gabarito X" — feedback no próprio aviso. */
    aplicado?: boolean;
  } | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    };
  }, []);

  // Duplicidade de disciplina: match exato normalizado contra TODOS os
  // rótulos conhecidos (pausados/arquivados incluídos). Selecionar a
  // existente grava o nome canônico → igualdade exata libera o submit.
  const disciplinaConflict = useMemo(
    () => findDeckLabelConflicts(disciplina, deckLabelCandidates),
    [disciplina, deckLabelCandidates],
  );

  /* No fluxo Alvos a Regra Aprendida é opcional — mas a geração de
     flashcard com IA analisa exatamente esse texto (ver
     /api/revisao/gerar-flashcards, modo "caderno"). Sem regra, a opção
     fica desabilitada; a desmarcação acontece no próprio onChange do
     textarea quando a regra esvazia (sem efeito em cascata). */
  const aiFlashcardBlocked = isAlvosFlow && !aprendizado.trim();

  /* Derivar link e código do campo inteligente */
  const parseCodigoOuLink = useCallback(
    (raw: string): { codigo: string; link: string } => {
      const trimmed = raw.trim();
      if (URL_REGEX.test(trimmed)) {
        // Tentar extrair código da URL (ex.: Q4216278)
        const match = trimmed.match(/Q\d{4,}/i);
        return {
          link: trimmed,
          codigo: match ? match[0].toUpperCase() : "",
        };
      }
      // Só código (ex.: Q4216278)
      const code = trimmed.toUpperCase();
      return {
        codigo: code,
        link: /^Q\d{4,}$/i.test(code)
          ? `https://www.qconcursos.com/questoes-de-concursos/questoes/${code}`
          : "",
      };
    },
    [],
  );

  /* ---------------------------------------------------------------- */
  /*  Importar de print (IA) — extração e aplicação nos campos        */
  /* ---------------------------------------------------------------- */

  /**
   * Envia o print (dataUrl comprimido) para /api/revisao/extrair-questao-print
   * e aplica o resultado: enunciado com alternativas + linha "Gabarito: X"
   * (formato reconhecido pelo parser de Questões-Alvo, ver
   * parseQuestaoTexto) e assunto somente se o campo estiver vazio.
   * Regra Aprendida nunca é tocada — a reflexão é do aluno.
   */
  const aplicarExtracaoPrint = useCallback(
    async (dataUrl: string) => {
      setPrintExtraindo(true);
      setPrintErro("");
      setPrintAviso("");
      try {
        const res = await fetch("/api/revisao/extrair-questao-print", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imagem: dataUrl }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          questao?: {
            enunciado?: string;
            gabarito_sugerido?: string | null;
            assunto_sugerido?: string | null;
            observacao?: string | null;
          };
        } | null;

        if (!res.ok || !data?.ok || !data.questao?.enunciado?.trim()) {
          setPrintErro(
            data?.error ||
              "Não foi possível ler a questão do print. Tente novamente.",
          );
          return;
        }

        const enunciadoExtraido = data.questao.enunciado.trim();
        const gabarito = data.questao.gabarito_sugerido ?? null;
        const assuntoSugerido = data.questao.assunto_sugerido ?? null;
        const observacao = data.questao.observacao ?? null;

        // Gabarito vai ao final do texto: "Gabarito: B" fecha a questão
        // para o parser (o corte preserva a linha dentro do maxLength)
        const linhaGabarito = gabarito ? `\n\nGabarito: ${gabarito}` : "";
        const textoFinal = linhaGabarito
          ? `${enunciadoExtraido.slice(0, ENUNCIADO_FIELD_MAX - linhaGabarito.length)}${linhaGabarito}`
          : enunciadoExtraido.slice(0, ENUNCIADO_FIELD_MAX);

        if (textoFinal) setEnunciado(textoFinal);
        // Assunto só preenche quando vazio — não sobrescreve digitação
        if (!assunto.trim() && assuntoSugerido) setAssunto(assuntoSugerido);

        setPrintAviso(observacao || "");
        setPrintPreenchido(true);
        // Extração substituiu a questão: conferência anterior perdeu validade
        setConferencia(null);
      } catch {
        setPrintErro(
          "Falha de conexão ao ler o print. Verifique sua internet e tente novamente.",
        );
      } finally {
        setPrintExtraindo(false);
      }
    },
    [assunto],
  );

  /** Valida formato/tamanho, comprime localmente e dispara a extração. */
  const processarPrint = useCallback(
    async (file: File) => {
      if (!isAlvosFlow || printExtraindo) return;
      if (!PRINT_ACCEPTED_TYPES.includes(file.type)) {
        setPrintErro(
          "Formato não suportado — envie o print em PNG, JPG ou WEBP.",
        );
        return;
      }
      if (file.size > PRINT_MAX_BYTES) {
        setPrintErro(
          "A imagem é muito grande (máx. 4MB). Recorte o print ou envie uma imagem menor.",
        );
        return;
      }
      // Não apaga texto digitado sem confirmação explícita
      if (
        enunciado.trim() &&
        !window.confirm(
          "O campo “Enunciado da Questão” já possui texto. Substituir pelo conteúdo extraído do print?",
        )
      ) {
        return;
      }
      setPrintErro("");
      setPrintAviso("");
      setPrintPreenchido(false);
      try {
        // Compressão local (WebP ≤1200px): preview leve e payload enxuto
        const compressed = await compressImage(file);
        setPrintImagem(compressed.dataUrl);
        await aplicarExtracaoPrint(compressed.dataUrl);
      } catch {
        setPrintImagem("");
        setPrintErro("Não foi possível ler a imagem. Tente outro print.");
      }
    },
    [isAlvosFlow, printExtraindo, enunciado, aplicarExtracaoPrint],
  );

  // Ctrl+V com o modal aberto (fluxo Alvos): print no clipboard vai direto
  // para a extração; colar texto comum segue funcionando normalmente.
  useEffect(() => {
    if (!isAlvosFlow) return;
    const handleDocumentPaste = (e: ClipboardEvent) => {
      if (printExtraindo) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void processarPrint(file);
          }
          return;
        }
      }
    };
    document.addEventListener("paste", handleDocumentPaste);
    return () => document.removeEventListener("paste", handleDocumentPaste);
  }, [isAlvosFlow, printExtraindo, processarPrint]);

  /* ---------------------------------------------------------------- */
  /*  Conferir gabarito (IA) — segunda opinião sob demanda              */
  /* ---------------------------------------------------------------- */

  /** Pede à IA para resolver a questão atual e conferir o gabarito. */
  const conferirGabarito = useCallback(async () => {
    const texto = enunciado.trim();
    if (!texto || conferindoGabarito || printExtraindo || saving) return;
    setConferindoGabarito(true);
    try {
      const res = await fetch("/api/revisao/conferir-gabarito", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enunciado: texto }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        conferencia?: {
          gabarito_ia?: string | null;
          confere?: boolean | null;
          gabarito_atual?: string | null;
          explicacao?: string;
        };
      } | null;

      if (!res.ok || !data?.ok || !data.conferencia) {
        setConferencia({
          gabarito_ia: null,
          confere: null,
          gabarito_atual: null,
          explicacao: "",
          erro:
            data?.error || "Falha ao conferir o gabarito. Tente novamente.",
        });
        return;
      }

      setConferencia({
        gabarito_ia: data.conferencia.gabarito_ia ?? null,
        confere: data.conferencia.confere ?? null,
        gabarito_atual: data.conferencia.gabarito_atual ?? null,
        explicacao: (data.conferencia.explicacao ?? "").trim(),
      });
    } catch {
      setConferencia({
        gabarito_ia: null,
        confere: null,
        gabarito_atual: null,
        explicacao: "",
        erro: "Falha de conexão ao conferir o gabarito. Tente novamente.",
      });
    } finally {
      setConferindoGabarito(false);
    }
  }, [enunciado, conferindoGabarito, printExtraindo, saving]);

  /**
   * Aplica a letra sugerida pela IA na linha "Gabarito: X" do enunciado —
   * substitui a linha existente (Gabarito/Resposta: letra) mantendo a
   * posição, ou anexa ao final quando não há linha. O controle final é
   * do usuário; Regra Aprendida não é tocada.
   */
  const aplicarGabarito = useCallback((letra: string) => {
    const letraLimpa = letra.trim().toUpperCase();
    if (!/^[A-E]$/.test(letraLimpa)) return;
    const linha = `Gabarito: ${letraLimpa}`;
    setEnunciado((prev) => {
      const texto = prev.replace(/\r\n?/g, "\n");
      // Linha existente: "Gabarito: B", "Resposta: C", "**Gabarito** B"…
      const reLinha =
        /(^|\n)[ \t]*(?:\*\*|__)?[ \t]*(?:gabarito|resposta)[ \t]*[:\-]?[ \t]*[A-Ea-e](?![a-zA-Z])[^\n]*/i;
      if (reLinha.test(texto)) {
        return texto.replace(reLinha, (_m, p1: string) => `${p1}${linha}`);
      }
      // Sem linha ainda: anexa ao final respeitando o maxLength do campo
      const base = texto.trimEnd();
      return `${base}\n\n${linha}`.slice(0, ENUNCIADO_FIELD_MAX);
    });
    setConferencia((prev) =>
      prev
        ? { ...prev, aplicado: true, confere: true, gabarito_atual: letraLimpa }
        : prev,
    );
  }, []);

  /* Submit */
  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (saving) return;
      // Extração de print em andamento: não salvar questão incompleta
      if (isAlvosFlow && printExtraindo) {
        setFeedback({
          ok: false,
          msg: "Aguarde a leitura do print terminar antes de salvar.",
        });
        return;
      }

      // Validações mínimas
      if (!disciplina.trim()) {
        setFeedback({ ok: false, msg: "Preencha a disciplina." });
        return;
      }
      // Trava de duplicidade: texto que normaliza (acentos/caixa/espaços)
      // para um rótulo existente sem ser o nome canônico dele — o aviso
      // no seletor já orienta; isto cobre o submit ignorando o aviso
      if (
        disciplinaConflict.exact &&
        disciplinaConflict.exact.nome !== disciplina.trim()
      ) {
        setFeedback({
          ok: false,
          msg: `Já existe a matéria/deck “${disciplinaConflict.exact.nome}” — use-a em vez de duplicar.`,
        });
        return;
      }
      // Regra aprendida: obrigatória no Caderno de Erros; opcional no
      // fluxo Alvos (a questão colada no enunciado já é o registro)
      if (!isAlvosFlow && !aprendizado.trim()) {
        setFeedback({
          ok: false,
          msg: "Escreva a regra aprendida.",
        });
        return;
      }
      if (linkVideo && !URL_REGEX.test(linkVideo)) {
        setFeedback({
          ok: false,
          msg: "Link do vídeo inválido (use https://…).",
        });
        return;
      }

      setSaving(true);
      setFeedback(null);

      const { codigo, link } = parseCodigoOuLink(codigoOuLink);
      const payload: QuickCapturePayload = {
        codigo_questao: codigo,
        link_questao: link,
        link_video: linkVideo.trim(),
        enunciado_texto: enunciado.trim(),
        banca: banca.trim(),
        disciplina: disciplina.trim(),
        assunto: assunto.trim(),
        status_resultado: resultado,
        causa_erro: causa,
        aprendizado_chave: aprendizado.trim(),
        criar_flashcard: isEditing ? false : criarFlashcard,
        // Questões-alvo + variação por IA (migrate-questoes-exam-target.sql)
        is_exam_target: isExamTarget,
        ai_variation_mode: isExamTarget ? variationMode : "none",
      };

      if (isEditing && initialData) {
        const ok = await updateQuestao(initialData.id, payload);
        setSaving(false);
        if (ok) {
          if (payload.disciplina) void addMateria(payload.disciplina);
          setFeedback({ ok: true, msg: "Questão atualizada com sucesso!" });
          feedbackTimer.current = setTimeout(() => {
            setFeedback(null);
            onSuccess?.();
          }, 800);
        } else {
          setFeedback({
            ok: false,
            msg: "Erro ao atualizar. Verifique sua conexão.",
          });
        }
      } else {
        const res = await addQuestao(payload);
        setSaving(false);

        const isOk = typeof res === "object" ? res.ok : Boolean(res);
        const count = typeof res === "object" ? res.count : undefined;
        const aiError = typeof res === "object" ? res.aiError : undefined;

        if (isOk) {
          if (payload.disciplina) {
            void addMateria(payload.disciplina);
          }
          let successMsg = "Erro registrado no Caderno com sucesso!";
          if (criarFlashcard) {
            if (count && count > 0) {
              successMsg =
                count === 1
                  ? "Questão registrada + 1 flashcard inteligente criado com IA!"
                  : `Questão registrada + ${count} flashcards inteligentes criados com IA!`;
            } else if (aiError) {
              successMsg = `Questão registrada no Caderno! (Aviso IA: ${aiError})`;
            } else {
              successMsg = "Questão registrada + flashcard gerado com sucesso!";
            }
          }
          setFeedback({
            ok: true,
            msg: successMsg,
          });
          // Reset form
          setCodigoOuLink("");
          setBanca("");
          setDisciplina("");
          setAssunto("");
          setAprendizado("");
          setLinkVideo("");
          setEnunciado("");
          setExpandido(false);
          // Limpa também o print importado (estado do bloco de extração)
          setPrintImagem("");
          setPrintErro("");
          setPrintAviso("");
          setPrintPreenchido(false);
          // E a conferência de gabarito pendente
          setConferencia(null);
          setConferindoGabarito(false);
          setResultado("erro");
          setCausa("teoria");
          setCriarFlashcard(false);
          // Volta ao estado de entrada da modal (aba Alvos reabre marcada)
          setIsExamTarget(defaultIsExamTarget);
          setVariationMode(
            defaultIsExamTarget ? defaultVariationMode : "none",
          );
          feedbackTimer.current = setTimeout(() => setFeedback(null), 4000);
          onSuccess?.();
        } else {
          setFeedback({
            ok: false,
            msg: "Erro ao salvar. Verifique sua conexão.",
          });
        }
      }
    },
    [
      saving,
      codigoOuLink,
      banca,
      disciplina,
      assunto,
      resultado,
      causa,
      aprendizado,
      linkVideo,
      enunciado,
      criarFlashcard,
      isExamTarget,
      variationMode,
      defaultIsExamTarget,
      defaultVariationMode,
      disciplinaConflict,
      isEditing,
      isAlvosFlow,
      printExtraindo,
      initialData,
      addQuestao,
      updateQuestao,
      addMateria,
      parseCodigoOuLink,
      onSuccess,
    ],
  );

  /* ---------------------------------------------------------------- */
  /*  Render                                                           */
  /* ---------------------------------------------------------------- */

  // Bloco "Importar de print (IA)": só no fluxo Alvos. Upload, Ctrl+V e
  // drag&drop disparam a extração server-side; o texto lido preenche o
  // campo abaixo para revisão/edição livre antes de salvar.
  const importPrintBlock = isAlvosFlow ? (
    <div className="mb-3 rounded-[var(--radius-btn)] border border-[color-mix(in_srgb,var(--signal)_30%,var(--line))] bg-[color-mix(in_srgb,var(--signal)_5%,var(--surface))] p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
          <ScanText size={14} className="shrink-0 text-[var(--signal)]" />
          Importar de print (IA)
        </span>
        <span className="shrink-0 text-[10px] text-[color-mix(in_srgb,var(--ink)_45%,transparent)]">
          PNG, JPG, WEBP · até 4MB
        </span>
      </div>

      {printImagem ? (
        <div className="mt-2 flex items-center gap-3">
          <img
            src={printImagem}
            alt="Print da questão anexado"
            className="max-h-20 max-w-[140px] shrink-0 rounded-lg border border-[var(--line)] bg-white object-contain dark:bg-black/30"
          />
          <div className="min-w-0 flex-1">
            {printExtraindo ? (
              <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--signal)]">
                <Loader2 size={13} className="animate-spin shrink-0" />
                Lendo questão do print…
              </p>
            ) : printErro ? (
              <>
                <p className="text-xs leading-relaxed text-[var(--warn)]">
                  {printErro}
                </p>
                <button
                  type="button"
                  onClick={() => void aplicarExtracaoPrint(printImagem)}
                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--signal)] hover:underline"
                >
                  Tentar novamente
                </button>
              </>
            ) : printPreenchido ? (
              <p className="text-xs leading-relaxed text-[color-mix(in_srgb,var(--ok)_85%,var(--ink))]">
                ✓ Questão lida do print — revise e ajuste o texto abaixo antes
                de salvar.
              </p>
            ) : null}
            {printAviso && !printExtraindo && !printErro && (
              <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--warn)]">
                Obs.: {printAviso}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-col gap-1">
            <button
              type="button"
              onClick={() => printInputRef.current?.click()}
              disabled={printExtraindo}
              className="inline-flex items-center gap-1 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--mist)] disabled:opacity-40"
            >
              <ImagePlus size={12} /> Trocar
            </button>
            <button
              type="button"
              onClick={() => {
                setPrintImagem("");
                setPrintErro("");
                setPrintAviso("");
                setPrintPreenchido(false);
              }}
              disabled={printExtraindo}
              className="inline-flex items-center gap-1 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--warn)] transition hover:bg-[var(--warn-soft)] disabled:opacity-40"
            >
              <X size={12} /> Remover
            </button>
          </div>
        </div>
      ) : (
        <div
          className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5"
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer?.files?.[0];
            if (file && !printExtraindo) void processarPrint(file);
          }}
          onDragOver={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => printInputRef.current?.click()}
            disabled={printExtraindo}
            className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-[color-mix(in_srgb,var(--signal)_35%,var(--line))] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--signal)] transition hover:bg-[var(--signal-soft)] disabled:opacity-40"
          >
            <ImagePlus size={13} />
            Enviar imagem
          </button>
          <span className="text-[11px] leading-relaxed text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
            ou cole um print com{" "}
            <kbd className="rounded border border-[var(--line)] bg-[var(--surface)] px-1 py-0.5 text-[10px] font-semibold">
              Ctrl
            </kbd>
            {" + "}
            <kbd className="rounded border border-[var(--line)] bg-[var(--surface)] px-1 py-0.5 text-[10px] font-semibold">
              V
            </kbd>
          </span>
          {printErro && (
            <p className="w-full text-xs leading-relaxed text-[var(--warn)]">
              {printErro}
            </p>
          )}
        </div>
      )}

      <input
        ref={printInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void processarPrint(file);
          // Reset para permitir escolher o mesmo arquivo novamente
          e.target.value = "";
        }}
      />
    </div>
  ) : null;

  // Conferência de gabarito (IA) — derivados para o aviso compacto
  const conferenciaLetra = conferencia?.gabarito_ia ?? null;
  const mostrarAplicarGabarito = Boolean(
    conferencia &&
      !conferencia.erro &&
      !conferencia.aplicado &&
      conferencia.gabarito_ia &&
      (conferencia.confere === false || conferencia.confere === null),
  );

  // Bloco de enunciado: no fluxo Alvos fica fixo no topo (colar a questão é
  // o primeiro passo); no fluxo Caderno permanece dentro de "Mais campos"
  const enunciadoField = (
    <div>
      {importPrintBlock}
      <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
        {isAlvosFlow ? "Enunciado da Questão" : "Texto / Enunciado da Questão"}
      </label>
      <textarea
        value={enunciado}
        onChange={(e) => {
          setEnunciado(e.target.value);
          // Edição manual invalida a conferência de gabarito anterior
          if (conferencia) setConferencia(null);
        }}
        placeholder={
          isAlvosFlow
            ? "Cole a questão completa: enunciado, alternativas (A–D) e gabarito…"
            : "Cole o enunciado aqui (opcional)…"
        }
        rows={isAlvosFlow ? 6 : 4}
        maxLength={5000}
        className={`w-full ${isAlvosFlow ? "resize-y" : "resize-none"} rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--ink)] outline-none transition placeholder:text-[color-mix(in_srgb,var(--ink)_35%,transparent)] focus:border-[var(--signal)] focus:ring-2 focus:ring-[var(--signal-soft)]`}
      />
      {isAlvosFlow && (
        <p className="mt-1 text-[10px] leading-relaxed text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
          O enunciado com alternativas e gabarito é necessário para o
          embaralhamento e as variações no treino — sem ele, a questão não
          entra no modo Simulado.
        </p>
      )}
      {isAlvosFlow ? (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          {/* Conferir gabarito (IA): discreto, sob demanda e nunca automático */}
          <button
            type="button"
            onClick={() => void conferirGabarito()}
            disabled={!enunciado.trim() || conferindoGabarito || printExtraindo}
            title="Pedir à IA para resolver a questão e conferir o gabarito"
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--signal)] transition hover:underline disabled:cursor-not-allowed disabled:opacity-45 disabled:no-underline"
          >
            {conferindoGabarito ? (
              <Loader2 size={12} className="animate-spin shrink-0" />
            ) : (
              <ShieldCheck size={12} className="shrink-0" />
            )}
            {conferindoGabarito ? "Conferindo gabarito…" : "Conferir gabarito (IA)"}
          </button>
          <span className="text-[10px] text-[color-mix(in_srgb,var(--ink)_35%,transparent)]">
            {enunciado.length}/5000
          </span>
        </div>
      ) : (
        <p className="mt-0.5 text-right text-[10px] text-[color-mix(in_srgb,var(--ink)_35%,transparent)]">
          {enunciado.length}/5000
        </p>
      )}

      {/* Aviso compacto da conferência — resultado + aplicar/fechar */}
      {isAlvosFlow && conferencia && (
        <div
          className={`mt-2 rounded-[var(--radius-btn)] border p-2.5 ${
            conferencia.erro
              ? "border-[color-mix(in_srgb,var(--warn)_35%,var(--line))] bg-[color-mix(in_srgb,var(--warn)_8%,var(--surface))]"
              : conferencia.aplicado || conferencia.confere
                ? "border-[color-mix(in_srgb,var(--ok)_35%,var(--line))] bg-[color-mix(in_srgb,var(--ok)_8%,var(--surface))]"
                : "border-[color-mix(in_srgb,var(--signal)_30%,var(--line))] bg-[color-mix(in_srgb,var(--signal)_6%,var(--surface))]"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              {conferencia.erro ? (
                <p className="text-xs font-medium leading-relaxed text-[var(--warn)]">
                  {conferencia.erro}
                </p>
              ) : (
                <>
                  <p className="text-xs font-semibold leading-relaxed text-[var(--ink)]">
                    {conferencia.aplicado
                      ? `✓ Gabarito ${conferencia.gabarito_ia} aplicado ao enunciado.`
                      : conferencia.gabarito_ia
                        ? conferencia.confere === true
                          ? `✓ IA confirma o gabarito atual (${conferencia.gabarito_ia}).`
                          : conferencia.confere === false
                            ? `IA sugere ${conferencia.gabarito_ia} — diverge do gabarito atual (${conferencia.gabarito_atual}).`
                            : `IA sugere ${conferencia.gabarito_ia} (não há gabarito no texto).`
                        : "A IA não conseguiu determinar o gabarito com segurança."}
                  </p>
                  {conferencia.explicacao && (
                    <FormattedRuleText
                      text={conferencia.explicacao}
                      className="mt-1 text-[11px] leading-relaxed text-[color-mix(in_srgb,var(--ink)_65%,transparent)]"
                    />
                  )}
                  {mostrarAplicarGabarito && conferenciaLetra && (
                    <button
                      type="button"
                      onClick={() => aplicarGabarito(conferenciaLetra)}
                      className="mt-1.5 inline-flex items-center gap-1 rounded-[var(--radius-btn)] border border-[color-mix(in_srgb,var(--signal)_40%,var(--line))] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--signal)] transition hover:bg-[var(--signal-soft)] active:scale-[0.98]"
                    >
                      <CheckCircle size={12} />
                      Aplicar gabarito {conferenciaLetra}
                    </button>
                  )}
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setConferencia(null)}
              aria-label="Fechar conferência de gabarito"
              className="shrink-0 rounded-full p-1 text-[color-mix(in_srgb,var(--ink)_45%,transparent)] transition hover:bg-[var(--mist)] hover:text-[var(--ink)]"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  /* Banca/Disciplina/Assunto: no fluxo Caderno seguem juntos na grade de
     3 colunas (como antes). No fluxo Alvos a Disciplina ganha linha
     própria em largura total — o dropdown de matérias/decks e os avisos
     de rótulo ("Rótulo novo…", "Parece com…", "Nenhuma matéria/deck
     parecido…") abrem com a largura do modal, sem espremer na coluna do
     meio do grid nem se sobrepor à linha de Resultado/Causa. */
  const bancaField = (
    <ComboboxSelect
      label="Banca"
      value={banca}
      onChange={setBanca}
      options={BANCAS_SUGERIDAS}
      placeholder="FGV, Cebraspe…"
    />
  );
  const disciplinaField = (
    <MateriaDeckSelect
      label="Disciplina *"
      required
      value={disciplina}
      onChange={setDisciplina}
      placeholder="Português, RLM…"
    />
  );
  const assuntoField = (
    <div>
      <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
        Assunto
      </label>
      <input
        type="text"
        value={assunto}
        onChange={(e) => setAssunto(e.target.value)}
        placeholder="Crase, Equivalências…"
        className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--ink)] outline-none transition placeholder:text-[color-mix(in_srgb,var(--ink)_35%,transparent)] focus:border-[var(--signal)] focus:ring-2 focus:ring-[var(--signal-soft)]"
      />
    </div>
  );

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="space-y-4"
    >
      {/* Atalho para Gerar com IA: só no fluxo do Caderno (na aba Alvos o
          foco é a questão de prova; o gerador segue acessível pelo checkbox
          de flashcard inteligente aqui embaixo) */}
      {!isEditing && !isAlvosFlow && onSwitchToAI && (
        <div className="flex items-center justify-between rounded-lg bg-purple-500/10 border border-purple-500/20 p-2.5 text-xs text-purple-600 dark:text-purple-400">
          <div className="flex items-center gap-1.5 font-medium">
            <Bot size={14} className="shrink-0" />
            <span>Quer criar flashcards colando um texto de resumo?</span>
          </div>
          <button
            type="button"
            onClick={onSwitchToAI}
            className="font-bold underline hover:opacity-80 shrink-0 ml-2"
          >
            Gerar com IA →
          </button>
        </div>
      )}
      {/* Feedback */}
      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-[var(--radius-btn)] px-3 py-2.5 text-sm font-medium ${
            feedback.ok
              ? "bg-[color-mix(in_srgb,var(--ok)_12%,var(--surface))] text-[var(--ok)]"
              : "bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] text-[var(--warn)]"
          }`}
        >
          {feedback.ok ? (
            <CheckCircle size={16} />
          ) : (
            <AlertCircle size={16} />
          )}
          {feedback.msg}
        </div>
      )}

      {/* Fluxo Alvos: enunciado no topo — antes de Banca, Resultado, Causa
          e Regra Aprendida, para colar a questão sem rolar até o final */}
      {isAlvosFlow && enunciadoField}

      {/* Link ou Código */}
      <div>
        <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
          <Link2 size={12} className="mr-1 inline" />
          Link ou Código da Questão
        </label>
        <input
          type="text"
          value={codigoOuLink}
          onChange={(e) => setCodigoOuLink(e.target.value)}
          placeholder="Q4216278 ou https://qconcursos.com/..."
          className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--ink)] outline-none transition placeholder:text-[color-mix(in_srgb,var(--ink)_35%,transparent)] focus:border-[var(--signal)] focus:ring-2 focus:ring-[var(--signal-soft)]"
        />
      </div>

      {/* Banca + Disciplina + Assunto */}
      {isAlvosFlow ? (
        <div className="space-y-3">
          {disciplinaField}
          <div className="grid gap-3 sm:grid-cols-2">
            {bancaField}
            {assuntoField}
          </div>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {bancaField}
          {disciplinaField}
          {assuntoField}
        </div>
      )}

      {/* Resultado + Causa (Tags Rápidas) */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
            Resultado
          </label>
          <div className="flex flex-wrap gap-1.5">
            {(Object.entries(STATUS_RESULTADO_LABEL) as [StatusResultado, string][]).map(
              ([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setResultado(key)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    resultado === key
                      ? "bg-[var(--signal)] text-white shadow-sm"
                      : "bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] hover:bg-[var(--signal-soft)]"
                  }`}
                >
                  {label}
                </button>
              ),
            )}
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
            Causa do Erro
          </label>
          <div className="flex flex-wrap gap-1.5">
            {(Object.entries(CAUSA_ERRO_LABEL) as [CausaErro, string][]).map(
              ([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCausa(key)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    causa === key
                      ? "bg-[var(--warn)] text-white shadow-sm"
                      : "bg-[var(--mist)] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] hover:bg-[var(--warn-soft)]"
                  }`}
                >
                  {label}
                </button>
              ),
            )}
          </div>
        </div>
      </div>

      {/* Regra Aprendida — obrigatória no Caderno de Erros; opcional no
          fluxo Alvos (a questão colada no topo já é o registro; a
          reflexão pode amadurecer depois do treino) */}
      <div>
        <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
          📌 Regra Aprendida{!isAlvosFlow && " *"}
          {isAlvosFlow && (
            <span className="ml-1 text-[10px] font-normal normal-case tracking-normal text-[color-mix(in_srgb,var(--ink)_40%,transparent)]">
              (opcional)
            </span>
          )}
        </label>
        <textarea
          value={aprendizado}
          onChange={(e) => {
            const next = e.target.value;
            setAprendizado(next);
            // Fluxo Alvos: regra esvaziada com o flashcard IA marcado →
            // desmarca a geração (a IA analisa esse texto; sem ele a
            // opção fica desabilitada) direto no evento, sem efeito
            if (isAlvosFlow && criarFlashcard && !next.trim()) {
              setCriarFlashcard(false);
            }
          }}
          placeholder={
            isAlvosFlow
              ? "O que você quer lembrar desta questão na hora da prova… (pode ficar em branco)"
              : "A regra definitiva para não errar novamente…"
          }
          required={!isAlvosFlow}
          rows={4}
          maxLength={8000}
          className="w-full min-h-[96px] resize-y rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--ink)] outline-none transition placeholder:text-[color-mix(in_srgb,var(--ink)_35%,transparent)] focus:border-[var(--signal)] focus:ring-2 focus:ring-[var(--signal-soft)] leading-relaxed"
        />
        <p className="mt-0.5 text-right text-[10px] text-[color-mix(in_srgb,var(--ink)_35%,transparent)]">
          {aprendizado.length}/8000
        </p>
      </div>

      {/* Questão-Alvo de Prova + Modo de Variação por IA */}
      <div
        className={`rounded-[var(--radius)] border p-3.5 transition-all duration-150 ${
          isExamTarget
            ? "border-[color-mix(in_srgb,var(--warn)_45%,var(--line))] bg-[color-mix(in_srgb,var(--warn)_6%,var(--surface))] shadow-xs"
            : "border-[var(--line)] bg-[color-mix(in_srgb,var(--mist)_40%,var(--surface))] hover:bg-[var(--mist)]/60"
        }`}
      >
        <label className="flex items-start gap-3 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={isExamTarget}
            onChange={(e) => {
              const next = e.target.checked;
              setIsExamTarget(next);
              // Desmarcar reseta o modo de variação (default seguro)
              if (!next) setVariationMode("none");
            }}
            className="mt-0.5 size-4 rounded border-[var(--line)] text-[var(--warn)] focus:ring-[var(--warn)] cursor-pointer accent-[var(--warn)]"
          />
          <div className="space-y-1 select-none min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
                <Target size={13} className="text-[var(--warn)] shrink-0" />
                Questão-Alvo de Prova
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--warn)_12%,transparent)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warn)]">
                Simulado
              </span>
            </div>
            <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] leading-relaxed">
              Marque se a questão é um alvo de prova. No modo Simulado, o jogador de revisão gera instâncias de treino (variação) a cada aparição — você treina o raciocínio, não a posição da letra.
            </p>
          </div>
        </label>

        {isExamTarget && (
          <div className="mt-3 space-y-1.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
              Modo de variação
            </label>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2" role="radiogroup" aria-label="Modo de variação">
              {(Object.entries(AI_VARIATION_MODE_LABEL) as [AIVariationMode, string][]).map(
                ([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={variationMode === key}
                    onClick={() => setVariationMode(key)}
                    className={`flex items-center gap-1.5 rounded-[var(--radius-tag)] border px-3 py-2 text-left text-[11px] font-semibold transition ${
                      variationMode === key
                        ? "border-[var(--warn)] bg-[color-mix(in_srgb,var(--warn)_12%,var(--surface))] text-[var(--warn)] shadow-xs"
                        : "border-[var(--line)] bg-[var(--surface)] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <span
                      className={`size-2 shrink-0 rounded-full transition ${
                        variationMode === key
                          ? "bg-[var(--warn)]"
                          : "bg-[color-mix(in_srgb,var(--ink)_25%,transparent)]"
                      }`}
                    />
                    {label}
                  </button>
                ),
              )}
            </div>
            <p className="text-[10px] leading-relaxed text-[color-mix(in_srgb,var(--ink)_50%,transparent)]">
              {isAlvosFlow
                ? "Para a variação funcionar, cole o enunciado com as alternativas e o gabarito no campo “Enunciado da Questão” no topo. Embaralhar é 100% local; os modos com IA usam sua cota diária."
                : "Para a variação funcionar, cole o enunciado com as alternativas em “Mais campos”. Embaralhar é 100% local; os modos com IA usam sua cota diária."}
            </p>
          </div>
        )}
      </div>

      {/* Campos Opcionais Expansíveis (no fluxo Alvos só resta o vídeo —
          o enunciado já está fixo no topo) */}
      <button
        type="button"
        onClick={() => setExpandido(!expandido)}
        className="flex items-center gap-1 text-xs font-medium text-[var(--signal)] hover:underline"
      >
        {expandido ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        {expandido
          ? "Menos campos"
          : isAlvosFlow
            ? "Mais campos (vídeo de resolução)"
            : "Mais campos (vídeo, enunciado)"}
      </button>

      {expandido && (
        <div className="space-y-3 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--mist)] p-3">
          <div>
            <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
              <Video size={12} className="mr-1 inline" />
              Link do Vídeo / Resolução
            </label>
            <input
              type="url"
              value={linkVideo}
              onChange={(e) => setLinkVideo(e.target.value)}
              placeholder="https://youtube.com/watch?v=…"
              className="w-full rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--ink)] outline-none transition placeholder:text-[color-mix(in_srgb,var(--ink)_35%,transparent)] focus:border-[var(--signal)] focus:ring-2 focus:ring-[var(--signal-soft)]"
            />
          </div>
          {!isAlvosFlow && enunciadoField}
        </div>
      )}

      {/* Opção Opcional: Criar Flashcard com IA Imediato */}
      {!isEditing && (
        <div
          className={`rounded-[var(--radius)] border p-3.5 transition-all duration-150 ${
            criarFlashcard
              ? "border-[color-mix(in_srgb,#a855f7_45%,var(--line))] bg-[color-mix(in_srgb,#a855f7_6%,var(--surface))] shadow-xs"
              : "border-[var(--line)] bg-[color-mix(in_srgb,var(--mist)_40%,var(--surface))] hover:bg-[var(--mist)]/60"
          }`}
        >
          <label
            className={`flex items-start gap-3 text-xs ${
              aiFlashcardBlocked ? "cursor-not-allowed" : "cursor-pointer"
            }`}
          >
            <input
              type="checkbox"
              checked={criarFlashcard}
              onChange={(e) => setCriarFlashcard(e.target.checked)}
              disabled={aiFlashcardBlocked}
              className="mt-0.5 size-4 rounded border-[var(--line)] text-[var(--signal)] focus:ring-[var(--signal)] cursor-pointer accent-[var(--signal)] disabled:cursor-not-allowed disabled:opacity-40"
            />
            <div className="space-y-1 select-none min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
                  <Sparkles size={13} className="text-[#a855f7] dark:text-[#c084fc] shrink-0" />
                  Gerar flashcard inteligente com IA
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,#a855f7_12%,transparent)] px-2 py-0.5 text-[10px] font-semibold text-[#a855f7] dark:text-[#c084fc]">
                  Active Recall
                </span>
              </div>
              <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] leading-relaxed">
                A IA analisa sua regra aprendida e o contexto da questão para formular perguntas e respostas ideais. Se houver múltiplos conceitos no texto, cria cards atômicos automaticamente.
              </p>
              {aiFlashcardBlocked && (
                <p className="text-[11px] leading-relaxed text-[var(--warn)]">
                  Escreva uma Regra Aprendida acima para habilitar a geração
                  com IA.
                </p>
              )}
            </div>
          </label>
        </div>
      )}

      {/* Submit / Cancel */}
      <div className="flex items-center gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-sm font-semibold text-[var(--ink)] transition hover:bg-[var(--mist)] active:scale-[0.98]"
          >
            Cancelar
          </button>
        )}
        <button
          type="submit"
          disabled={saving || (isAlvosFlow && printExtraindo)}
          className="flex-1 flex items-center justify-center gap-2 rounded-[var(--radius-btn)] bg-[var(--signal)] px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60 cursor-pointer"
        >
          {saving ? (
            <Loader2 size={16} className="animate-spin" />
          ) : isEditing ? (
            <CheckCircle size={16} />
          ) : criarFlashcard ? (
            <Sparkles size={16} />
          ) : (
            <Plus size={16} />
          )}
          {saving
            ? criarFlashcard
              ? "Analisando com IA e salvando…"
              : "Salvando…"
            : isEditing
              ? "Salvar Alterações"
              : criarFlashcard
                ? "Salvar + Gerar com IA"
                : isAlvosFlow
                  ? "Salvar Questão-Alvo"
                  : "Salvar no Caderno"}
        </button>
      </div>
    </form>
  );
}
