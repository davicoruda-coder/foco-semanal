"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AutoGrowTextarea } from "@/components/AutoGrowTextarea";
import { flushPendingLocalWrites } from "@/components/AppProvider";

type Props = {
  value: string;
  /** Commit do valor final (blur, debounce ou flush de unload). */
  onCommit: (value: string) => void;
  placeholder?: string;
  className?: string;
  minPx: number;
  maxPx: number;
  rows?: number;
  /** Debounce do commit automático enquanto digita (ms). */
  commitDelayMs?: number;
};

/**
 * Textarea com commit adiado: a digitação fica em estado local e só sobe no
 * blur ou após o debounce — evita a cascata por tecla (stringify do dataset
 * inteiro + re-render de todos os consumers do AppProvider).
 *
 * Flush garantido em beforeunload / pagehide / aba oculta (commit síncrono
 * via flushSync + gravação imediata via flushPendingLocalWrites, porque o
 * render normal não roda a tempo antes da aba morrer) e no unmount.
 */
export function DeferredTextarea({
  value,
  onCommit,
  placeholder,
  className = "",
  minPx,
  maxPx,
  rows = 1,
  commitDelayMs = 800,
}: Props) {
  /** Rascunho local; null = segue o valor externo (não está editando). */
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const onCommitRef = useRef(onCommit);

  // Mantém o closure de commit sempre fresco (dados da matéria podem mudar
  // entre o início da digitação e o commit). Ref atualizado em effect, não
  // durante o render.
  useEffect(() => {
    onCommitRef.current = onCommit;
  });

  const commitNow = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const current = draftRef.current;
    if (current === null) return; // nada pendente
    draftRef.current = null;
    setDraft(null);
    onCommitRef.current(current);
  }, []);

  const handleChange = useCallback(
    (next: string) => {
      draftRef.current = next;
      setDraft(next);
      // Commit automático: cobre digitação longa sem blur e encurta a janela
      // de perda se o processo morrer sem disparar evento algum.
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        commitNow();
      }, commitDelayMs);
    },
    [commitDelayMs, commitNow],
  );

  const handleBlur = useCallback(() => {
    commitNow();
  }, [commitNow]);

  useEffect(() => {
    // Unload: commit síncrono + gravação imediata — os efeitos de
    // persistência normais não rodam a tempo antes da aba morrer.
    const flushNow = () => {
      if (draftRef.current === null) return;
      flushSync(() => {
        commitNow();
      });
      flushPendingLocalWrites();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    window.addEventListener("beforeunload", flushNow);
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("beforeunload", flushNow);
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", onVisibility);
      // Unmount (navegação SPA): commit normal — o fluxo de persistência
      // (efeito + debounce) continua rodando no app vivo.
      commitNow();
    };
  }, [commitNow]);

  return (
    <AutoGrowTextarea
      value={draft ?? value}
      onChange={handleChange}
      onBlur={handleBlur}
      placeholder={placeholder}
      className={className}
      minPx={minPx}
      maxPx={maxPx}
      rows={rows}
    />
  );
}
