import React from "react";
import katex from "katex";

interface FormattedRuleTextProps {
  text: string;
  className?: string;
}

type Segment =
  | { kind: "text"; value: string }
  | { kind: "math"; value: string; display: boolean };

/**
 * Tokeniza texto misto com delimitadores LaTeX:
 * - Display: $$...$$ ou \[...\]
 * - Inline: $...$ (sem espaço logo após abrir nem logo antes de fechar, evitando falsos positivos com R$ 50) ou \(...\)
 */
function tokenizeMath(input: string): Segment[] {
  const segments: Segment[] = [];
  const pattern =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|(?<!\\)\$(?!\s)([^\n$]+?)(?<!\s)\$/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: "text", value: input.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined) {
      segments.push({ kind: "math", value: match[1].trim(), display: true });
    } else if (match[2] !== undefined) {
      segments.push({ kind: "math", value: match[2].trim(), display: true });
    } else if (match[3] !== undefined) {
      segments.push({ kind: "math", value: match[3].trim(), display: false });
    } else if (match[4] !== undefined) {
      segments.push({ kind: "math", value: match[4].trim(), display: false });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: "text", value: input.slice(lastIndex) });
  }

  return segments;
}

/** Verifica se o texto contém expressões matemáticas em LaTeX para pré-visualização. */
export function hasMathDelimiters(text: string): boolean {
  if (!text) return false;
  return tokenizeMath(text).some((s) => s.kind === "math");
}

function renderKatexHtml(expr: string, displayMode: boolean): string {
  return katex.renderToString(expr, {
    displayMode,
    throwOnError: false,
    strict: false,
  });
}

/** Renderiza uma string inline com suporte a fórmulas KaTeX. */
export function MathInlineText({ text }: { text: string }) {
  const segments = tokenizeMath(text);
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === "text") {
          return <React.Fragment key={i}>{seg.value}</React.Fragment>;
        }
        return (
          <span
            key={i}
            className={
              seg.display
                ? "my-1.5 block overflow-x-auto py-0.5 text-center"
                : "inline max-w-full"
            }
            dangerouslySetInnerHTML={{
              __html: renderKatexHtml(seg.value, seg.display),
            }}
          />
        );
      })}
    </>
  );
}

/**
 * Renderiza textos de estudo e fichas de revisão de forma limpa,
 * convertendo divisores ASCII (como === ou ---) em linhas horizontais sutis,
 * renderizando fórmulas matemáticas LaTeX (KaTeX) e preservando parágrafos.
 */
export function FormattedRuleText({
  text,
  className = "text-sm font-medium text-[var(--ink)] leading-relaxed",
}: FormattedRuleTextProps) {
  if (text == null) return null;
  const safeText = typeof text === "string" ? text : String(text);
  if (!safeText.trim()) return null;

  // Divide preservando blocos multi-linha $$...$$ ou \[...\] antes de quebrar por parágrafo
  const segments = tokenizeMath(safeText);
  const isDividerOnly = (line: string) => /^[=\-_*~#]{3,}$/.test(line.trim());

  // Se houver display math multi-linha, renderiza mantendo parágrafos nos trechos de texto
  const hasMultilineDisplay = segments.some(
    (s) => s.kind === "math" && s.display && s.value.includes("\n"),
  );

  if (hasMultilineDisplay) {
    return (
      <div className={`space-y-1.5 select-text ${className}`}>
        {segments.map((seg, idx) => {
          if (seg.kind === "math") {
            return (
              <div
                key={idx}
                className={
                  seg.display
                    ? "my-1.5 overflow-x-auto py-0.5 text-center"
                    : "inline"
                }
                dangerouslySetInnerHTML={{
                  __html: renderKatexHtml(seg.value, seg.display),
                }}
              />
            );
          }
          const lines = seg.value.split("\n");
          return (
            <React.Fragment key={idx}>
              {lines.map((line, lIdx) => {
                const trimmed = line.trim();
                if (isDividerOnly(trimmed)) {
                  return (
                    <hr
                      key={lIdx}
                      className="my-2 border-t border-[var(--line)] opacity-60"
                    />
                  );
                }
                if (!trimmed) return <div key={lIdx} className="h-1" />;
                return (
                  <p key={lIdx} className="break-words [overflow-wrap:anywhere]">
                    {line}
                  </p>
                );
              })}
            </React.Fragment>
          );
        })}
      </div>
    );
  }

  const lines = safeText.split("\n");

  return (
    <div className={`space-y-0.5 select-text ${className}`}>
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (isDividerOnly(trimmed)) {
          return (
            <hr
              key={idx}
              className="my-2 border-t border-[var(--line)] opacity-60"
            />
          );
        }
        if (!trimmed) {
          return <div key={idx} className="h-1.5" />;
        }
        return (
          <p key={idx} className="break-words [overflow-wrap:anywhere]">
            <MathInlineText text={line} />
          </p>
        );
      })}
    </div>
  );
}
