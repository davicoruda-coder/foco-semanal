"use client";

import { useState } from "react";
import {
  BookOpenCheck,
  BrainCircuit,
  CalendarDays,
  ChevronDown,
  Flame,
  GraduationCap,
  Layers,
  Lightbulb,
  ListChecks,
  RotateCw,
  Sparkles,
  Target,
} from "lucide-react";

interface TutorialTopic {
  id: string;
  icon: typeof RotateCw;
  title: string;
  badge: string;
  summary: string;
  concept: string;
  steps: string[];
  tip: string;
}

const TOPICS: TutorialTopic[] = [
  {
    id: "ciclo",
    icon: RotateCw,
    title: "Ciclo de Estudos & Pesos (1x, 2x, 3x, 4x)",
    badge: "O Coração do App",
    summary: "Fluxo contínuo inteligente com matérias intercaladas por peso e meta.",
    concept:
      "Em vez de uma grade rígida com horários fixos que geram frustração quando você atrasa, o ciclo é uma fila dinâmica. Matérias com maior peso (dificuldade ou importância) aparecem mais vezes no ciclo de forma intercalada — nunca repetidas em sequência!",
    steps: [
      "Configure em Matérias o tempo e o peso de cada matéria (1x, 2x, 3x ou 4x).",
      "Ordem Base e Preferência (Setas ▲ / ▼): Os números (1, 2, 3...) e as setas à esquerda de cada matéria definem a sua ordem de preferência de partida. Ao resetar ou iniciar um novo ciclo, a matéria nº 1 é a primeira a receber o status 'Próxima'. Se duas matérias empatarem no cálculo de espaçamento de pesos, a que estiver mais acima tem a prioridade de desempate.",
      "Como funcionam os pesos: se Português tem peso 2x e História tem 1x, você estuda Português ➔ História ➔ Português. Você cumpre 2 blocos de Português no ciclo, mas com outra matéria no meio para não cansar a mente.",
      "Acompanhe o indicador (ex.: 0/2, 1/2): ao concluir cada passagem, o contador sobe. Quando atingir a meta (2/2), a matéria fica verde e aguarda as demais terminarem para reiniciar o ciclo completo.",
      "Concluir antecipadamente: se terminar antes do timer acabar, basta clicar no botão de avançar (⏭) na barra de sessão para passar imediatamente para a próxima matéria.",
      "Flexibilidade e Recálculo Automático: se você inativar, excluir ou incluir novas matérias na sua grade, o ciclo recalcula a ordem e a próxima matéria em tempo real. O progresso já estudado hoje permanece 100% seguro.",
    ],
    tip: "Dê peso 2x ou 3x para matérias com maior grau de dificuldade, que você mais erra em exercícios ou que têm maior relevância nos seus objetivos (como provas, exames ou editais).",
  },
  {
    id: "ciencia-ciclo",
    icon: GraduationCap,
    title: "Em que Estudos se Baseia o Ciclo do FocoHub?",
    badge: "Base Científica",
    summary:
      "Fundamentado na Prática Intercalada (Rohrer & Taylor), Repetição Espaçada (Ebbinghaus) e Ciclos Ponderados.",
    concept:
      "O modelo do FocoHub rompe com o modelo ultrapassado de 'grade horária fixa' (que gera culpa e acúmulo de atrasos ao primeiro imprevisto). Nossa metodologia é fundamentada na psicologia cognitiva e na neurociência da aprendizagem, combinando pilares cientificamente comprovados para maximizar a retenção e reduzir a fadiga mental.",
    steps: [
      "Prática Intercalada (Interleaving Effect): Pesquisas em psicologia cognitiva (Doug Rohrer, Kelli Taylor e Robert Bjork) comprovam que alternar entre disciplinas diferentes desenvolve maior flexibilidade neural e retenção de longo prazo muito superior ao estudo massivo ou em bloco (horas seguidas da mesma matéria).",
      "Efeito de Espaçamento (Spaced Practice): Descoberto por Hermann Ebbinghaus e validado por neurocientistas modernos, o princípio demonstra que revisitar um conteúdo após um intervalo (onde seu cérebro processou outras matérias) reativa as sinapses no momento exato em que a curva do esquecimento começaria a atuar.",
      "Metodologia de Ciclos Ponderados de Alto Rendimento: Prática consagrada na preparação de candidatos para os concursos e vestibulares mais concorridos do país. O ciclo é um fluxo contínuo e sem horários rígidos: você nunca 'perde o dia' ou 'atrasa a matéria'; o ciclo simplesmente espera você retornar e continua exatamente de onde parou.",
      "Algoritmo em Rodadas Justas: Matérias com maior peso (2x, 3x, 4x) ganham mais passagens, mas o algoritmo do FocoHub organiza o ciclo em rodadas. Isso significa que todas as matérias ativas cumprem a 1ª rodada antes que matérias de maior peso repitam sua vez, evitando repetições seguidas e respeitando o descanso cognitivo.",
      "Fim da Fadiga de Decisão (Carga Cognitiva): Decidir 'o que estudar hoje' consome energia mental e estimula a procrastinação. O ciclo calcula e entrega a próxima matéria automaticamente, permitindo que 100% da sua energia seja direcionada ao aprendizado.",
    ],
    tip: "A neurociência recomenda sessões de 30 a 75 minutos por disciplina intercalada, seguidas por pausas ativas curtas (5 a 15 min). Durante a pausa, o cérebro realiza a consolidação das memórias em segundo plano.",
  },
  {
    id: "sessao",
    icon: Flame,
    title: "Sessão Contínua & Modo Foco",
    badge: "Produtividade",
    summary: "Ciclo guiado com alternância automática entre foco e descanso.",
    concept:
      "Transforme sua fila de matérias em uma sessão contínua sem precisar configurar cronômetros manuais a cada troca de disciplina.",
    steps: [
      "No topo da tela Hoje, clique em 'Iniciar sessão' para agrupar as próximas matérias da fila em uma sessão de foco contínuo.",
      "Controles da sessão: use a barra do topo para pausar/retomar a sessão, avançar matéria (⏭), recomeçar o bloco do início (↻) ou encerrar os estudos (✕).",
      "Finalizar matéria em play: clique no ícone de avançar (⏭) na barra de sessão para salvar o foco, registrar anotações e passar imediatamente para a próxima.",
      "Descanso entre sessões: ao concluir as matérias do bloco, o sistema inicia automaticamente a pausa configurada por você em Ajustes (ex.: 5 a 15 min), com alarme sonoro suave antes da próxima sessão.",
      "Proteção Total contra Quedas (Offline & Falta de Luz): seu tempo de foco é computado em fatias seguras a cada 5 segundos no disco. Se você fechar a aba, a conexão oscilar ou a energia cair, o bloco e o tempo restante são restaurados intactos ao reabrir o app.",
    ],
    tip: "Você pode personalizar a duração de foco de cada matéria, o descanso e as matérias por sessão em Ajustes. O temporizador/cronômetro da barra lateral no computador funciona como relógio livre para tarefas avulsas (redações, exercícios, simulados) e não avança o ciclo automaticamente.",
  },
  {
    id: "sessao-extra",
    icon: Sparkles,
    title: "Continuar Ciclo (Dias Sem Matérias na Grade)",
    badge: "Dias Livres",
    summary: "Continue seu ciclo de estudos normalmente mesmo fora da grade semanal.",
    concept:
      "Quando o dia atual não tiver matérias agendadas na grade semanal (como em fins de semana ou feriados), o FocoHub permite continuar a fila global do ciclo com 1 clique ou iniciar um sprint livre no Modo Intensivo.",
    steps: [
      "Ao abrir a tela Hoje em um dia sem matérias programadas, clique em 'Continuar Ciclo' para iniciar o próximo bloco da fila global do ciclo.",
      "Continuidade Real do Ciclo: as matérias concluídas atualizam o progresso e a rodada global do ciclo normalmente, mantendo a fila alinhada para o dia seguinte.",
      "Quer escolher matérias avulsas sem mexer na ordem do ciclo? Use o 'Modo Intensivo' para selecionar as disciplinas e personalizar a duração do sprint.",
    ],
    tip: "Use 'Continuar Ciclo' para seguir sua rotina regular em dias livres; use 'Modo Intensivo' para revisões pontuais, gargalos ou véspera de prova sem consumir etapas do ciclo.",
  },
  {
    id: "rodizio",
    icon: Layers,
    title: "Rodízio Interno de Disciplinas",
    badge: "Organização",
    summary: "Reveze vários tópicos ou disciplinas dentro de uma única matéria.",
    concept:
      "Ideal para matérias amplas ou blocos de revisão (ex.: alternar entre Teoria, Exercícios e Resumos, ou revezar tópicos complementares dentro da mesma área).",
    steps: [
      "No card da matéria em Matérias, clique em 'Ativar rodízio de disciplinas'.",
      "Cadastre as disciplinas daquele rodízio (ex.: Teoria, Exercícios, Resumos).",
      "A cada passagem concluída no ciclo, o rodízio avança para a próxima disciplina da lista e resgata suas anotações daquele tema específico.",
    ],
    tip: "A anotação de 'onde parei' fica salva individualmente para cada disciplina do rodízio.",
  },
  {
    id: "revisao",
    icon: BrainCircuit,
    title: "Fixação Ativa: Caderno de Erros, Cards & Tutor IA",
    badge: "Estudo Reverso",
    summary: "Aprenda com as questões erradas e retenha com repetição espaçada.",
    concept:
      "O estudo reverso direciona seu tempo cirurgicamente para as suas reais deficiências em exercícios, provas e simulados (seja para faculdade, certificações ou concursos).",
    steps: [
      "Na aba Fixar, clique em '+ Anotar no Caderno' logo após errar ou ter dúvida em uma questão, exercício ou prova.",
      "Preencha os dados essenciais: Disciplina, Assunto e Causa do Erro (Atenção, Teoria ou Interpretação). A Regra Aprendida / O que não esquecer é opcional — registre-a já ou depois, editando a ficha.",
      "Flashcards com Texto ou Fotos: formule seus próprios cartões manuais ou gere com IA. Cada lado (Frente e Verso) suporta texto, foto/print ou formato híbrido. Você pode colar prints diretamente com Ctrl+V, arrastar a imagem para o campo ou clicar em 'Anexar foto ou print'.",
      "Edição Imediata durante o Treino: notou um erro de digitação ou quer enriquecer a resposta enquanto estuda? Basta tocar no botão de lápis (Editar) ou teclar 'E' no computador para ajustar o card na hora sem perder sua sessão.",
      "Modo Foco Imersivo: use o botão 'Modo Foco' no player para treinar em tela cheia sem distrações, ideal para imersões longas.",
      "Repetição Espaçada: o card entra no deck com repetição inicial em 24h para fixação imediata; ao acertar, os intervalos expandem automaticamente (4 a 7 dias, depois 15 a 30 dias).",
      "Deck Global vs Treino Isolado: utilize o 'Deck Global do Dia' para revisar rapidamente todos os cards previstos para hoje pelo algoritmo, ou treine uma disciplina específica de forma isolada nos 'Decks por Matéria'.",
    ],
    tip: "Atalhos no computador: cole prints com Ctrl+V. Na revisão de cards, tecle Espaço para virar/mostrar resposta, 1 a 4 para classificar a recordação, e E para abrir a edição rápida (salve com Ctrl+Enter). No celular, os botões são compactos e intuitivos ao toque. Consulte as Métricas para reforçar sua teoria.",
  },
  {
    id: "quiz-ia",
    icon: ListChecks,
    title: "Quiz Inteligente com IA (Testing Effect)",
    badge: "Fixação & IA",
    summary: "Gere questões inéditas a partir de resumos, PDFs, prints ou da sua própria base de erros.",
    concept:
      "A ciência da aprendizagem comprova que fazer testes práticos (Testing Effect / Active Recall) retém até 3x mais conhecimento do que a releitura passiva. O Quiz Inteligente gera questões focadas com feedback imediato e explicação comentada.",
    steps: [
      "3 Origens de Conteúdo: gere simulados a partir de (1) Base Interna com seus erros anotados e flashcards difíceis, (2) Texto/Resumo colado, ou (3) Ficheiro (PDF ou Prints/Fotos).",
      "Leitor Otimizado de PDF: extração de texto 100% no navegador. Para documentos com mais de 8 páginas, selecione o intervalo de até 8 páginas desejado (com teto de segurança de até 20.000 caracteres) para manter as questões cirúrgicas e sem alucinações.",
      "Otimização de Fotos e Prints: envie até 2 imagens de apostilas ou esquemas. O sistema comprime automaticamente no seu dispositivo em Full HD para gerar com velocidade máxima e mínimo consumo de dados.",
      "Formatos Disponíveis: escolha entre Múltipla Escolha (4 alternativas) ou Certo/Errado (Estilo Cespe/Cebraspe), com 3, 5 ou 10 questões.",
      "Feedback Imediato & Explicação: ao tocar na alternativa, você descobre na hora se acertou (verde) ou errou (vermelho), acompanhado da justificativa pedagógica completa.",
      "Ponte Direta para Fixação: ao errar uma questão, clique diretamente em '+ Caderno de Erros' ou '+ Criar Flashcard' para salvar o ponto fraco sem sair da tela.",
      "Histórico de Desempenho: ao finalizar, confira seu percentual de acertos e tempo. O tempo de estudo é computado no seu histórico geral automaticamente.",
    ],
    tip: "Resolva um quiz de 3 ou 5 questões logo após ler um resumo ou teoria. O esforço imediato de recuperação ativa consolida a memória de longo prazo.",
  },
  {
    id: "evidencias-ia",
    icon: BookOpenCheck,
    title: "Evidências Cognitivas & Parecer da IA",
    badge: "Ciência & IA",
    summary:
      "Resumo dos estudos de Dunlosky, Roediger, Sweller e Cepeda que guiam o sistema e o parecer da IA.",
    concept:
      "Para que as análises de desempenho do FocoHub sejam responsáveis, cautelosas e livres de achismos, o parecer da IA e os indicadores do sistema são calibrados estritamente na literatura científica de aprendizagem. Veja o que cada estudo descobriu, sua importância e como usamos no app:",
    steps: [
      "John Dunlosky et al. (2013) — Prática Espaçada: Analisou 10 técnicas populares e comprovou que releitura e grifar têm baixa eficácia, enquanto espaçar o estudo e fazer testes práticos têm a mais alta retenção. • Como usamos: A IA avalia a regularidade do seu estudo ao longo dos dias, valorizando a consistência sustentável em vez de sobrecargas em um único dia.",
      "Henry Roediger & Jeffrey Karpicke (2006) — Efeito da Testagem (Active Recall): Comprovaram experimentalmente que o esforço mental de tentar lembrar (evocação ativa com flashcards ou questões) retém até 3x mais conhecimento no longo prazo do que reler passivamente. • Como usamos: A IA monitora se você está equilibrando teoria com testes práticos (Flashcards e Quiz).",
      "John Sweller (1988) — Teoria da Carga Cognitiva & Fadiga: Demonstrou que a memória de trabalho humana possui limite biológico restrito e satura rapidamente sem pausas. Sessões maratonas de horas contínuas geram ilusão de estudo, mas retenção real próxima de zero. • Como usamos: O temporizador em blocos recomendados (30 a 50 min) com pausas automáticas e o alerta da IA sobre sessões exaustivas.",
      "Nicholas Cepeda et al. (2006) — Janelas Ideais de Espaçamento: Mapeou cientificamente os intervalos ótimos entre revisões para consolidar memórias por meses ou anos. • Como usamos: O algoritmo de Repetição Espaçada dos Flashcards (1 dia, 4-7 dias e 15-30 dias) e o cálculo de saúde das revisões nas Métricas.",
    ],
    tip: "A IA do FocoHub não faz julgamentos morais nem cobranças agressivas. Seu papel é atuar como um espelho de alta precisão, sugerindo ajustes de rotina sempre baseados nessas evidências científicas.",
  },
  {
    id: "agenda",
    icon: CalendarDays,
    title: "Agenda & Grade Semanal",
    badge: "Planejamento",
    summary: "Visualize sua rotina fixa de horários e compromissos.",
    concept:
      "A agenda serve para planejar seu tempo disponível na semana (blocos de trabalho, estudo, aulas, academia ou descanso).",
    steps: [
      "Na aba Agenda, defina os blocos horários fixos de cada dia da semana.",
      "Cada bloco pode ter uma cor e categoria (Estudo, Trabalho, Reunião, Pessoal ou Outro).",
      "No desktop, a agenda do dia fica visível na tela Hoje para orientar seus horários.",
    ],
    tip: "O ciclo de estudos cuida da ordem das matérias, enquanto a agenda garante o tempo reservado para sentar e estudar.",
  },
  {
    id: "foco-lembretes",
    icon: Target,
    title: "Modo Intensivo & Lembretes",
    badge: "Sprints & Alarmes",
    summary: "Sprints focados para matérias específicas e alarmes sonoros.",
    concept:
      "Recursos para momentos de imersão rápida e para não perder prazos de trabalhos, provas ou simulados agendados.",
    steps: [
      "Modo Intensivo: inicie um sprint focado independente a qualquer momento com as matérias que desejar, sem queimar as etapas do seu ciclo regular.",
      "Lembretes & Alarmes: crie lembretes com data, hora e alerta sonoro/notificação. Acesse facilmente pela barra lateral no computador ou pela aba dedicada 'Lembretes' no menu inferior do celular.",
      "Notas Rápidas: use o mural de post-its para anotações livres, fórmulas, links e rascunhos sem sair do fluxo de estudos.",
    ],
    tip: "Instale o FocoHub como aplicativo (PWA) no seu celular ou computador para notificações sonoras e tela cheia.",
  },
];

export function HelpTutorialSection() {
  const [openId, setOpenId] = useState<string | null>(null);

  function toggle(id: string) {
    setOpenId((prev) => (prev === id ? null : id));
  }

  return (
    <section className="surface p-4 sm:p-6">
      <div className="flex items-center gap-2.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)]">
          <Sparkles size={20} />
        </div>
        <div>
          <h2 className="font-display text-base font-semibold tracking-tight text-[var(--ink)] sm:text-lg">
            Como funciona o FocoHub?
          </h2>
          <p className="text-xs sm:text-sm text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
            Toque nos tópicos abaixo para entender o fluxo de cada função em menos de 30 segundos.
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-2.5">
        {TOPICS.map((topic) => {
          const isOpen = openId === topic.id;
          const Icon = topic.icon;

          return (
            <div
              key={topic.id}
              className={`rounded-[var(--radius)] border transition-all ${
                isOpen
                  ? "border-[color-mix(in_srgb,var(--signal)_40%,var(--line))] bg-[color-mix(in_srgb,var(--signal)_4%,var(--surface))]"
                  : "border-[var(--line)] bg-[var(--surface)] hover:border-[color-mix(in_srgb,var(--signal)_25%,var(--line))]"
              }`}
            >
              <button
                type="button"
                onClick={() => toggle(topic.id)}
                className="flex w-full items-center justify-between gap-3 p-3.5 text-left md:p-4"
                aria-expanded={isOpen}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl transition ${
                      isOpen
                        ? "bg-[var(--signal)] text-white shadow-sm"
                        : "bg-[var(--mist)] text-[var(--ink)]"
                    }`}
                  >
                    <Icon size={20} strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--ink)] sm:text-base">
                        {topic.title}
                      </span>
                      <span className="rounded-full bg-[var(--signal-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--signal)] sm:text-xs">
                        {topic.badge}
                      </span>
                    </div>
                    <p
                      className={`mt-1 text-xs sm:text-sm text-[color-mix(in_srgb,var(--ink)_75%,transparent)] leading-relaxed ${
                        isOpen ? "" : "line-clamp-2"
                      }`}
                    >
                      {topic.summary}
                    </p>
                  </div>
                </div>

                <span
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[color-mix(in_srgb,var(--ink)_60%,transparent)] transition-transform duration-200 ${
                    isOpen ? "rotate-180 text-[var(--signal)]" : ""
                  }`}
                >
                  <ChevronDown size={20} />
                </span>
              </button>

              {isOpen && (
                <div className="border-t border-[color-mix(in_srgb,var(--line)_70%,transparent)] px-4 pb-4 pt-3.5 text-sm text-[color-mix(in_srgb,var(--ink)_90%,transparent)] md:px-5 md:pb-5">
                  <p className="leading-relaxed text-[color-mix(in_srgb,var(--ink)_80%,transparent)] text-sm sm:text-base">
                    {topic.concept}
                  </p>

                  <div className="mt-4 space-y-2.5">
                    <p className="font-semibold uppercase tracking-wider text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                      Como usar na prática:
                    </p>
                    <ol className="space-y-2.5 pl-0.5">
                      {topic.steps.map((step, idx) => (
                        <li key={idx} className="flex items-start gap-3">
                          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--signal)_20%,transparent)] text-xs font-bold text-[var(--signal)] mt-0.5">
                            {idx + 1}
                          </span>
                          <span className="leading-relaxed text-sm text-[var(--ink)] sm:text-base">
                            {step}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>

                  <div className="mt-4 flex items-start gap-3 rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--signal)_25%,var(--line))] bg-[color-mix(in_srgb,var(--signal)_8%,var(--surface))] p-3.5 text-xs sm:text-sm text-[color-mix(in_srgb,var(--ink)_90%,transparent)]">
                    <Lightbulb
                      size={18}
                      className="mt-0.5 shrink-0 text-[var(--signal)]"
                    />
                    <p className="leading-relaxed">
                      <strong className="font-semibold text-[var(--signal)]">
                        Dica:
                      </strong>{" "}
                      {topic.tip}
                    </p>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
