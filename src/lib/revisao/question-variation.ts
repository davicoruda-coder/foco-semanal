/* ------------------------------------------------------------------ */
/*  Motor de variação de Questões-Alvo                                  */
/* ------------------------------------------------------------------ */
/*  Gera instâncias de treino a partir de uma QuestaoCaderno conforme  */
/*  o modo `ai_variation_mode` (ver migrate-questoes-exam-target.sql): */
/*                                                                     */
/*    'none'        → questão original intacta                        */
/*    'permutation' → embaralha alternativas remapeando o gabarito     */
/*                    (100% local, sem gastar tokens de IA)           */
/*    'semantic'    → reescrita fiel por IA (prompt de sistema         */
/*                    isolado + JSON estruturado)                      */
/*    'hybrid'      → variação semântica + embaralhamento              */
/*                                                                     */
/*  Trava anti-alucinação:                                             */
/*    - validação estrutural programática (mesma qtd. de alternativas, */
/*      exatamente uma correta, sem vazias/duplicadas, sem troca de    */
/*      gabarito);                                                     */
/*    - bloco de auto-checagem obrigatório no JSON da IA;              */
/*    - crítico (segunda chamada de IA) para exatas/lógica;             */
/*    - fallback automático para 'permutation' após até 2 tentativas    */
/*      — nunca trava o estudo do usuário.                             */
/*                                                                     */
/*  Módulo puro: não importa Supabase; a rota injeta a IA via          */
/*  `VariationAIDeps` (chamada sempre server-side, ver                 */
/*  src/app/api/revisao/gerar-variacao/route.ts).                       */
/* ------------------------------------------------------------------ */

import { extractJsonObject } from "@/lib/ai/json";
import type { AIChatOptions } from "@/lib/ai/types";
import type { AIVariationMode, QuestaoCaderno } from "./types";
import { isAIVariationMode } from "./types";

/* ------------------------------------------------------------------ */
/*  Tipos                                                              */
/* ------------------------------------------------------------------ */

/** Formato detectado localmente a partir do texto da questão. */
export type FormatoQuestao = "multipla_escolha" | "certo_errado" | "aberta";

/** Questão estruturada extraída do texto bruto (parser local, sem IA). */
export interface QuestaoEstruturada {
  formato: FormatoQuestao;
  /** Enunciado sem as alternativas (multipla_escolha). */
  enunciado: string;
  /** Alternativas como texto puro, sem letras/numeração. */
  alternativas: string[];
  /** Índice da correta (0-based); null = não identificado no texto. */
  answerIndex: number | null;
  /** Letra da correta quando aplicável (multipla_escolha). */
  answerLetter: string | null;
  /** Comentário/gabarito registrado após as alternativas (se houver). */
  comentario: string;
}

/** Instância pronta para o player de revisão. */
export interface QuestaoVariationInstance {
  id: string;
  questao_id: string;
  codigo_questao: string;
  formato: FormatoQuestao;
  statement: string;
  options: string[];
  answerIndex: number | null;
  answerLetter: string | null;
  explanation: string;
  banca: string;
  disciplina: string;
  assunto: string;
  /** Aprendizado-chave da questão original (contexto para o player). */
  aprendizado_chave: string;
  mode_requested: AIVariationMode;
  mode_used: AIVariationMode;
  /** Preenchido quando houve degradação (ex.: fallback para permutation). */
  fallback_reason: string;
  /** true quando o gabarito original era desconhecido e a IA o inferiu. */
  answer_inferred: boolean;
  /** true quando a instância passou pelo crítico de exatas/lógica. */
  verificado_pelo_critico: boolean;
  ai_used: boolean;
  tokens_used: number;
  generated_at: string;
}

/** Dependência de IA injetada pela rota (server-side). */
export interface VariationAIDeps {
  callAI: (options: AIChatOptions) => Promise<{
    content: string;
    tokensUsed: number;
  }>;
  /** Timeout por chamada de geração (default 45s). */
  timeoutMs?: number;
  /** Timeout da chamada do crítico (default 25s). */
  criticTimeoutMs?: number;
  /** Tentativas de geração semântica (default/máx: 2). */
  maxAttempts?: number;
  /** Diretrizes extras do administrador (Ajustes > IA). */
  customPrompt?: string;
}

export interface GerarVariacaoOpts {
  /** Override explícito do modo (default: questao.ai_variation_mode). */
  mode?: AIVariationMode;
}

/* ------------------------------------------------------------------ */
/*  Constantes                                                         */
/* ------------------------------------------------------------------ */

const LETRAS: readonly string[] = ["A", "B", "C", "D", "E", "F"];

const MAX_ENUNCIADO_CHARS = 6000;
const MAX_ALTERNATIVA_CHARS = 1500;
const MAX_EXPLICACAO_CHARS = 3000;

const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_CRITIC_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_ATTEMPTS = 2;

/* ------------------------------------------------------------------ */
/*  Parser local (sem IA) — QuestaoCaderno.enunciado_texto é texto      */
/*  livre; a estrutura (alternativas/gabarito) é extraída aqui.         */
/* ------------------------------------------------------------------ */

/** Marcador de alternativa em início de linha: "A)", "(A)", "A.", "A:", "a -", "**B)**". */
const RE_MARCADOR_ALTERNATIVA =
  /^\s*(?:\*\*|__|`)?\s*\(?\s*([A-Fa-f])\s*(?:[).:]|\s[-–—])\s*(.*)$/;

/** Cabeçalho da seção de gabarito/comentário: "Gabarito:", "Resposta: Certo" etc. */
const RE_CABECALHO_SECAO =
  /^\s*(?:\*\*|__|#+\s*)?(gabarito|resposta|resp\.|coment[aá]rios?|coment|feedback|solu[çc][ãa]o|justificativa|alternativa\s+correta)\b(.*)$/i;

/** "Gabarito: B" / "Resposta: C" / "Answer: D". */
const RE_GABARITO_LETRA_DIRETA =
  /\b(?:gabarito|resposta|answer)\b[^A-Ea-e0-9\n]{0,25}([A-E])(?![a-zA-Z])/i;

/** "Gabarito: letra B". */
const RE_GABARITO_LETRA_PALAVRA =
  /\b(?:gabarito|resposta|answer)\b[^A-Ea-e0-9\n]{0,25}letra\s+([A-E])(?![a-zA-Z])/i;

/** "a alternativa correta é a B". */
const RE_ALTERNATIVA_CORRETA_LETRA =
  /\balternativa\s+correta\b[^A-Ea-e0-9\n]{0,25}(?:é|e)?(?:\s+a\s*)?([A-E])(?![a-zA-Z])/i;

/** "letra B" isolada — só confiável em seção de gabarito/aprendizado. */
const RE_LETRA_SOLTA = /\bletra\s+([A-E])(?![a-zA-Z])/i;

/** Padrões de referência a letras reescritos após uma permutação. */
const RE_REFS_LETRA: RegExp[] = [
  new RegExp(RE_GABARITO_LETRA_DIRETA.source, "gi"),
  new RegExp(RE_GABARITO_LETRA_PALAVRA.source, "gi"),
  new RegExp(RE_ALTERNATIVA_CORRETA_LETRA.source, "gi"),
  new RegExp(RE_LETRA_SOLTA.source, "gi"),
  /\balternativa\s+([A-E])(?![a-zA-Z])/gi,
];

interface MarcadorAlternativa {
  /** Índice da letra (0 = A … 5 = F). */
  letra: number;
  texto: string;
  /** Linha (índice em `linhas`) onde o marcador aparece. */
  linha: number;
  /** Alternativa destacada em negrito/itálico markdown (provável gabarito). */
  negrito: boolean;
}

/** Remove marcação markdown residual (negrito/itálico) das pontas do texto. */
function limparMarcacao(texto: string): string {
  return texto
    .replace(/^\s*(?:\*\*|__|`)+/, "")
    .replace(/\s*(?:\*\*|__|`)+\s*$/, "")
    .trim();
}

/** true quando a linha inicia a seção de gabarito/comentário. */
function isLinhaCabecalhoSecao(linha: string): boolean {
  const m = linha.match(RE_CABECALHO_SECAO);
  if (!m) return false;
  const restante = (m[2] ?? "").trim();
  // "Gabarito: B" (com pontuação) sempre conta;
  // "Gabarito B" (sem pontuação) só quando a linha é curta.
  if (/^[:.\-–—]/.test(restante)) return true;
  return restante.length > 0 && restante.length <= 60;
}

function coletarMarcadores(linhas: string[]): MarcadorAlternativa[] {
  const marcadores: MarcadorAlternativa[] = [];
  for (let i = 0; i < linhas.length; i++) {
    const m = linhas[i].match(RE_MARCADOR_ALTERNATIVA);
    if (!m) continue;
    marcadores.push({
      letra: LETRAS.indexOf(m[1].toUpperCase()),
      texto: (m[2] ?? "").trim(),
      linha: i,
      negrito: /^\s*(\*\*|__)/.test(linhas[i]),
    });
  }
  return marcadores;
}

/**
 * Escolhe a melhor sequência de marcadores consecutivos (A, B, C…).
 * Em empate, prefere a última ocorrência (mais próxima do gabarito).
 */
function escolherSequencia(
  marcadores: MarcadorAlternativa[],
): MarcadorAlternativa[] | null {
  let melhor: MarcadorAlternativa[] = [];
  let atual: MarcadorAlternativa[] = [];

  const fechar = () => {
    if (atual.length >= 2 && atual.length >= melhor.length) melhor = atual;
    atual = [];
  };

  for (const m of marcadores) {
    if (atual.length === 0 || m.letra === atual[atual.length - 1].letra + 1) {
      atual.push(m);
    } else {
      fechar();
      atual = [m];
    }
  }
  fechar();

  return melhor.length >= 2 ? melhor : null;
}

/** Busca o índice da letra do gabarito nas fontes, na ordem dada. */
function letraGabaritoNasFontes(
  padrao: RegExp,
  fontes: string[],
): number | null {
  for (const fonte of fontes) {
    if (!fonte) continue;
    const m = fonte.match(padrao);
    if (m) {
      const idx = LETRAS.indexOf(m[1].toUpperCase());
      if (idx >= 0) return idx;
    }
  }
  return null;
}

/** Detecta o gabarito de múltipla escolha nas fontes de texto disponíveis. */
function detectarGabaritoMC(
  usados: MarcadorAlternativa[],
  comentario: string,
  enunciado: string,
  aprendizado: string,
): number | null {
  const principais = [comentario, enunciado, aprendizado];
  const secundarias = [comentario, aprendizado];

  const letra =
    letraGabaritoNasFontes(RE_GABARITO_LETRA_DIRETA, principais) ??
    letraGabaritoNasFontes(RE_GABARITO_LETRA_PALAVRA, principais) ??
    letraGabaritoNasFontes(RE_ALTERNATIVA_CORRETA_LETRA, principais) ??
    letraGabaritoNasFontes(RE_LETRA_SOLTA, secundarias);

  if (letra !== null) {
    const pos = usados.findIndex((m) => m.letra === letra);
    if (pos >= 0) return pos;
  }

  // Alternativa única destacada em negrito no texto colado
  const negritos = usados
    .map((m, i) => (m.negrito ? i : -1))
    .filter((i) => i >= 0);
  if (negritos.length === 1) return negritos[0];

  return null;
}

function montarMultiplaEscolha(
  linhas: string[],
  marcadores: MarcadorAlternativa[],
  aprendizado: string,
): QuestaoEstruturada {
  const textos: string[] = [];
  let comentario = "";
  let cortada = false;

  for (let i = 0; i < marcadores.length; i++) {
    const mk = marcadores[i];
    const limite =
      i + 1 < marcadores.length ? marcadores[i + 1].linha : linhas.length;
    const partes: string[] = mk.texto ? [mk.texto] : [];

    for (let j = mk.linha + 1; j < limite; j++) {
      if (isLinhaCabecalhoSecao(linhas[j])) {
        comentario = linhas.slice(j).join("\n").trim();
        cortada = true;
        break;
      }
      partes.push(linhas[j]);
    }

    while (partes.length > 0 && !partes[partes.length - 1].trim()) partes.pop();
    textos.push(limparMarcacao(partes.join("\n")));
    if (cortada) break;
  }

  const linhasEnunciado = linhas.slice(0, marcadores[0].linha);
  while (
    linhasEnunciado.length > 0 &&
    !linhasEnunciado[linhasEnunciado.length - 1].trim()
  ) {
    linhasEnunciado.pop();
  }
  const enunciado = linhasEnunciado.join("\n").trim();

  const usados = marcadores.slice(0, textos.length);
  const answerIndex = detectarGabaritoMC(usados, comentario, enunciado, aprendizado);

  return {
    formato: "multipla_escolha",
    enunciado,
    alternativas: textos,
    answerIndex,
    answerLetter:
      answerIndex !== null && answerIndex < textos.length
        ? LETRAS[answerIndex]
        : null,
    comentario,
  };
}

/** Detecta o valor de verdade (0 = Certo, 1 = Errado) de um item. */
function detectarGabaritoCertoErrado(
  comentario: string,
  enunciado: string,
  aprendizado: string,
): number | null {
  const fontes = [comentario, enunciado, aprendizado];
  for (const fonte of fontes) {
    if (!fonte) continue;

    const mPalavra = fonte.match(
      /\b(?:gabarito|resposta|answer)\b[^.;\n]{0,40}?\b(certo|certa|errado|errada|correto|correta|incorreto|incorreta|verdadeiro|verdadeira|falso|falsa)\b/i,
    );
    if (mPalavra) {
      return /^(certo|certa|correto|correta|verdadeiro|verdadeira)$/i.test(
        mPalavra[1],
      )
        ? 0
        : 1;
    }

    const mItem = fonte.match(/\bitem\s+(certo|errado)\b/i);
    if (mItem) return mItem[1].toLowerCase() === "certo" ? 0 : 1;

    // Cebraspe: "Gabarito: C" / "Gabarito: E"
    const mLetra = fonte.match(
      /\b(?:gabarito|resposta|answer)\b[^A-Ea-e0-9\n]{0,25}([CE])(?![a-zA-Z])/i,
    );
    if (mLetra) return mLetra[1].toUpperCase() === "C" ? 0 : 1;
  }
  return null;
}

function montarCertoErrado(
  linhas: string[],
  aprendizado: string,
): QuestaoEstruturada {
  let corte = -1;
  for (let i = 0; i < linhas.length; i++) {
    if (isLinhaCabecalhoSecao(linhas[i])) {
      corte = i;
      break;
    }
  }
  const enunciado = (corte >= 0 ? linhas.slice(0, corte) : linhas)
    .join("\n")
    .trim();
  const comentario =
    corte >= 0 ? linhas.slice(corte).join("\n").trim() : "";

  return {
    formato: "certo_errado",
    enunciado,
    alternativas: ["Certo", "Errado"],
    answerIndex: detectarGabaritoCertoErrado(comentario, enunciado, aprendizado),
    answerLetter: null,
    comentario,
  };
}

function montarAberta(linhas: string[]): QuestaoEstruturada {
  let corte = -1;
  for (let i = 0; i < linhas.length; i++) {
    if (isLinhaCabecalhoSecao(linhas[i])) {
      corte = i;
      break;
    }
  }
  return {
    formato: "aberta",
    enunciado: (corte >= 0 ? linhas.slice(0, corte) : linhas).join("\n").trim(),
    alternativas: [],
    answerIndex: null,
    answerLetter: null,
    comentario: corte >= 0 ? linhas.slice(corte).join("\n").trim() : "",
  };
}

/**
 * Extrai a estrutura da questão a partir do texto livre.
 * Ordem de preferência: múltipla escolha → certo/errado → aberta.
 * O gabarito é procurado no comentário, no enunciado e no
 * aprendizado-chave registrado pelo aluno.
 */
export function parseQuestaoTexto(
  enunciadoTexto: string,
  aprendizadoChave = "",
): QuestaoEstruturada {
  const enunciadoBruto = (enunciadoTexto ?? "").replace(/\r\n?/g, "\n");
  const linhas = enunciadoBruto.split("\n");

  const sequencia = escolherSequencia(coletarMarcadores(linhas));
  if (sequencia) return montarMultiplaEscolha(linhas, sequencia, aprendizadoChave);

  if (/\bjulgue|julgar o (?:item|enunciado)|certo\s+ou\s+errado/i.test(enunciadoBruto)) {
    return montarCertoErrado(linhas, aprendizadoChave);
  }

  return montarAberta(linhas);
}

/* ------------------------------------------------------------------ */
/*  Permutação (100% local, sem IA)                                    */
/* ------------------------------------------------------------------ */

function embaralhar(indices: number[]): number[] {
  const arr = [...indices];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Embaralha as alternativas e remapeia o gabarito sem alterar nenhum
 * texto. `permutacao[novoIndex] = antigoIndex`.
 */
export function permutarAlternativas(
  alternativas: string[],
  answerIndex: number | null,
): {
  alternativas: string[];
  answerIndex: number | null;
  permutacao: number[] | null;
} {
  const n = alternativas.length;
  if (n < 2) return { alternativas, answerIndex, permutacao: null };

  let ordem: number[] | null = null;
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const candidata = embaralhar(Array.from({ length: n }, (_, i) => i));
    if (!candidata.every((v, i) => v === i)) {
      ordem = candidata;
      break;
    }
  }
  // Última instância: rotação de uma posição (garante mudança visível)
  if (!ordem) ordem = [n - 1, ...Array.from({ length: n - 1 }, (_, i) => i)];

  return {
    alternativas: ordem.map((antigo) => alternativas[antigo]),
    answerIndex: answerIndex !== null ? ordem.indexOf(answerIndex) : null,
    permutacao: ordem,
  };
}

/**
 * Reescreve referências a letras (gabarito/alternativas) no texto após
 * uma permutação — sem isso, um "Gabarito: C" no comentário continuaria
 * apontando a letra antiga (e errada) na questão embaralhada.
 */
function remapearLetrasTexto(texto: string, ordem: number[]): string {
  if (!texto) return texto;
  const mapaLetra: Record<string, string> = {};
  ordem.forEach((antigo, novo) => {
    mapaLetra[LETRAS[antigo]] = LETRAS[novo];
  });

  let resultado = texto;
  for (const re of RE_REFS_LETRA) {
    resultado = resultado.replace(re, (match, letra: string) => {
      const nova = mapaLetra[letra.toUpperCase()];
      return nova ? match.replace(letra, nova) : match;
    });
  }
  return resultado;
}

/* ------------------------------------------------------------------ */
/*  Heurística: exatas/lógica exige verificação do crítico             */
/* ------------------------------------------------------------------ */

const RE_DISCIPLINA_EXATAS =
  /matem[aá]tic|c[aá]lculo|exatas|estat[ií]stic|f[ií]sic|qu[ií]mic|racioc[ií]nio\s+l[oó]gic|(?:^|\s|\()l[oó]gic|inform[aá]tic|cont[aá]bil|engenhari|financ|econom|geometri|[aá]lgebra|aritm[eé]tic/i;
const RE_SINAL_CALCULO =
  /R\$|\d\s*%|%\s*\d|\d\s*[+\-×x*÷/]\s*\d|=\s*\d|\bkm\b|\bm²\b|\bcm\b|\bkg\b|\bhoras?\b|\bminutos?\b|calcule|multiplique|divida|resultado/i;

/** true para questões de exatas/lógica objetiva — crítico obrigatório. */
export function isExatasOuLogica(
  questao: Pick<QuestaoCaderno, "disciplina" | "assunto">,
  estruturada: QuestaoEstruturada,
): boolean {
  if (RE_DISCIPLINA_EXATAS.test(`${questao.disciplina} ${questao.assunto}`)) {
    return true;
  }
  const texto = `${estruturada.enunciado}\n${estruturada.alternativas.join("\n")}`;
  return /\d/.test(texto) && RE_SINAL_CALCULO.test(texto);
}

/* ------------------------------------------------------------------ */
/*  Prompts (isolados, pt-BR, resposta em JSON estruturado)            */
/* ------------------------------------------------------------------ */

const SYSTEM_PROMPT_SEMANTICA = `Você é um elaborador sênior de questões de provas e concursos, especialista em gerar VARIÂNCIAS FIÉIS de questões existentes para treino de repetição espaçada (questões-alvo).

SUA MISSÃO: reescrever a questão fornecida parafraseando o enunciado e as alternativas (ou alterando valores numéricos, quando aplicável) MANTENDO EXATAMENTE o mesmo conceito avaliado, o mesmo nível de dificuldade e a mesma alternativa correta.

REGRAS INEGOCIÁVEIS (ANTI-ALUCINAÇÃO):
1. CONCEITO PRESERVADO: a variação deve testar exatamente o mesmo ponto da questão original — nem mais, nem menos.
2. GABARITO INVIOLÁVEL: a alternativa indicada como correta deve continuar INEQUÍVOCA e a ÚNICA correta. Nenhum distrator pode ficar ambíguo, parcialmente correto ou também correto.
3. NADA INVENTADO: não invente fatos, dispositivos de lei, dados, autores ou premissas que não estejam no original ou sejam conhecimento canônico consolidado da disciplina. Na dúvida, preserve a redação original.
4. QUANTIDADE EXATA: mantenha exatamente o mesmo número de alternativas da questão original.
5. EXATAS: se alterar valores numéricos, RECALCULE coerentemente TODAS as alternativas e confira mentalmente o resultado antes de responder.
6. ESTILO DE BANCA: linguagem formal de prova; NUNCA marque ou revele visualmente a alternativa correta; escreva as alternativas como texto puro, sem letras ou numeração (o sistema as posiciona depois).
7. AUTO-CHECAGEM OBRIGATÓRIA: antes de responder, reexamine criteriosamente sua própria variação e preencha o bloco "auto_verificacao" com honestidade — qualquer flag negativa faz a variação ser descartada. Prefira descartar a inventar.

FORMATO DE RESPOSTA — responda APENAS com JSON válido neste schema exato:
{
  "enunciado": "Novo enunciado parafraseado, coerente e completo",
  "alternativas": ["texto puro da 1ª alternativa", "texto puro da 2ª", "texto puro da 3ª", "texto puro da 4ª"],
  "indice_gabarito": 0,
  "explicacao": "Justificativa objetiva e curta do porquê a alternativa correta é a única correta",
  "auto_verificacao": {
    "gabarito_continua_inequivoco": true,
    "algum_distrator_ficou_ambiguo_ou_correto": false,
    "premissas_absurdas_inventadas": false,
    "conceito_e_dificuldade_preservados": true,
    "coerencia_matematica_gramatical": true,
    "observacoes": "nota breve da sua checagem"
  }
}

- "indice_gabarito" é o índice baseado em 0 (0 = primeira) da alternativa correta na NOVA lista "alternativas".
- Sem markdown, sem texto fora do JSON.`;

const SYSTEM_PROMPT_CRITICO = `Você é um AUDITOR RIGOROSO de questões de prova, especialista em exatas e lógica. Um elaborador gerou uma VARIÂNCIA de uma questão original e você deve decidir se ela é ÍNTEGRA para treino sério de estudante. Na dúvida, REPROVE.

VERIFIQUE COM RIGOR MÁXIMO:
(a) A alternativa indicada como gabarito da variação continua INEQUÍVOCA e CORRETA frente ao novo enunciado? Em questões numéricas, REFAÇA o cálculo passo a passo mentalmente e confira unidades e grandezas.
(b) Algum distrator se tornou ambíguo, parcialmente correto ou também correto?
(c) Alguma premissa absurda foi inventada (fatos, leis, dados ou valores incoerentes com o enunciado)?
(d) O conceito avaliado e o nível de dificuldade foram preservados em relação ao original?
(e) A coerência matemática (cálculos, unidades) e gramatical está intacta?

Responda APENAS com JSON válido neste schema exato:
{
  "veredito": "aprovado" ou "reprovado",
  "gabarito_mantido_correto": true,
  "algum_distrator_ambiguo_ou_correto": false,
  "premissas_absurdas_inventadas": false,
  "conceito_e_dificuldade_preservados": true,
  "coerencia_matematica_gramatical": true,
  "problemas": ["descrição curta de cada problema encontrado; vazio se aprovado"]
}

- Qualquer flag indicando problema exige "veredito": "reprovado".
- Sem markdown, sem texto fora do JSON.`;

function montarInstrucaoTarefa(estruturada: QuestaoEstruturada): string {
  const regras = [
    "Gere UMA variação de treino desta questão seguindo as regras do sistema.",
    "- Parafraseie o enunciado com linguagem natural de banca, SEM revelar a alternativa correta.",
    "- Mantenha exatamente o mesmo conceito avaliado e o mesmo nível de dificuldade.",
    "- NÃO invente fatos, leis, dados ou premissas novas; altere apenas a redação (ou valores numéricos em exatas, recalculando coerentemente TODAS as alternativas).",
    '- Preencha o bloco "auto_verificacao" com honestidade — variação reprovada na auto-checagem é descartada.',
  ];
  if (estruturada.formato === "multipla_escolha") {
    regras.push(
      `- Responda com exatamente ${estruturada.alternativas.length} alternativas no campo "alternativas" (texto puro, sem letras — o sistema posiciona).`,
      `- "indice_gabarito" (0 = primeira) deve apontar a alternativa correta NA NOVA ordem que você escreveu.`,
    );
    if (estruturada.answerIndex === null) {
      regras.push(
        '- O gabarito original NÃO foi identificado no texto: determine "indice_gabarito" SOMENTE se a resposta canônica for inequívoca; na dúvida, responda "gabarito_continua_inequivoco": false (descartar é melhor que inventar).',
      );
    }
  } else if (estruturada.formato === "certo_errado") {
    regras.push(
      '- Responda com "alternativas": ["Certo", "Errado"].',
      "- O item deve continuar Certo se era Certo e Errado se era Errado — a variação NÃO pode inverter o valor de verdade.",
    );
    if (estruturada.answerIndex === null) {
      regras.push(
        "- Valor de verdade original não identificado: determine-o SOMENTE se for inequívoco; na dúvida, responda \"gabarito_continua_inequivoco\": false.",
      );
    }
  } else {
    regras.push(
      '- Responda com "alternativas": [] (questão discursiva — apenas o enunciado é variado).',
    );
  }
  return regras.join("\n");
}

function montarPromptSemantico(
  questao: QuestaoCaderno,
  estruturada: QuestaoEstruturada,
): string {
  const contexto: string[] = [];
  if (questao.banca) contexto.push(`Banca: ${questao.banca}`);
  if (questao.disciplina) contexto.push(`Disciplina: ${questao.disciplina}`);
  if (questao.assunto) contexto.push(`Assunto: ${questao.assunto}`);

  const linhas: string[] = ["[QUESTÃO-ALVO ORIGINAL]"];
  if (contexto.length) linhas.push(contexto.join(" | "));
  linhas.push("", "Enunciado:", estruturada.enunciado || "(sem enunciado registrado)");

  if (estruturada.formato === "multipla_escolha") {
    linhas.push(
      "",
      `Alternativas (${estruturada.alternativas.length} no total — a marcada com ← CORRETA é o gabarito original):`,
    );
    estruturada.alternativas.forEach((alt, i) => {
      const marca = estruturada.answerIndex === i ? "  ← CORRETA" : "";
      linhas.push(`${LETRAS[i]}) ${alt}${marca}`);
    });
  } else if (estruturada.formato === "certo_errado") {
    const valor =
      estruturada.answerIndex === 0
        ? "CERTO"
        : estruturada.answerIndex === 1
          ? "ERRADO"
          : "NÃO IDENTIFICADO";
    linhas.push("", `Valor de verdade do item original: ${valor}`);
  }

  if (estruturada.comentario)
    linhas.push("", "Comentário/gabarito registrado no original:", estruturada.comentario);
  if (questao.aprendizado_chave)
    linhas.push("", "Aprendizado registrado pelo aluno:", questao.aprendizado_chave);

  linhas.push("", "TAREFA:", montarInstrucaoTarefa(estruturada));
  return linhas.join("\n");
}

function montarPromptCritico(
  estruturada: QuestaoEstruturada,
  candidato: CandidatoSemantico,
): string {
  const original = {
    formato: estruturada.formato,
    enunciado: estruturada.enunciado,
    alternativas: estruturada.alternativas.map((texto, i) => ({
      letra:
        estruturada.formato === "multipla_escolha" ? LETRAS[i] : undefined,
      texto,
      correta: estruturada.answerIndex === i ? true : undefined,
    })),
    gabarito_original: estruturada.answerIndex,
  };
  const variacao = {
    enunciado: candidato.enunciado,
    alternativas: candidato.alternativas,
    indice_gabarito: candidato.indiceGabarito,
  };
  return [
    `Formato da questão: ${estruturada.formato}.`,
    "Audite a VARIAÇÃO abaixo frente à questão ORIGINAL.",
    "",
    "[ORIGINAL]",
    JSON.stringify(original, null, 2),
    "",
    "[VARIAÇÃO GERADA]",
    JSON.stringify(variacao, null, 2),
    "",
    "Aplique as verificações (a)–(e) do sistema e responda APENAS com o JSON de veredito.",
  ].join("\n");
}

/* ------------------------------------------------------------------ */
/*  Parse + validação anti-alucinação da resposta da IA                 */
/* ------------------------------------------------------------------ */

interface AutoVerificacao {
  gabaritoContinuaInequivoco: boolean;
  distratorAmbiguoOuCorreto: boolean;
  premissasInventadas: boolean;
  conceitoDificuldadePreservados: boolean;
  coerenciaMatematicaGramatical: boolean;
}

interface CandidatoSemantico {
  enunciado: string;
  alternativas: string[];
  indiceGabarito: number | null;
  explicacao: string;
  autoVerificacao: AutoVerificacao;
}

/** Remove letras/numeração ecoadas pela IA no início das alternativas. */
function limparPrefixoAlternativa(texto: string): string {
  return texto
    .replace(/^\s*(?:\(?[A-Fa-f]\s*[).:\-–—]\s*)+/, "")
    .replace(/^\s*[•\-–—]\s*/, "")
    .trim();
}

/** Extrai e normaliza o candidato do JSON devolvido pela IA. */
function parseCandidatoSemantico(raw: string): CandidatoSemantico | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const enunciado = typeof obj.enunciado === "string" ? obj.enunciado.trim() : "";
  if (!enunciado) return null;

  const alternativas = Array.isArray(obj.alternativas)
    ? obj.alternativas
        .filter((a: unknown): a is string => typeof a === "string")
        .map((a: string) => limparPrefixoAlternativa(a))
    : [];

  let indiceGabarito: number | null = null;
  if (
    typeof obj.indice_gabarito === "number" &&
    Number.isInteger(obj.indice_gabarito)
  ) {
    indiceGabarito = obj.indice_gabarito;
  } else if (typeof obj.letra_gabarito === "string") {
    const idx = LETRAS.indexOf(obj.letra_gabarito.trim().toUpperCase());
    if (idx >= 0) indiceGabarito = idx;
  }

  const av = (obj.auto_verificacao ?? {}) as Record<string, unknown>;
  const autoVerificacao: AutoVerificacao = {
    // Flags ausentes contam como reprovação (conservador anti-alucinação)
    gabaritoContinuaInequivoco: av.gabarito_continua_inequivoco === true,
    distratorAmbiguoOuCorreto:
      av.algum_distrator_ficou_ambiguo_ou_correto === true,
    premissasInventadas: av.premissas_absurdas_inventadas === true,
    conceitoDificuldadePreservados:
      av.conceito_e_dificuldade_preservados === true,
    coerenciaMatematicaGramatical:
      av.coerencia_matematica_gramatical === true,
  };

  return {
    enunciado,
    alternativas,
    indiceGabarito,
    explicacao: typeof obj.explicacao === "string" ? obj.explicacao.trim() : "",
    autoVerificacao,
  };
}

/** Comparação normalizada (acentos/caixa/espaços) para travas de integridade. */
function normalizarParaComparacao(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Trava anti-alucinação estrutural:
 *  - mesma quantidade de alternativas da original;
 *  - exatamente uma correta (índice válido e único);
 *  - sem strings vazias ou alternativas duplicadas;
 *  - sem troca de gabarito (a nova correta não pode ser cópia de um
 *    distrator original) nem inversão de valor de verdade;
 *  - auto-checagem da IA integralmente positiva;
 *  - a variação precisa, de fato, variar (senão não há treino).
 */
function validarCandidatoSemantico(
  estruturada: QuestaoEstruturada,
  candidato: CandidatoSemantico,
): { ok: boolean; motivo: string } {
  const av = candidato.autoVerificacao;
  if (!av.gabaritoContinuaInequivoco)
    return { ok: false, motivo: "auto-checagem: gabarito não permaneceu inequívoco" };
  if (av.distratorAmbiguoOuCorreto)
    return { ok: false, motivo: "auto-checagem: distrator ambíguo ou também correto" };
  if (av.premissasInventadas)
    return { ok: false, motivo: "auto-checagem: premissas absurdas inventadas" };
  if (!av.conceitoDificuldadePreservados)
    return { ok: false, motivo: "auto-checagem: conceito/dificuldade não preservados" };
  if (!av.coerenciaMatematicaGramatical)
    return { ok: false, motivo: "auto-checagem: incoerência matemática/gramatical" };

  if (!candidato.enunciado)
    return { ok: false, motivo: "enunciado vazio na variação" };
  if (candidato.enunciado.length > MAX_ENUNCIADO_CHARS)
    return { ok: false, motivo: "enunciado da variação excede o limite de tamanho" };

  const enunciadoMudou =
    normalizarParaComparacao(candidato.enunciado) !==
    normalizarParaComparacao(estruturada.enunciado);

  if (estruturada.formato === "multipla_escolha") {
    if (candidato.alternativas.length !== estruturada.alternativas.length) {
      return {
        ok: false,
        motivo: `quantidade de alternativas divergente (${candidato.alternativas.length} ≠ ${estruturada.alternativas.length})`,
      };
    }
    if (candidato.alternativas.some((a) => !a))
      return { ok: false, motivo: "alternativa vazia na variação" };

    const vistos = new Set<string>();
    for (const alt of candidato.alternativas) {
      const chave = normalizarParaComparacao(alt);
      if (vistos.has(chave)) return { ok: false, motivo: "alternativas duplicadas na variação" };
      vistos.add(chave);
    }

    if (
      candidato.indiceGabarito === null ||
      candidato.indiceGabarito < 0 ||
      candidato.indiceGabarito >= candidato.alternativas.length
    ) {
      return { ok: false, motivo: "índice de gabarito ausente ou inválido" };
    }

    // Anti-troca de gabarito: a correta da variação não pode ter virado
    // cópia exata de um distrator original (cheiro de gabarito trocado).
    if (estruturada.answerIndex !== null) {
      const distratoresOriginais = estruturada.alternativas
        .filter((_, i) => i !== estruturada.answerIndex)
        .map(normalizarParaComparacao);
      const novaCorreta = normalizarParaComparacao(
        candidato.alternativas[candidato.indiceGabarito],
      );
      if (distratoresOriginais.includes(novaCorreta)) {
        return { ok: false, motivo: "gabarito trocado: a nova correta copia um distrator original" };
      }
    }

    const algumaMudou = candidato.alternativas.some(
      (alt, i) =>
        normalizarParaComparacao(alt) !==
        normalizarParaComparacao(estruturada.alternativas[i] ?? ""),
    );
    if (!enunciadoMudou && !algumaMudou)
      return { ok: false, motivo: "variação idêntica à original (sem alteração perceptível)" };
  } else if (estruturada.formato === "certo_errado") {
    if (
      candidato.indiceGabarito !== null &&
      candidato.indiceGabarito !== 0 &&
      candidato.indiceGabarito !== 1
    ) {
      return { ok: false, motivo: "índice de gabarito inválido para certo/errado" };
    }
    if (
      estruturada.answerIndex !== null &&
      candidato.indiceGabarito !== estruturada.answerIndex
    ) {
      return { ok: false, motivo: "valor de verdade (certo/errado) alterado pela IA" };
    }
    if (!enunciadoMudou)
      return { ok: false, motivo: "variação idêntica à original (sem alteração perceptível)" };
  } else {
    if (!enunciadoMudou)
      return { ok: false, motivo: "variação idêntica à original (sem alteração perceptível)" };
  }

  return { ok: true, motivo: "" };
}

/** Parse do veredito do crítico (segunda opinião da IA). */
function parseVereditoCritico(
  raw: string,
): { aprovado: boolean; problemas: string[] } | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const veredito =
    typeof obj.veredito === "string" ? obj.veredito.trim().toLowerCase() : "";
  const problemas = Array.isArray(obj.problemas)
    ? obj.problemas
        .filter(
          (p: unknown): p is string =>
            typeof p === "string" && p.trim().length > 0,
        )
        .map((p: string) => p.trim())
    : [];

  // Flags explícitas negativas têm poder de veto sobre o veredito.
  const aprovado =
    veredito === "aprovado" &&
    obj.gabarito_mantido_correto !== false &&
    obj.algum_distrator_ambiguo_ou_correto !== true &&
    obj.premissas_absurdas_inventadas !== true &&
    obj.conceito_e_dificuldade_preservados !== false &&
    obj.coerencia_matematica_gramatical !== false;

  return { aprovado, problemas };
}

/* ------------------------------------------------------------------ */
/*  Montagem de instâncias                                             */
/* ------------------------------------------------------------------ */

function gerarIdInstancia(): string {
  const uuid =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `var_${uuid}`;
}

function clampTexto(texto: string | undefined, max: number): string {
  if (!texto) return "";
  return texto.trim().slice(0, max);
}

function montarInstanciaOriginal(
  questao: QuestaoCaderno,
  estruturada: QuestaoEstruturada,
  modeRequested: AIVariationMode,
  fallbackReason: string,
): QuestaoVariationInstance {
  return {
    id: gerarIdInstancia(),
    questao_id: questao.id,
    codigo_questao: questao.codigo_questao,
    formato: estruturada.formato,
    statement: clampTexto(estruturada.enunciado, MAX_ENUNCIADO_CHARS),
    options: estruturada.alternativas.map((a) => clampTexto(a, MAX_ALTERNATIVA_CHARS)),
    answerIndex: estruturada.answerIndex,
    answerLetter: estruturada.answerLetter,
    explanation: clampTexto(estruturada.comentario, MAX_EXPLICACAO_CHARS),
    banca: questao.banca,
    disciplina: questao.disciplina,
    assunto: questao.assunto,
    aprendizado_chave: questao.aprendizado_chave,
    mode_requested: modeRequested,
    mode_used: "none",
    fallback_reason: fallbackReason,
    answer_inferred: false,
    verificado_pelo_critico: false,
    ai_used: false,
    tokens_used: 0,
    generated_at: new Date().toISOString(),
  };
}

function montarInstanciaPermutada(
  questao: QuestaoCaderno,
  estruturada: QuestaoEstruturada,
  modeRequested: AIVariationMode,
  fallbackReason: string,
): QuestaoVariationInstance {
  const perm = permutarAlternativas(estruturada.alternativas, estruturada.answerIndex);
  const ordem = perm.permutacao ?? [];

  return {
    ...montarInstanciaOriginal(questao, estruturada, modeRequested, fallbackReason),
    options: perm.alternativas.map((a) => clampTexto(a, MAX_ALTERNATIVA_CHARS)),
    answerIndex: perm.answerIndex,
    answerLetter:
      perm.answerIndex !== null && perm.answerIndex < perm.alternativas.length
        ? LETRAS[perm.answerIndex]
        : null,
    // Referências a letras do gabarito/comentário seguem a nova ordem
    statement: ordem.length
      ? remapearLetrasTexto(estruturada.enunciado, ordem)
      : estruturada.enunciado,
    explanation: ordem.length
      ? remapearLetrasTexto(estruturada.comentario, ordem)
      : estruturada.comentario,
    mode_used: "permutation",
  };
}

function montarInstanciaSemantica(
  questao: QuestaoCaderno,
  estruturada: QuestaoEstruturada,
  candidato: CandidatoSemantico,
  modeRequested: AIVariationMode,
  tokensTotais: number,
  verificadoPeloCritico: boolean,
): QuestaoVariationInstance {
  let options = candidato.alternativas.map((a) => clampTexto(a, MAX_ALTERNATIVA_CHARS));
  let answerIndex = candidato.indiceGabarito;
  let statement = clampTexto(candidato.enunciado, MAX_ENUNCIADO_CHARS);
  let explanation = clampTexto(candidato.explicacao, MAX_EXPLICACAO_CHARS);

  // Formatos não-multipla_escolha: estrutura canônica e determinística
  if (estruturada.formato === "certo_errado") {
    options = ["Certo", "Errado"];
  } else if (estruturada.formato === "aberta") {
    options = [];
    answerIndex = null;
  }

  // 'hybrid': embaralha as alternativas da variação semântica
  if (modeRequested === "hybrid" && options.length >= 2) {
    const perm = permutarAlternativas(options, answerIndex);
    options = perm.alternativas;
    answerIndex = perm.answerIndex;
    if (perm.permutacao) {
      statement = remapearLetrasTexto(statement, perm.permutacao);
      explanation = remapearLetrasTexto(explanation, perm.permutacao);
    }
  }

  return {
    id: gerarIdInstancia(),
    questao_id: questao.id,
    codigo_questao: questao.codigo_questao,
    formato: estruturada.formato,
    statement,
    options,
    answerIndex,
    answerLetter:
      estruturada.formato === "multipla_escolha" &&
      answerIndex !== null &&
      answerIndex < options.length
        ? LETRAS[answerIndex]
        : null,
    explanation,
    banca: questao.banca,
    disciplina: questao.disciplina,
    assunto: questao.assunto,
    aprendizado_chave: questao.aprendizado_chave,
    mode_requested: modeRequested,
    mode_used: modeRequested, // 'semantic' ou 'hybrid'
    fallback_reason: "",
    answer_inferred: estruturada.answerIndex === null && answerIndex !== null,
    verificado_pelo_critico: verificadoPeloCritico,
    ai_used: true,
    tokens_used: tokensTotais,
    generated_at: new Date().toISOString(),
  };
}

/** Fallback seguro: permutação sobre a ORIGINAL (nunca trava o estudo). */
function fallbackPermutacao(
  questao: QuestaoCaderno,
  estruturada: QuestaoEstruturada,
  modeRequested: AIVariationMode,
  motivo: string,
): QuestaoVariationInstance {
  if (
    estruturada.formato === "multipla_escolha" &&
    estruturada.alternativas.length >= 2
  ) {
    return montarInstanciaPermutada(questao, estruturada, modeRequested, motivo);
  }
  return montarInstanciaOriginal(
    questao,
    estruturada,
    modeRequested,
    `${motivo} — e a questão não tem alternativas para permutar`,
  );
}

/* ------------------------------------------------------------------ */
/*  Utilitários                                                        */
/* ------------------------------------------------------------------ */

/** Corre com timeout — a IA travando não pode travar o estudo. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} (${Math.round(ms / 1000)}s)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/* ------------------------------------------------------------------ */
/*  Orquestrador                                                       */
/* ------------------------------------------------------------------ */

/**
 * Gera a instância de treino de uma questão-alvo conforme o modo
 * configurado. `deps` só é necessário para 'semantic'/'hybrid'; sem IA
 * (ou com IA falhando) o motor degrada para 'permutation' automaticamente.
 */
export async function gerarVariacaoQuestao(
  questao: QuestaoCaderno,
  deps?: VariationAIDeps | null,
  opts?: GerarVariacaoOpts,
): Promise<QuestaoVariationInstance> {
  const modeRequested: AIVariationMode = isAIVariationMode(opts?.mode)
    ? opts.mode
    : isAIVariationMode(questao.ai_variation_mode)
      ? questao.ai_variation_mode
      : "none";

  const estruturada = parseQuestaoTexto(
    questao.enunciado_texto,
    questao.aprendizado_chave,
  );

  // 'none' → questão original intacta
  if (modeRequested === "none") {
    return montarInstanciaOriginal(questao, estruturada, modeRequested, "");
  }

  // 'permutation' → embaralhamento local, sem gastar tokens de IA
  if (modeRequested === "permutation") {
    if (
      estruturada.formato !== "multipla_escolha" ||
      estruturada.alternativas.length < 2
    ) {
      return montarInstanciaOriginal(
        questao,
        estruturada,
        modeRequested,
        "questão sem alternativas identificadas para permutar — original devolvida",
      );
    }
    return montarInstanciaPermutada(questao, estruturada, modeRequested, "");
  }

  // 'semantic' | 'hybrid'
  if (!deps) {
    return fallbackPermutacao(
      questao,
      estruturada,
      modeRequested,
      "IA indisponível — aplicada permutação local",
    );
  }

  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const criticTimeoutMs = deps.criticTimeoutMs ?? DEFAULT_CRITIC_TIMEOUT_MS;
  const maxAttempts = Math.max(
    1,
    Math.min(3, deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
  );
  const deveCriticar = isExatasOuLogica(questao, estruturada);

  const systemPrompt = deps.customPrompt
    ? `${SYSTEM_PROMPT_SEMANTICA}\n\nDIRETRIZES ADICIONAIS DO ELABORADOR (ADMINISTRADOR):\n${deps.customPrompt}\n\nIMPORTANTE: Responda ESTRITAMENTE em formato JSON válido com o schema solicitado.`
    : SYSTEM_PROMPT_SEMANTICA;

  let tokensTotais = 0;
  const motivosFalha: string[] = [];

  for (let tentativa = 1; tentativa <= maxAttempts; tentativa++) {
    try {
      // 1. Geração semântica
      const geracao = await withTimeout(
        deps.callAI({
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: montarPromptSemantico(questao, estruturada) },
          ],
          temperature: 0.4, // Paráfrase pede um pouco de liberdade, ainda controlada
          maxTokens: 3500,
          responseFormat: "json_object",
        }),
        timeoutMs,
        "timeout na geração da variação",
      );
      tokensTotais += geracao.tokensUsed || 0;

      // 2. Parse + validação estrutural (trava anti-alucinação)
      const candidato = parseCandidatoSemantico(geracao.content);
      if (!candidato) {
        motivosFalha.push(`tentativa ${tentativa}: resposta fora do schema JSON`);
        continue;
      }
      const validacao = validarCandidatoSemantico(estruturada, candidato);
      if (!validacao.ok) {
        motivosFalha.push(`tentativa ${tentativa}: ${validacao.motivo}`);
        continue;
      }

      // 3. Crítico (obrigatório para exatas/lógica objetiva)
      if (deveCriticar) {
        const critica = await withTimeout(
          deps.callAI({
            messages: [
              { role: "system", content: SYSTEM_PROMPT_CRITICO },
              { role: "user", content: montarPromptCritico(estruturada, candidato) },
            ],
            temperature: 0.1, // Auditoria pede máxima determinação
            maxTokens: 900,
            responseFormat: "json_object",
          }),
          criticTimeoutMs,
          "timeout na verificação do crítico",
        );
        tokensTotais += critica.tokensUsed || 0;

        const veredito = parseVereditoCritico(critica.content);
        if (!veredito) {
          motivosFalha.push(`tentativa ${tentativa}: crítico fora do schema JSON`);
          continue;
        }
        if (!veredito.aprovado) {
          const detalhe = veredito.problemas[0] ? ` — ${veredito.problemas[0]}` : "";
          motivosFalha.push(`tentativa ${tentativa}: reprovada pelo crítico${detalhe}`);
          continue;
        }
      }

      // 4. Sucesso — instância pronta ('hybrid' permuta em cima do semântico)
      return montarInstanciaSemantica(
        questao,
        estruturada,
        candidato,
        modeRequested,
        tokensTotais,
        deveCriticar,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "erro desconhecido na IA";
      motivosFalha.push(`tentativa ${tentativa}: ${msg}`);
    }
  }

  // 5. Fallback seguro — permutação sobre a original; nunca trava o estudo
  const instancia = fallbackPermutacao(
    questao,
    estruturada,
    modeRequested,
    `variação semântica indisponível após ${maxAttempts} tentativa(s) — aplicada permutação local. Motivos: ${motivosFalha.join("; ")}`,
  );
  // Tokens consumidos nas tentativas falhas ainda contam no registro de uso
  instancia.tokens_used = tokensTotais;
  return instancia;
}
