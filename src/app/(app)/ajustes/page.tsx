"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Brain,
  Calendar,
  ChevronRight,
  CircleHelp,
  Download,
  GraduationCap,
  KeyRound,
  LogOut,
  Moon,
  Palette,
  ShieldCheck,
  Sparkles,
  Sun,
  ArrowRight,
  CheckCircle2,
  Play,
  SunMoon,
  Target,
  Trash2,
  Trophy,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { AccessManagement } from "@/components/AccessManagement";
import { AIAccessSettings } from "@/components/AIAccessSettings";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DialogFrame } from "@/components/DialogFrame";
import { InstallPwaCard } from "@/components/InstallPwaCard";
import { useStudyFlow } from "@/components/StudyFlowProvider";
import {
  ALARM_REPEATS,
  ALARM_TONES,
  CYCLE_END_TONES,
  REPEAT_OPTIONS,
  SESSION_END_TONES,
  START_TONES,
  TRANSITION_TONES,
  ensureNotificationPermission,
  loadAlarmPrefs,
  previewAlarmTone,
  previewCycleEndTone,
  previewSessionEndTone,
  previewSessionStartTone,
  previewTransitionTone,
  saveAlarmPrefs,
  type AlarmPrefs,
  type AlarmToneId,
  type CycleEndToneId,
  type SessionEndToneId,
  type StartToneId,
  type TransitionToneId,
} from "@/lib/audio";
import { backupFileError } from "@/lib/backup";
import { clearFocusLog } from "@/lib/focus-log";
import { clearInterrupts } from "@/lib/clock-interrupt";
import { clearFocusLogCloud } from "@/lib/supabase/focus-sync";
import { promptDestructivePassword } from "@/lib/destructive-guard";
import { MIN_PASSWORD_LENGTH, isValidNewPassword, newPasswordHint } from "@/lib/password";
import {
  clampInt,
  computeRestMinutes,
  DEFAULT_DAILY_GOAL_MINUTES,
  formatGoalMinutes,
  type BlockMode,
  type BlockRangeSettings,
  type RestMode,
} from "@/lib/session-block";
import { DAYS, type ThemePref } from "@/lib/types";

const OPTIONS: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Claro", icon: Sun },
  { value: "dark", label: "Escuro", icon: Moon },
  { value: "auto", label: "Automático", icon: SunMoon },
];

const SETTINGS_TABS = [
  {
    id: "estudo",
    label: "Estudo & Rotina",
    shortLabel: "Estudo",
    desc: "Módulos, blocos e timers",
    icon: GraduationCap,
  },
  {
    id: "aparencia",
    label: "Aparência & Som",
    shortLabel: "Aparência & Som",
    desc: "Tema e notificações sonoras",
    icon: Palette,
  },
  {
    id: "conta",
    label: "Conta & Segurança",
    shortLabel: "Conta",
    desc: "Backup, nuvem e perfil",
    icon: ShieldCheck,
  },
] as const;

type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

export default function AjustesPage() {
  const {
    themePref,
    setTheme,
    user,
    cloud,
    supabaseReady,
    exportBackup,
    importBackup,
    resetCloudData,
    logout,
  } = useApp();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<SettingsTab>("estudo");
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [cloudWipeBusy, setCloudWipeBusy] = useState(false);
  const [cloudWipeMsg, setCloudWipeMsg] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmCloudWipe, setConfirmCloudWipe] = useState(false);
  const [confirmResetTime, setConfirmResetTime] = useState(false);
  const [resetTimeBusy, setResetTimeBusy] = useState(false);
  const [resetTimeMsg, setResetTimeMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [passwordFormOpen, setPasswordFormOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<string | null>(null);
  const [passwordErr, setPasswordErr] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | "unsupported"
  >("default");
  const [notifMsg, setNotifMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash.replace("#", "");
      if (hash === "estudo" || hash === "aparencia" || hash === "conta") {
        setActiveTab(hash as SettingsTab);
      } else {
        const params = new URLSearchParams(window.location.search);
        const tab = params.get("tab");
        if (tab === "estudo" || tab === "aparencia" || tab === "conta") {
          setActiveTab(tab as SettingsTab);
        }
      }
    }
  }, []);

  const handleTabChange = (tab: SettingsTab) => {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tab);
      window.history.replaceState({}, "", url.toString());
    }
  };

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!isValidNewPassword(password)) {
      setPasswordErr(newPasswordHint());
      setPasswordMsg(null);
      return;
    }
    if (password !== passwordConfirm) {
      setPasswordErr("As senhas não coincidem.");
      setPasswordMsg(null);
      return;
    }
    setPasswordBusy(true);
    setPasswordErr(null);
    setPasswordMsg(null);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setPasswordErr(error.message);
        setPasswordBusy(false);
        return;
      }
      setPassword("");
      setPasswordConfirm("");
      setPasswordFormOpen(false);
      setPasswordMsg("Senha salva. Use-a para entrar em outro aparelho.");
      setPasswordBusy(false);
    } catch {
      setPasswordErr("Não foi possível salvar a senha.");
      setPasswordBusy(false);
    }
  }

  async function handleDeleteAccount() {
    if (!deletePassword.trim()) {
      setDeleteError("Digite sua senha para autorizar a exclusão.");
      return;
    }
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: deletePassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Não foi possível excluir a conta.");
      }
      setConfirmDelete(false);
      setDeletePassword("");
      if (typeof window !== "undefined") {
        try {
          localStorage.clear();
          sessionStorage.clear();
        } catch {
          // ignore
        }
      }
      logout();
      router.push("/login");
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Erro ao excluir conta.",
      );
      setDeleteBusy(false);
    }
  }

  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotifPermission("unsupported");
      return;
    }
    setNotifPermission(Notification.permission);
  }, []);

  function downloadBackup() {
    const blob = new Blob([exportBackup()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `foco-semanal-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg("Backup baixado.");
  }

  async function onImportFile(file: File) {
    const fileError = backupFileError(file);
    if (fileError) {
      setBackupMsg(fileError);
      return;
    }
    const text = await file.text();
    const result = importBackup(text);
    setBackupMsg(result.ok ? "Backup restaurado." : result.error);
  }

  return (
    <div className="w-full max-w-7xl mx-auto space-y-4 sm:space-y-5">
      <ConfirmDialog
        open={confirmLogout}
        title="Sair da conta?"
        message="Você precisará do e-mail e da senha para entrar de novo. Os dados na nuvem continuam salvos."
        confirmLabel="Sim, sair"
        cancelLabel="Cancelar"
        onCancel={() => setConfirmLogout(false)}
        onConfirm={() => {
          setConfirmLogout(false);
          logout();
        }}
      />
      <ConfirmDialog
        open={confirmCloudWipe}
        title="Apagar dados na nuvem?"
        message="Isso apaga matérias, blocos da semana, lembretes, notas, questões do Caderno de Erros, flashcards e as imagens anexadas na nuvem. A conta permanece conectada. Será pedida a senha de autorização. Esta ação não pode ser desfeita."
        confirmLabel="Sim, apagar"
        cancelLabel="Cancelar"
        onCancel={() => setConfirmCloudWipe(false)}
        onConfirm={() => {
          void (async () => {
            const auth = promptDestructivePassword("apagar os dados na nuvem");
            if (auth === "cancel") {
              setConfirmCloudWipe(false);
              return;
            }
            if (auth === "wrong") {
              window.alert("Senha incorreta. Tente de novo.");
              return;
            }
            setConfirmCloudWipe(false);
            setCloudWipeBusy(true);
            setCloudWipeMsg(null);
            const result = await resetCloudData();
            setCloudWipeBusy(false);
            setCloudWipeMsg(
              result.ok
                ? "Dados na nuvem apagados. Estado inicial restaurado."
                : result.error,
            );
          })();
        }}
      />
      <ConfirmDialog
        open={confirmResetTime}
        title="Resetar histórico de tempo de foco?"
        message="Isso apaga todo o tempo registrado (dia, semana, mês e ano) neste aparelho e na nuvem, e os avisos de sessão interrompida. Suas matérias, ciclo e anotações permanecem intactos. Será pedida a senha de autorização. Esta ação não pode ser desfeita."
        confirmLabel="Sim, resetar histórico"
        cancelLabel="Cancelar"
        onCancel={() => setConfirmResetTime(false)}
        onConfirm={() => {
          void (async () => {
            const auth = promptDestructivePassword("resetar o histórico de tempo");
            if (auth === "cancel") {
              setConfirmResetTime(false);
              return;
            }
            if (auth === "wrong") {
              window.alert("Senha incorreta. Tente de novo.");
              return;
            }
            setConfirmResetTime(false);
            setResetTimeBusy(true);
            setResetTimeMsg(null);
            try {
              clearFocusLog();
              clearInterrupts();
              await clearFocusLogCloud();
              if (typeof window !== "undefined") {
                window.dispatchEvent(new Event("foco-focus-log"));
              }
              setResetTimeMsg("Histórico de tempo de foco zerado com sucesso.");
            } catch {
              setResetTimeMsg("Erro ao resetar histórico na nuvem.");
            } finally {
              setResetTimeBusy(false);
            }
          })();
        }}
      />

      {/* Modal de Exclusão Definitiva de Conta */}
      <DialogFrame
        open={confirmDelete}
        onClose={() => {
          if (!deleteBusy) {
            setConfirmDelete(false);
            setDeletePassword("");
            setDeleteError(null);
          }
        }}
        labelledBy="delete-account-title"
        cardClassName="surface w-full max-w-md p-6 shadow-[var(--shadow-lg)] border border-[var(--line)]"
      >
        <div className="flex items-center gap-3 text-[var(--warn)]">
          <div className="flex size-10 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--warn)_15%,transparent)]">
            <Trash2 size={20} />
          </div>
          <div>
            <h2
              id="delete-account-title"
              className="font-display text-lg font-bold text-[var(--ink)]"
            >
              Excluir conta permanentemente?
            </h2>
            <p className="text-xs text-[var(--warn)] font-medium">
              Ação irreversível
            </p>
          </div>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-[color-mix(in_srgb,var(--ink)_75%,transparent)]">
          Todas as suas matérias, blocos de ciclo, revisões, registros de tempo, anotações
          e lembretes serão <strong>apagados para sempre</strong> e sua conta
          no FocoHub será encerrada.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleDeleteAccount();
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <label
              htmlFor="delete-account-password"
              className="block text-xs font-semibold text-[var(--ink)] mb-1"
            >
              Confirme sua senha para autorizar:
            </label>
            <input
              id="delete-account-password"
              type="password"
              autoComplete="current-password"
              placeholder="Digite sua senha de acesso…"
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              className="input w-full px-3 py-2 text-sm"
              disabled={deleteBusy}
              autoFocus
            />
          </div>

          {deleteError && (
            <p className="text-xs font-medium text-[var(--warn)]" role="alert">
              {deleteError}
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
            <button
              type="button"
              className="btn"
              disabled={deleteBusy}
              onClick={() => {
                setConfirmDelete(false);
                setDeletePassword("");
                setDeleteError(null);
              }}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={deleteBusy || deletePassword.trim().length === 0}
              className="btn border-[var(--warn)] bg-[color-mix(in_srgb,var(--warn)_14%,var(--surface))] text-[var(--warn)] font-semibold hover:bg-[var(--warn)] hover:text-white disabled:opacity-40"
            >
              {deleteBusy ? "Excluindo…" : "Excluir permanentemente"}
            </button>
          </div>
        </form>
      </DialogFrame>

      {/* Grid Principal: Sidebar de Seções (Desktop) + Conteúdo (Direita) */}
      <div className="grid items-start gap-5 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[270px_minmax(0,1fr)]">
        {/* Sidebar Desktop (Sticky) */}
        <aside className="hidden lg:sticky lg:top-[4.5rem] lg:block lg:self-start space-y-4">
          <section className="surface p-4 sm:p-5 shadow-xs space-y-4">
            <div>
              <h1 className="font-display text-xl xl:text-2xl font-semibold tracking-tight text-[var(--ink)]">
                Ajustes
              </h1>
              <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                Preferências do FocoHub
              </p>
            </div>

            <nav className="space-y-1.5 pt-1">
              {SETTINGS_TABS.map(({ id, label, icon: Icon, desc }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleTabChange(id)}
                    className={`w-full flex items-start gap-3 rounded-xl p-3 text-left transition ${
                      active
                        ? "bg-[color-mix(in_srgb,var(--signal)_10%,var(--surface))] text-[var(--signal)] border border-[color-mix(in_srgb,var(--signal)_35%,var(--line))] shadow-xs"
                        : "text-[color-mix(in_srgb,var(--ink)_70%,transparent)] hover:bg-[var(--mist)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Icon
                      size={18}
                      strokeWidth={active ? 2.25 : 1.75}
                      className={`mt-0.5 shrink-0 ${active ? "text-[var(--signal)]" : "opacity-70"}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-semibold leading-tight ${active ? "text-[var(--signal)]" : "text-[var(--ink)]"}`}>
                        {label}
                      </p>
                      {desc && (
                        <p className="mt-0.5 text-xs opacity-60 leading-tight">
                          {desc}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </nav>

            <div className="pt-3 border-t border-[var(--line)]">
              <Link
                href="/ajuda"
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-[color-mix(in_srgb,var(--ink)_75%,transparent)] transition hover:bg-[var(--mist)] hover:text-[var(--signal)]"
              >
                <CircleHelp size={15} />
                <span>Guia Rápido & Tutorial</span>
              </Link>
            </div>
          </section>
        </aside>

        {/* Coluna Principal de Conteúdo */}
        <div className="min-w-0 space-y-4">
          {/* Header e Abas Mobile / Tablet (< lg) */}
          <div className="lg:hidden space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-[var(--ink)]">
                Ajustes
              </h1>
              <Link
                href="/ajuda"
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] shadow-[var(--shadow-xs)] transition hover:border-[var(--signal)] hover:text-[var(--signal)] sm:text-sm"
              >
                <CircleHelp size={15} />
                <span>Guia & Tutorial</span>
              </Link>
            </div>

            {/* Abas Mobile (Segmented Control em 3 colunas perfeitas — sem scroll horizontal) */}
            <div className="grid grid-cols-3 w-full items-center gap-1 rounded-xl border border-[var(--line)] bg-[var(--mist)] p-1">
              {SETTINGS_TABS.map(({ id, label, shortLabel, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleTabChange(id)}
                    className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-0.5 sm:px-2 py-1.5 sm:py-2 text-[10.5px] sm:text-xs font-semibold transition ${
                      active
                        ? "bg-[var(--surface)] text-[var(--signal)] shadow-sm"
                        : "text-[color-mix(in_srgb,var(--ink)_65%,transparent)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Icon size={16} strokeWidth={active ? 2.25 : 1.75} className="shrink-0 sm:size-4" />
                    <span className="sm:hidden tracking-tight whitespace-nowrap">{shortLabel}</span>
                    <span className="hidden sm:inline whitespace-nowrap">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

      {/* ABA 1: ESTUDO & ROTINA */}
      {activeTab === "estudo" && (
        <div className="mt-6 space-y-4">
          <ModulosSettings />
          <SessionBlockSettings />
          <DailyGoalSettings />

          {/* Guia Rápido & Tutorial */}
          <div className="surface mt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 md:p-5 rounded-[var(--radius)] border-[var(--line)]">
            <div className="flex items-center gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)]">
                <CircleHelp size={18} />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--ink)]">
                  Dúvidas sobre ciclo ou metodologia de estudos?
                </p>
                <p className="text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm">
                  Consulte as regras de ouro, conceitos de rodízio e tutoriais passo a passo.
                </p>
              </div>
            </div>
            <Link
              href="/ajuda"
              className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-btn)] border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--signal)] shadow-sm hover:border-[var(--signal)] sm:text-sm self-start sm:self-auto"
            >
              Acessar Guia <ChevronRight size={15} />
            </Link>
          </div>
        </div>
      )}

      {/* ABA 2: APARÊNCIA & ALERTAS */}
      {activeTab === "aparencia" && (
        <div className="mt-6 space-y-4">
          <section className="surface p-4 md:p-5">
            <h2 className="font-display text-base font-semibold tracking-tight md:text-lg">
              Aparência
            </h2>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
              {OPTIONS.map(({ value, label, icon: Icon }) => {
                const active = themePref === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setTheme(value)}
                    className={`flex items-center gap-3 rounded-[var(--radius)] border px-3.5 py-3 text-left transition ${
                      active
                        ? "border-[var(--signal)] bg-[var(--signal-soft)]"
                        : "border-[var(--line)] bg-[var(--surface)] hover:border-[color-mix(in_srgb,var(--signal)_30%,var(--line))]"
                    }`}
                  >
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${
                        active
                          ? "bg-[var(--signal)] text-white"
                          : "bg-[var(--mist)] text-[var(--ink)]"
                      }`}
                    >
                      <Icon size={16} strokeWidth={1.75} />
                    </span>
                    <span className="text-sm font-medium">{label}</span>
                  </button>
                );
              })}
            </div>
            {themePref === "auto" && (
              <p className="mt-2 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] sm:text-sm">
                Automático: claro das 6h às 18h, escuro à noite.
              </p>
            )}
          </section>

          <AlarmSettings />

          <section className="surface p-4 md:p-5">
            <h2 className="font-display text-base font-semibold tracking-tight md:text-lg">
              Notificações
            </h2>
            <p className="mt-1 text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm leading-relaxed">
              Alarme ao terminar um temporizador e avisos de lembretes com sino.
              Funcionam com o app/aba abertos. No celular, o PWA instalado costuma
              ser mais estável que o navegador.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {notifPermission === "granted" ? (
                <div className="inline-flex items-center gap-2 rounded-[var(--radius-btn)] border border-[color-mix(in_srgb,var(--ok)_35%,var(--line))] bg-[color-mix(in_srgb,var(--ok)_12%,var(--surface))] px-3.5 py-2.5 text-sm font-medium text-[var(--ok)]">
                  <Bell size={16} strokeWidth={1.75} />
                  Notificações ativas
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={notifPermission === "unsupported"}
                  onClick={async () => {
                    const ok = await ensureNotificationPermission();
                    if (typeof window !== "undefined" && "Notification" in window) {
                      setNotifPermission(Notification.permission);
                    }
                    setNotifMsg(
                      ok
                        ? "Notificações permitidas."
                        : "Não foi possível permitir. Confira o cadeado na barra de endereço.",
                    );
                  }}
                >
                  <Bell size={16} strokeWidth={1.75} />
                  Permitir notificações do navegador
                </button>
              )}
            </div>
            {notifPermission === "granted" && (
              <p className="mt-2 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] sm:text-sm">
                Para desativar, use o cadeado na barra de endereço do navegador →
                Notificações → Bloquear.
              </p>
            )}
            {notifPermission === "denied" && (
              <p className="mt-2 text-xs text-[var(--warn)] sm:text-sm font-medium">
                Bloqueadas neste site. Libere em Configurações do navegador →
                Notificações.
              </p>
            )}
            {notifPermission === "unsupported" && (
              <p className="mt-2 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] sm:text-sm">
                Este navegador não suporta notificações.
              </p>
            )}
            {notifMsg && <p className="mt-2 text-sm text-[color-mix(in_srgb,var(--ink)_85%,transparent)]">{notifMsg}</p>}
          </section>

          <InstallPwaCard />
        </div>
      )}

      {/* ABA 3: CONTA & SEGURANÇA */}
      {activeTab === "conta" && (
        <div className="mt-6 space-y-4">
          <section className="surface p-4 md:p-5">
            <h2 className="font-display text-base font-semibold tracking-tight md:text-lg">
              Conta
            </h2>
            <div className="mt-3 flex items-center gap-3">
              <div
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold"
                style={{ background: "var(--signal-soft)", color: "var(--signal)" }}
              >
                {(user?.name || user?.email || "?").trim().charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{user?.name}</p>
                <p className="truncate text-xs opacity-60">{user?.email}</p>
                <p className="mt-0.5 text-xs opacity-50">
                  {cloud
                    ? "Conectado · alterações salvam na nuvem"
                    : supabaseReady
                      ? "Entre com o e-mail para sincronizar"
                      : "Supabase não configurado"}
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {cloud && passwordFormOpen ? (
                <div>
                  <form className="space-y-2" onSubmit={(e) => void savePassword(e)}>
                    <p className="text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm leading-relaxed">
                      Defina a senha para entrar neste e-mail em outro aparelho.
                    </p>
                    <input
                      className="input w-full"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={MIN_PASSWORD_LENGTH}
                      placeholder="Nova senha"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <input
                      className="input w-full"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={MIN_PASSWORD_LENGTH}
                      placeholder="Confirmar senha"
                      value={passwordConfirm}
                      onChange={(e) => setPasswordConfirm(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        className="btn btn-primary btn-sm"
                        disabled={passwordBusy}
                      >
                        {passwordBusy ? "Salvando…" : "Salvar senha"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={passwordBusy}
                        onClick={() => {
                          setPasswordFormOpen(false);
                          setPassword("");
                          setPasswordConfirm("");
                          setPasswordErr(null);
                        }}
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                  {passwordErr && (
                    <p className="mt-2 text-sm text-[var(--warn)]">{passwordErr}</p>
                  )}
                  {passwordMsg && (
                    <p className="mt-2 text-sm opacity-70">{passwordMsg}</p>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {cloud && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setPasswordFormOpen(true);
                        setPasswordErr(null);
                        setPasswordMsg(null);
                      }}
                    >
                      <KeyRound size={14} strokeWidth={1.75} />
                      Definir / alterar senha
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm text-[color-mix(in_srgb,var(--ink)_80%,transparent)] hover:text-[var(--warn)]"
                    onClick={() => setConfirmLogout(true)}
                  >
                    <LogOut size={14} strokeWidth={1.75} />
                    Sair
                  </button>
                </div>
              )}

              {cloud && (
                <div className="border-t border-[var(--line)] pt-3 space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-[var(--ink)]">
                      Estrutura de estudos na nuvem
                    </p>
                    <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm leading-relaxed">
                      Apaga matérias, semana, lembretes, notas e sessões na nuvem, restaurando o modelo inicial. Mantém a conta conectada e não altera o histórico de tempo estudado.
                    </p>
                    <button
                      type="button"
                      className="btn btn-sm mt-2 text-[var(--warn)]"
                      disabled={cloudWipeBusy}
                      onClick={() => {
                        setCloudWipeMsg(null);
                        setConfirmCloudWipe(true);
                      }}
                    >
                      {cloudWipeBusy ? "Apagando…" : "Apagar dados na nuvem"}
                    </button>
                    {cloudWipeMsg && (
                      <p className="mt-2 text-sm opacity-70">{cloudWipeMsg}</p>
                    )}
                  </div>

                  <div className="border-t border-[var(--line)] pt-3">
                    <p className="text-xs font-semibold text-[var(--ink)]">
                      Histórico de tempo de foco
                    </p>
                    <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm leading-relaxed">
                      Zera todo o tempo registrado (dia, semana, mês e ano) neste aparelho e na nuvem. Suas matérias, ciclo e anotações permanecem intactos.
                    </p>
                    <button
                      type="button"
                      className="btn btn-sm mt-2 text-[var(--warn)]"
                      disabled={resetTimeBusy}
                      onClick={() => {
                        setResetTimeMsg(null);
                        setConfirmResetTime(true);
                      }}
                    >
                      {resetTimeBusy ? "Resetando…" : "Resetar histórico de tempo"}
                    </button>
                    {resetTimeMsg && (
                      <p className="mt-2 text-sm opacity-70">{resetTimeMsg}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="surface p-4 md:p-5">
            <h2 className="font-display text-base font-semibold tracking-tight md:text-lg">
              Backup & Dados
            </h2>
            <p className="mt-1 text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm leading-relaxed">
              Exportar ou importar um arquivo JSON de segurança. Importar só
              atualiza o que veio no arquivo — não apaga o resto na nuvem.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary btn-sm" onClick={downloadBackup}>
                <Download size={15} strokeWidth={1.75} /> Exportar
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => fileRef.current?.click()}
              >
                <Upload size={15} strokeWidth={1.75} /> Importar
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onImportFile(f);
                e.target.value = "";
              }}
            />
            {backupMsg && (
              <p className="mt-3 text-sm opacity-70">{backupMsg}</p>
            )}
          </section>

          <AccessManagement />
          <AIAccessSettings />

          {/* Zona de Perigo: Exclusão Definitiva de Conta */}
          {cloud && (
            <section className="surface border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] p-4 md:p-5">
              <div className="flex items-center gap-2.5 text-[var(--warn)]">
                <AlertTriangle size={18} strokeWidth={2} />
                <h2 className="font-display text-base font-semibold tracking-tight md:text-lg">
                  Zona de Perigo
                </h2>
              </div>
              <p className="mt-2 text-xs sm:text-sm text-[color-mix(in_srgb,var(--ink)_75%,transparent)] leading-relaxed">
                A exclusão definitiva da conta é permanente e irreversível. Todos os seus dados, matérias, anotações, ciclos de estudo, revisões e sessões serão apagados definitivamente de nossos servidores.
              </p>
              <div className="mt-4 pt-3 border-t border-[var(--line)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[var(--ink)]">
                    Excluir minha conta no FocoHub
                  </p>
                  <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                    Será exigida a sua senha para confirmar a exclusão.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDeletePassword("");
                    setDeleteError(null);
                    setConfirmDelete(true);
                  }}
                  className="btn btn-sm shrink-0 border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color-mix(in_srgb,var(--warn)_8%,transparent)] text-[var(--warn)] hover:bg-[var(--warn)] hover:text-white transition-colors"
                >
                  <Trash2 size={15} strokeWidth={1.8} />
                  <span>Excluir conta definitivamente</span>
                </button>
              </div>
            </section>
          )}
        </div>
      )}
        </div>
      </div>
    </div>
  );
}

const SESSION_PRESETS: {
  id: string;
  label: string;
  desc: string;
  values: BlockRangeSettings;
}[] = [
  {
    id: "equilibrado",
    label: "Equilibrado (Recomendado)",
    desc: "Meta 40m · Pausa proporcional",
    values: {
      targetMinutes: 40,
      minMinutes: 30,
      maxMinutes: 55,
      restMinutes: 10,
      restMode: "proportional",
      maxContinuousMinutes: 90,
    },
  },
  {
    id: "pomodoro",
    label: "Pomodoro 25/5",
    desc: "Blocos curtos · Pausa fixa 5m",
    values: {
      targetMinutes: 25,
      minMinutes: 20,
      maxMinutes: 30,
      restMinutes: 5,
      restMode: "fixed",
      maxContinuousMinutes: 90,
    },
  },
  {
    id: "imersao",
    label: "Imersão / Prática",
    desc: "Meta 50m · Pausa proporcional",
    values: {
      targetMinutes: 50,
      minMinutes: 40,
      maxMinutes: 65,
      restMinutes: 15,
      restMode: "proportional",
      maxContinuousMinutes: 90,
    },
  },
];

type SessionDraft = {
  targetMinutes: number | "";
  minMinutes: number | "";
  maxMinutes: number | "";
  restMinutes: number | "";
  restMode: RestMode;
  maxContinuousMinutes: number | "";
  blockMode: BlockMode;
  customSubjectCount: number | "";
  customMinutesPerSubject: number | "";
};

function toSessionDraft(s: BlockRangeSettings): SessionDraft {
  return {
    targetMinutes: s.targetMinutes,
    minMinutes: s.minMinutes,
    maxMinutes: s.maxMinutes,
    restMinutes: s.restMinutes,
    restMode: s.restMode,
    maxContinuousMinutes: s.maxContinuousMinutes,
    blockMode: s.blockMode ?? "range",
    customSubjectCount: s.customSubjectCount ?? 2,
    customMinutesPerSubject: s.customMinutesPerSubject ?? 20,
  };
}

function SessionBlockSettings() {
  const { settings, saveSettings, refreshSettings } = useStudyFlow();
  const [draft, setDraft] = useState<SessionDraft>(() => toSessionDraft(settings));
  const [isDirty, setIsDirty] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    refreshSettings();
  }, [refreshSettings]);

  useEffect(() => {
    if (!isDirty) {
      setDraft(toSessionDraft(settings));
    }
  }, [settings, isDirty]);

  function applyPreset(preset: BlockRangeSettings) {
    setIsDirty(true);
    setSavedMsg(null);
    setDraft((prev) => ({
      ...preset,
      blockMode: "range",
      customSubjectCount:
        prev.customSubjectCount === "" ? 2 : prev.customSubjectCount,
      customMinutesPerSubject:
        prev.customMinutesPerSubject === "" ? 20 : prev.customMinutesPerSubject,
    }));
  }

  function applyCustomProfile() {
    setIsDirty(true);
    setSavedMsg(null);
    setDraft((prev) => ({
      ...prev,
      blockMode: "custom_count",
      customSubjectCount:
        prev.customSubjectCount === "" ? 2 : prev.customSubjectCount,
      customMinutesPerSubject:
        prev.customMinutesPerSubject === "" ? 20 : prev.customMinutesPerSubject,
    }));
  }

  function patch<K extends keyof Omit<SessionDraft, "restMode" | "blockMode">>(
    key: K,
    value: number | string,
  ) {
    setIsDirty(true);
    setSavedMsg(null);
    if (typeof value === "string") {
      if (value === "") {
        setDraft((prev) => ({ ...prev, [key]: "" }));
        return;
      }
      // Remove zero à esquerda caso o usuário digite com 0 no campo (ex: "020" -> 20)
      const cleaned = value.replace(/^0+(?=\d)/, "");
      const parsed = parseInt(cleaned, 10);
      setDraft((prev) => ({
        ...prev,
        [key]: Number.isNaN(parsed) ? "" : parsed,
      }));
    } else {
      setDraft((prev) => ({ ...prev, [key]: value }));
    }
  }

  function handleBlur(key: keyof Omit<SessionDraft, "restMode" | "blockMode">) {
    setDraft((prev) => {
      const val = prev[key];
      if (val === "" || typeof val !== "number" || Number.isNaN(val)) {
        const fallback =
          key === "targetMinutes"
            ? 40
            : key === "restMinutes"
            ? 10
            : key === "minMinutes"
            ? 35
            : key === "maxMinutes"
            ? 50
            : key === "customSubjectCount"
            ? 2
            : key === "customMinutesPerSubject"
            ? 20
            : 90;
        return { ...prev, [key]: fallback };
      }
      if (key === "restMinutes") {
        return { ...prev, restMinutes: clampInt(val, 1, 60) };
      }
      if (key === "targetMinutes") {
        return { ...prev, targetMinutes: clampInt(val, 10, 180) };
      }
      if (key === "minMinutes") {
        return { ...prev, minMinutes: clampInt(val, 10, 120) };
      }
      if (key === "maxMinutes") {
        return { ...prev, maxMinutes: clampInt(val, 10, 180) };
      }
      if (key === "customSubjectCount") {
        return { ...prev, customSubjectCount: clampInt(val, 1, 6) };
      }
      if (key === "customMinutesPerSubject") {
        return { ...prev, customMinutesPerSubject: clampInt(val, 5, 120) };
      }
      if (key === "maxContinuousMinutes") {
        return { ...prev, maxContinuousMinutes: clampInt(val, 0, 240) };
      }
      return prev;
    });
  }

  function onSave() {
    let min = clampInt(
      typeof draft.minMinutes === "number" ? draft.minMinutes : 35,
      10,
      120,
    );
    const max = clampInt(
      typeof draft.maxMinutes === "number" ? draft.maxMinutes : 50,
      min,
      180,
    );
    if (min > max) {
      min = max;
    }
    const customSubjectCount = clampInt(
      typeof draft.customSubjectCount === "number" ? draft.customSubjectCount : 2,
      1,
      6,
    );
    const customMinutesPerSubject = clampInt(
      typeof draft.customMinutesPerSubject === "number"
        ? draft.customMinutesPerSubject
        : 20,
      5,
      120,
    );
    const target =
      draft.blockMode === "custom_count"
        ? clampInt(customSubjectCount * customMinutesPerSubject, 5, 720)
        : clampInt(
            typeof draft.targetMinutes === "number" ? draft.targetMinutes : 40,
            min,
            max,
          );
    const rest = clampInt(
      typeof draft.restMinutes === "number" ? draft.restMinutes : 10,
      1,
      60,
    );
    const rawCont =
      typeof draft.maxContinuousMinutes === "number"
        ? draft.maxContinuousMinutes
        : 90;
    const maxCont = clampInt(rawCont, 0, 240);
    const cleanSettings: BlockRangeSettings = {
      minMinutes: min,
      maxMinutes: max,
      targetMinutes: target,
      restMinutes: rest,
      restMode: draft.restMode,
      maxContinuousMinutes: maxCont,
      blockMode: draft.blockMode,
      customSubjectCount,
      customMinutesPerSubject,
      dailyGoalEnabled: settings.dailyGoalEnabled,
      dailyGoalMinutes: settings.dailyGoalMinutes,
    };
    saveSettings(cleanSettings);
    setDraft(toSessionDraft(cleanSettings));
    setIsDirty(false);
    setSavedMsg("Configurações salvas.");
  }

  const previewCount =
    typeof draft.customSubjectCount === "number" ? draft.customSubjectCount : 2;
  const previewPerSub =
    typeof draft.customMinutesPerSubject === "number"
      ? draft.customMinutesPerSubject
      : 20;
  const previewCustomTotal = previewCount * previewPerSub;
  const previewRestMinutes = computeRestMinutes(previewCustomTotal, {
    restMode: draft.restMode,
    restMinutes: typeof draft.restMinutes === "number" ? draft.restMinutes : 10,
    maxContinuousMinutes:
      typeof draft.maxContinuousMinutes === "number"
        ? draft.maxContinuousMinutes
        : 90,
  });

  return (
    <section className="surface mt-4 p-4 md:p-5">
      <div className="flex items-center gap-2.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)]">
          <Brain size={18} strokeWidth={2.2} />
        </div>
        <div>
          <h2 className="font-display text-base font-semibold tracking-tight md:text-lg">
            Sessão de Estudos & Descanso
          </h2>
          <p className="text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm leading-relaxed">
            Meta dos blocos do Ciclo, descanso neural e limite preventivo de fadiga cognitiva.
          </p>
        </div>
      </div>

      {/* Presets Rápidos */}
      <div className="mt-4 space-y-1.5">
        <span className="block text-[11px] font-semibold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
          Perfis rápidos de rotina
        </span>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {SESSION_PRESETS.map((p) => {
            const active =
              draft.blockMode !== "custom_count" &&
              draft.targetMinutes === p.values.targetMinutes &&
              draft.minMinutes === p.values.minMinutes &&
              draft.maxMinutes === p.values.maxMinutes &&
              draft.restMode === p.values.restMode &&
              (p.values.restMode === "proportional" ||
                draft.restMinutes === p.values.restMinutes);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.values)}
                className={`rounded-[var(--radius-tag)] border px-3 py-2 text-left transition cursor-pointer ${
                  active
                    ? "border-[var(--signal)] bg-[var(--signal-soft)]"
                    : "border-[var(--line)] bg-[var(--surface)] hover:border-[color-mix(in_srgb,var(--signal)_35%,var(--line))]"
                }`}
              >
                <div className="text-xs font-semibold text-[var(--ink)]">
                  {p.label}
                </div>
                <div className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                  {p.desc}
                </div>
              </button>
            );
          })}
          <button
            type="button"
            onClick={applyCustomProfile}
            className={`rounded-[var(--radius-tag)] border px-3 py-2 text-left transition cursor-pointer ${
              draft.blockMode === "custom_count"
                ? "border-[var(--signal)] bg-[var(--signal-soft)]"
                : "border-[var(--line)] bg-[var(--surface)] hover:border-[color-mix(in_srgb,var(--signal)_35%,var(--line))]"
            }`}
          >
            <div className="text-xs font-semibold text-[var(--ink)]">
              Personalizado (Editável)
            </div>
            <div className="text-[11px] text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
              {previewCount} {previewCount === 1 ? "matéria" : "matérias"} · {previewPerSub}m cada ({previewCustomTotal}m)
            </div>
          </button>
        </div>
      </div>

      {/* Modo de Descanso (Proporcional vs Fixo) */}
      <div className="mt-4 rounded-[var(--radius-tag)] border border-[var(--line)] bg-[color-mix(in_srgb,var(--mist)_40%,var(--surface))] p-3.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]">
              Modo de Pausa entre Blocos
            </span>
            <p className="text-[11px] text-[color-mix(in_srgb,var(--ink)_65%,transparent)] mt-0.5">
              {draft.restMode === "proportional"
                ? "Ajusta o descanso automaticamente conforme a duração do bloco estudado."
                : "Usa sempre o tempo fixo informado abaixo após cada bloco."}
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface)] p-0.5 shrink-0 self-start sm:self-center">
            <button
              type="button"
              onClick={() => {
                setIsDirty(true);
                setSavedMsg(null);
                setDraft((prev) => ({ ...prev, restMode: "proportional" }));
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                draft.restMode === "proportional"
                  ? "bg-[var(--signal)] text-white shadow-2xs"
                  : "text-[color-mix(in_srgb,var(--ink)_70%,transparent)] hover:text-[var(--ink)]"
              }`}
            >
              Proporcional (Recomendado)
            </button>
            <button
              type="button"
              onClick={() => {
                setIsDirty(true);
                setSavedMsg(null);
                setDraft((prev) => ({ ...prev, restMode: "fixed" }));
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                draft.restMode === "fixed"
                  ? "bg-[var(--signal)] text-white shadow-2xs"
                  : "text-[color-mix(in_srgb,var(--ink)_70%,transparent)] hover:text-[var(--ink)]"
              }`}
            >
              Fixo
            </button>
          </div>
        </div>

        {draft.restMode === "proportional" && (
          <div className="flex flex-wrap gap-1.5 pt-0.5 text-[11px] text-[color-mix(in_srgb,var(--ink)_75%,transparent)]">
            <span className="rounded-md bg-[var(--surface)] border border-[var(--line)] px-2 py-0.5">
              ≤ 30 min → <strong>5 min</strong>
            </span>
            <span className="rounded-md bg-[var(--surface)] border border-[var(--line)] px-2 py-0.5">
              31–45 min → <strong>10 min</strong>
            </span>
            <span className="rounded-md bg-[var(--surface)] border border-[var(--line)] px-2 py-0.5">
              46–65 min → <strong>15 min</strong>
            </span>
            <span className="rounded-md bg-[var(--surface)] border border-[var(--line)] px-2 py-0.5">
              &gt; 65 min / 90m fadiga → <strong>20 min</strong>
            </span>
          </div>
        )}
      </div>

      {(() => {
        const restInputField = (
          <label className={`block text-sm ${draft.restMode === "proportional" ? "opacity-55" : ""}`}>
            <span className="font-medium opacity-80">
              Descanso fixo entre blocos (min)
            </span>
            <input
              type="number"
              min={1}
              max={60}
              disabled={draft.restMode === "proportional"}
              className="input mt-1 w-full disabled:cursor-not-allowed"
              value={draft.restMinutes}
              onChange={(e) => patch("restMinutes", e.target.value)}
              onBlur={() => handleBlur("restMinutes")}
            />
            <span className="mt-1 block text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
              {draft.restMode === "proportional"
                ? "Calculado automaticamente no modo proporcional."
                : "Pausa pós-bloco para restaurar a concentração."}
            </span>
          </label>
        );

        if (draft.blockMode === "custom_count") {
          return (
            <div className="mt-4 space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm">
                  <span className="font-medium opacity-80">Matérias por sessão</span>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    className="input mt-1 w-full"
                    value={draft.customSubjectCount}
                    onChange={(e) => patch("customSubjectCount", e.target.value)}
                    onBlur={() => handleBlur("customSubjectCount")}
                  />
                  <span className="mt-1 block text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                    Quantas matérias diferentes entram em cada bloco (1 a 6).
                  </span>
                </label>
                <label className="block text-sm">
                  <span className="font-medium opacity-80">Tempo por matéria (min)</span>
                  <input
                    type="number"
                    min={5}
                    max={120}
                    className="input mt-1 w-full"
                    value={draft.customMinutesPerSubject}
                    onChange={(e) => patch("customMinutesPerSubject", e.target.value)}
                    onBlur={() => handleBlur("customMinutesPerSubject")}
                  />
                  <span className="mt-1 block text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                    Duração de cada matéria na sessão (sem alterar a aba Matérias).
                  </span>
                </label>
                {restInputField}
              </div>

              <div className="rounded-[var(--radius-tag)] border border-[color-mix(in_srgb,var(--signal)_25%,var(--line))] bg-[color-mix(in_srgb,var(--signal)_6%,var(--surface))] px-3.5 py-2.5 text-xs text-[var(--ink)] flex flex-wrap items-center justify-between gap-2">
                <span>
                  Sessão configurada:{" "}
                  <strong>
                    {previewCount} {previewCount === 1 ? "matéria" : "matérias"} × {previewPerSub} min = {previewCustomTotal} min
                  </strong>{" "}
                  de foco · Pausa de <strong>{previewRestMinutes} min</strong>{" "}
                  ({draft.restMode === "fixed" ? "fixa" : "proporcional"})
                </span>
                <span className="text-[11px] text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                  Os tempos individuais em Matérias continuam preservados.
                </span>
              </div>
            </div>
          );
        }

        return (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="font-medium opacity-80">Meta do bloco (min)</span>
              <input
                type="number"
                min={10}
                max={180}
                className="input mt-1 w-full"
                value={draft.targetMinutes}
                onChange={(e) => patch("targetMinutes", e.target.value)}
                onBlur={() => handleBlur("targetMinutes")}
              />
              <span className="mt-1 block text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                Duração planejada para cada sessão de estudos.
              </span>
            </label>
            {restInputField}
            <label className="block text-sm">
              <span className="font-medium opacity-80">Mínimo do bloco (min)</span>
              <input
                type="number"
                min={10}
                max={120}
                className="input mt-1 w-full"
                value={draft.minMinutes}
                onChange={(e) => patch("minMinutes", e.target.value)}
                onBlur={() => handleBlur("minMinutes")}
              />
              <span className="mt-1 block text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                Tolerância mínima para encaixe automático de matérias.
              </span>
            </label>
            <label className="block text-sm">
              <span className="font-medium opacity-80">Máximo do bloco (min)</span>
              <input
                type="number"
                min={10}
                max={180}
                className="input mt-1 w-full"
                value={draft.maxMinutes}
                onChange={(e) => patch("maxMinutes", e.target.value)}
                onBlur={() => handleBlur("maxMinutes")}
              />
              <span className="mt-1 block text-[11px] text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                Teto máximo aceitável para fechar o bloco sem cortar matéria.
              </span>
            </label>
          </div>
        );
      })()}

      {/* Limite de Foco Contínuo / Fadiga Cognitiva (Neurociência) */}
      <div className="mt-4 rounded-[var(--radius-tag)] border border-indigo-500/25 bg-indigo-500/5 p-3.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-indigo-900 dark:text-indigo-200">
              Limite de Foco Contínuo (Alerta de Fadiga)
            </span>
            <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
              Neurociência: 90 min máx
            </span>
          </div>
          <span className="text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
            Ciclo Ultradiano
          </span>
        </div>
        <p className="text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] leading-relaxed">
          Após 90 minutos contínuos (somando matérias ou tempos extras sem descanso), a retenção neural diminui. O FocoHub exibirá um aviso orientando a fazer uma pausa estratégica para não estudar no vazio.
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="number"
            min={0}
            max={240}
            className="input w-24 text-sm font-semibold"
            value={draft.maxContinuousMinutes}
            onChange={(e) => patch("maxContinuousMinutes", e.target.value)}
            onBlur={() => handleBlur("maxContinuousMinutes")}
          />
          <span className="text-xs text-[color-mix(in_srgb,var(--ink)_60%,transparent)] mr-2">
            minutos (0 desativa)
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            {[60, 90, 120, 0].map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => patch("maxContinuousMinutes", mins)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                  (draft.maxContinuousMinutes === "" ? 90 : draft.maxContinuousMinutes) === mins
                    ? "bg-indigo-600 text-white font-semibold shadow-2xs"
                    : "border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--mist)]"
                }`}
              >
                {mins === 0 ? "Desativar" : mins === 90 ? "90 min (Recomendado)" : `${mins} min`}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button type="button" className="btn btn-primary btn-sm cursor-pointer" onClick={onSave}>
          Salvar
        </button>
        {savedMsg && <p className="text-xs font-medium text-[var(--ok)]">{savedMsg}</p>}
      </div>
    </section>
  );
}

function minutesToHoursInput(minutes: number): string {
  const h = minutes / 60;
  if (Number.isInteger(h)) return String(h);
  return h.toFixed(1).replace(".", ",");
}

function parseHoursInputToMinutes(raw: string): number {
  const normalized = raw.trim().replace(",", ".");
  if (!normalized) return 0;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return clampInt(Math.round(num * 60), 0, 960);
}

function formatGoalHoursAndMinutes(minutes: number): string {
  if (minutes <= 0) return "Descanso";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return `${h}h`;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function DailyGoalSettings() {
  const { settings, saveSettings } = useStudyFlow();
  const baseMinutes =
    settings.dailyGoalMinutes && settings.dailyGoalMinutes.length === 7
      ? settings.dailyGoalMinutes
      : DEFAULT_DAILY_GOAL_MINUTES;

  const [hoursDraft, setHoursDraft] = useState<string[]>(() =>
    baseMinutes.map(minutesToHoursInput),
  );
  const [isDirty, setIsDirty] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isDirty) {
      const next =
        settings.dailyGoalMinutes && settings.dailyGoalMinutes.length === 7
          ? settings.dailyGoalMinutes
          : DEFAULT_DAILY_GOAL_MINUTES;
      setHoursDraft(next.map(minutesToHoursInput));
    }
  }, [settings.dailyGoalMinutes, isDirty]);

  const enabled = Boolean(settings.dailyGoalEnabled);
  const draftMinutes = hoursDraft.map(parseHoursInputToMinutes);
  const weeklyMinutes = draftMinutes.reduce((a, b) => a + b, 0);

  function toggleEnabled() {
    const nextEnabled = !enabled;
    const currentMins = isDirty ? draftMinutes : baseMinutes;
    saveSettings({
      ...settings,
      dailyGoalEnabled: nextEnabled,
      dailyGoalMinutes: currentMins,
    });
    setIsDirty(false);
    setSavedMsg(nextEnabled ? "Orçamento diário ativado." : "Orçamento diário desativado.");
  }

  function stepDay(idx: number, deltaMinutes: number) {
    setIsDirty(true);
    setSavedMsg(null);
    setHoursDraft((prev) =>
      prev.map((val, i) => {
        if (i !== idx) return val;
        const cur = parseHoursInputToMinutes(val);
        const next = clampInt(cur + deltaMinutes, 0, 960);
        return minutesToHoursInput(next);
      }),
    );
  }

  function changeDayText(idx: number, value: string) {
    // Permite digitar dígitos, vírgula ou ponto (ex.: "4", "4,5", "4.5")
    if (!/^[0-9.,]*$/.test(value)) return;
    setIsDirty(true);
    setSavedMsg(null);
    setHoursDraft((prev) => prev.map((v, i) => (i === idx ? value : v)));
  }

  function blurDay(idx: number) {
    setHoursDraft((prev) =>
      prev.map((v, i) =>
        i === idx ? minutesToHoursInput(parseHoursInputToMinutes(v)) : v,
      ),
    );
  }

  function onSave() {
    const cleanMinutes = hoursDraft.map(parseHoursInputToMinutes);
    saveSettings({
      ...settings,
      dailyGoalEnabled: true,
      dailyGoalMinutes: cleanMinutes,
    });
    setHoursDraft(cleanMinutes.map(minutesToHoursInput));
    setIsDirty(false);
    setSavedMsg("Orçamento diário salvo.");
  }

  return (
    <section className="surface mt-4 p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)]">
            <Target size={18} strokeWidth={2.2} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold tracking-tight md:text-lg">
                Orçamento Diário de Horas
              </h2>
              <span className="rounded-full border border-[var(--line)] bg-[var(--mist)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Opcional
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm leading-relaxed">
              Referência visual no Hoje e teto suave anti-excesso por dia da semana (nunca trava o cronômetro).
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Ativar orçamento diário de horas"
          onClick={toggleEnabled}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
            enabled ? "bg-[var(--signal)]" : "bg-[color-mix(in_srgb,var(--ink)_22%,transparent)]"
          }`}
        >
          <span
            className={`inline-block size-4.5 rounded-full bg-white shadow transition-transform ${
              enabled ? "translate-x-5.5" : "translate-x-1"
            }`}
          />
        </button>
      </div>

      {enabled && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {DAYS.map((dayName, idx) => {
              const mins = draftMinutes[idx] ?? 0;
              return (
                <div
                  key={dayName}
                  className="rounded-[var(--radius-tag)] border border-[var(--line)] bg-[color-mix(in_srgb,var(--mist)_35%,var(--surface))] p-2.5 text-center space-y-1.5"
                >
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                    {dayName.slice(0, 3)}
                  </span>
                  <div className="flex items-center justify-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => stepDay(idx, -30)}
                      aria-label={`Diminuir 0,5h em ${dayName}`}
                      className="grid size-6 shrink-0 place-items-center rounded-md border border-[var(--line)] bg-[var(--surface)] text-xs font-bold text-[var(--ink)] hover:bg-[var(--mist)] cursor-pointer"
                    >
                      -
                    </button>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Horas planejadas para ${dayName}`}
                      value={hoursDraft[idx] ?? "0"}
                      onChange={(e) => changeDayText(idx, e.target.value)}
                      onBlur={() => blurDay(idx)}
                      className="h-7 w-14 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 py-0.5 text-center font-mono-num text-xs font-semibold text-[var(--ink)] outline-none transition focus:border-[var(--signal)] focus:ring-2 focus:ring-[var(--signal)]/20"
                    />
                    <button
                      type="button"
                      onClick={() => stepDay(idx, 30)}
                      aria-label={`Aumentar 0,5h em ${dayName}`}
                      className="grid size-6 shrink-0 place-items-center rounded-md border border-[var(--line)] bg-[var(--surface)] text-xs font-bold text-[var(--ink)] hover:bg-[var(--mist)] cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                  <span className="block text-[11px] font-medium text-[color-mix(in_srgb,var(--ink)_60%,transparent)]">
                    {formatGoalHoursAndMinutes(mins)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[color-mix(in_srgb,var(--ink)_70%,transparent)]">
              Use horas decimais (ex.: <strong className="font-mono-num">4</strong>, <strong className="font-mono-num">4,5</strong> ou <strong className="font-mono-num">0</strong> para descanso).
            </span>
            <span className="font-semibold text-[var(--signal)]">
              Total semanal: {formatGoalMinutes(weeklyMinutes)}
            </span>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button type="button" className="btn btn-primary btn-sm cursor-pointer" onClick={onSave}>
              Salvar
            </button>
            {savedMsg && <p className="text-xs font-medium text-[var(--ok)]">{savedMsg}</p>}
          </div>
        </div>
      )}

      {!enabled && savedMsg && (
        <p className="mt-2 text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
          {savedMsg}
        </p>
      )}
    </section>
  );
}

function AlarmSettings() {
  const [alarm, setAlarm] = useState<AlarmPrefs>({
    volume: 0.7,
    tone: "acorde",
    repeats: 3,
    playOnStart: true,
    startTone: "zen",
    startRepeats: 1,
    playOnTransition: true,
    transitionTone: "passo",
    transitionRepeats: 1,
    playOnSessionEnd: true,
    sessionEndTone: "acorde",
    sessionEndRepeats: 2,
    playOnCycleEnd: true,
    cycleEndTone: "triunfo",
    cycleEndRepeats: 1,
  });

  useEffect(() => {
    setAlarm(loadAlarmPrefs());
  }, []);

  function updateAlarm(next: AlarmPrefs) {
    setAlarm(next);
    saveAlarmPrefs(next);
  }

  const isPlayStart = alarm.playOnStart ?? true;
  const isPlayTransition = alarm.playOnTransition ?? true;
  const isPlaySessionEnd = alarm.playOnSessionEnd ?? true;
  const isPlayCycleEnd = alarm.playOnCycleEnd ?? true;

  return (
    <section className="surface mt-4 p-4 md:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-semibold tracking-tight md:text-lg">
            Sons e Alarme
          </h2>
          <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_75%,transparent)] sm:text-sm leading-relaxed">
            Personalize os toques da jornada de estudos: entrada em foco, transição de matérias, conclusão da sessão e celebração do ciclo.
          </p>
        </div>
      </div>

      {/* Volume Geral */}
      <div className="mt-4 rounded-xl border border-[color-mix(in_srgb,var(--line)_70%,transparent)] bg-[var(--mist)]/25 p-3.5">
        <label className="flex items-center gap-3">
          <Volume2 size={18} strokeWidth={1.75} className="shrink-0 opacity-70 text-[var(--signal)]" />
          <span className="w-24 shrink-0 text-sm font-medium text-[var(--ink)]">Volume Geral</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(alarm.volume * 100)}
            className="w-full accent-[var(--signal)] cursor-pointer"
            onChange={(e) =>
              updateAlarm({
                ...alarm,
                volume: Number(e.target.value) / 100,
              })
            }
          />
          <span className="font-mono-num w-11 shrink-0 text-right text-sm font-semibold text-[var(--signal)]">
            {Math.round(alarm.volume * 100)}%
          </span>
        </label>
      </div>

      {/* Grid de Eventos Sonoros */}
      <div className="mt-4 space-y-3.5">
        {/* 1. Play da Sessão */}
        <div
          className={`rounded-xl border transition-all p-3.5 sm:p-4 ${
            isPlayStart
              ? "border-[color-mix(in_srgb,var(--line)_70%,transparent)] bg-[var(--mist)]/30"
              : "border-[color-mix(in_srgb,var(--line)_50%,transparent)] bg-[var(--mist)]/15 opacity-90"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 pr-2">
              <span
                className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${
                  isPlayStart
                    ? "bg-[var(--signal-soft)] text-[var(--signal)]"
                    : "bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] text-[color-mix(in_srgb,var(--ink)_45%,transparent)]"
                }`}
              >
                <Play size={13} fill="currentColor" strokeWidth={0} />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-[var(--ink)]">
                    Play da Sessão
                  </span>
                  {!isPlayStart && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] px-2 py-0.5 text-[10px] font-medium text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                      <VolumeX size={10} strokeWidth={2.2} />
                      Silencioso
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] leading-relaxed">
                  Toque suave ao iniciar ou retomar a sessão, confirmando sonoramente o início da contagem.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
              <button
                type="button"
                disabled={!isPlayStart}
                onClick={() =>
                  previewSessionStartTone(alarm.startTone, alarm.volume, alarm.startRepeats)
                }
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  isPlayStart
                    ? "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--mist)] cursor-pointer"
                    : "border-[color-mix(in_srgb,var(--line)_50%,transparent)] bg-[var(--surface)]/50 text-[color-mix(in_srgb,var(--ink)_35%,transparent)] cursor-not-allowed"
                }`}
                title={isPlayStart ? "Ouvir som de play da sessão" : "Som desativado para este evento"}
              >
                Testar
              </button>
              <label
                className="relative inline-flex cursor-pointer items-center shrink-0"
                title={isPlayStart ? "Desativar som do Play da Sessão" : "Ativar som do Play da Sessão"}
              >
                <input
                  type="checkbox"
                  checked={isPlayStart}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateAlarm({ ...alarm, playOnStart: checked });
                    if (checked) {
                      previewSessionStartTone(alarm.startTone, alarm.volume, alarm.startRepeats);
                    }
                  }}
                  className="peer sr-only"
                />
                <div className="peer h-6 w-11 rounded-full bg-[var(--line)] after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:bg-[var(--signal)] peer-checked:after:translate-x-full peer-checked:after:border-white peer-focus:outline-none" />
              </label>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[color-mix(in_srgb,var(--line)_55%,transparent)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Toque
              </span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => updateAlarm({ ...alarm, playOnStart: false })}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                    !isPlayStart
                      ? "bg-[color-mix(in_srgb,var(--ink)_14%,transparent)] text-[var(--ink)] ring-1 ring-[color-mix(in_srgb,var(--ink)_28%,transparent)] font-semibold shadow-xs"
                      : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                  }`}
                  title="Desativar som neste evento"
                >
                  <VolumeX size={12} strokeWidth={2} />
                  <span>Sem som</span>
                </button>

                {START_TONES.map(({ id, label }) => {
                  const active = isPlayStart && (alarm.startTone ?? "zen") === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        updateAlarm({ ...alarm, playOnStart: true, startTone: id });
                        previewSessionStartTone(id, alarm.volume, alarm.startRepeats);
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-[var(--signal-soft)] text-[var(--signal)] ring-1 ring-[color-mix(in_srgb,var(--signal)_40%,transparent)] font-semibold"
                          : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className={`transition-opacity ${
                !isPlayStart ? "opacity-35 pointer-events-none select-none" : ""
              }`}
              title={!isPlayStart ? "Repetições desativadas enquanto o som estiver mudo" : undefined}
            >
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Repetições
              </span>
              <div className="mt-1 flex gap-1.5">
                {REPEAT_OPTIONS.map(({ value, label }) => {
                  const active = isPlayStart && (alarm.startRepeats ?? 1) === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      disabled={!isPlayStart}
                      onClick={() => {
                        updateAlarm({ ...alarm, startRepeats: value as 1 | 2 | 3 });
                        previewSessionStartTone(alarm.startTone, alarm.volume, value as 1 | 2 | 3);
                      }}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-[var(--signal-soft)] text-[var(--signal)] ring-1 ring-[color-mix(in_srgb,var(--signal)_40%,transparent)]"
                          : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* 2. Transição de Matéria */}
        <div
          className={`rounded-xl border transition-all p-3.5 sm:p-4 ${
            isPlayTransition
              ? "border-[color-mix(in_srgb,var(--line)_70%,transparent)] bg-[var(--mist)]/30"
              : "border-[color-mix(in_srgb,var(--line)_50%,transparent)] bg-[var(--mist)]/15 opacity-90"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 pr-2">
              <span
                className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${
                  isPlayTransition
                    ? "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                    : "bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] text-[color-mix(in_srgb,var(--ink)_45%,transparent)]"
                }`}
              >
                <ArrowRight size={14} strokeWidth={2.5} />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-[var(--ink)]">
                    Transição de Matéria
                  </span>
                  {!isPlayTransition && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] px-2 py-0.5 text-[10px] font-medium text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                      <VolumeX size={10} strokeWidth={2.2} />
                      Silencioso
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] leading-relaxed">
                  Sinaliza a conclusão da matéria atual e o início do próximo estudo da fila.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
              <button
                type="button"
                disabled={!isPlayTransition}
                onClick={() =>
                  previewTransitionTone(
                    alarm.transitionTone,
                    alarm.volume,
                    alarm.transitionRepeats,
                  )
                }
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  isPlayTransition
                    ? "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--mist)] cursor-pointer"
                    : "border-[color-mix(in_srgb,var(--line)_50%,transparent)] bg-[var(--surface)]/50 text-[color-mix(in_srgb,var(--ink)_35%,transparent)] cursor-not-allowed"
                }`}
                title={isPlayTransition ? "Ouvir toque de transição" : "Som desativado para este evento"}
              >
                Testar
              </button>
              <label
                className="relative inline-flex cursor-pointer items-center shrink-0"
                title={isPlayTransition ? "Desativar toque de transição" : "Ativar toque de transição"}
              >
                <input
                  type="checkbox"
                  checked={isPlayTransition}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateAlarm({ ...alarm, playOnTransition: checked });
                    if (checked) {
                      previewTransitionTone(
                        alarm.transitionTone,
                        alarm.volume,
                        alarm.transitionRepeats,
                      );
                    }
                  }}
                  className="peer sr-only"
                />
                <div className="peer h-6 w-11 rounded-full bg-[var(--line)] after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:bg-[var(--signal)] peer-checked:after:translate-x-full peer-checked:after:border-white peer-focus:outline-none" />
              </label>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[color-mix(in_srgb,var(--line)_55%,transparent)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Toque
              </span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => updateAlarm({ ...alarm, playOnTransition: false })}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                    !isPlayTransition
                      ? "bg-[color-mix(in_srgb,var(--ink)_14%,transparent)] text-[var(--ink)] ring-1 ring-[color-mix(in_srgb,var(--ink)_28%,transparent)] font-semibold shadow-xs"
                      : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                  }`}
                  title="Desativar som neste evento"
                >
                  <VolumeX size={12} strokeWidth={2} />
                  <span>Sem som</span>
                </button>

                {TRANSITION_TONES.map(({ id, label }) => {
                  const active = isPlayTransition && (alarm.transitionTone ?? "passo") === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        updateAlarm({ ...alarm, playOnTransition: true, transitionTone: id });
                        previewTransitionTone(
                          id,
                          alarm.volume,
                          alarm.transitionRepeats,
                        );
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-1 ring-sky-500/30 font-semibold"
                          : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className={`transition-opacity ${
                !isPlayTransition ? "opacity-35 pointer-events-none select-none" : ""
              }`}
              title={!isPlayTransition ? "Repetições desativadas enquanto o som estiver mudo" : undefined}
            >
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Repetições
              </span>
              <div className="mt-1 flex gap-1.5">
                {REPEAT_OPTIONS.map(({ value, label }) => {
                  const active = isPlayTransition && (alarm.transitionRepeats ?? 1) === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      disabled={!isPlayTransition}
                      onClick={() => {
                        updateAlarm({ ...alarm, transitionRepeats: value as 1 | 2 | 3 });
                        previewTransitionTone(
                          alarm.transitionTone,
                          alarm.volume,
                          value as 1 | 2 | 3,
                        );
                      }}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-1 ring-sky-500/30"
                          : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* 3. Fim da Sessão (Bloco Concluído) */}
        <div
          className={`rounded-xl border transition-all p-3.5 sm:p-4 ${
            isPlaySessionEnd
              ? "border-[color-mix(in_srgb,var(--line)_70%,transparent)] bg-[var(--mist)]/30"
              : "border-[color-mix(in_srgb,var(--line)_50%,transparent)] bg-[var(--mist)]/15 opacity-90"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 pr-2">
              <span
                className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${
                  isPlaySessionEnd
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : "bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] text-[color-mix(in_srgb,var(--ink)_45%,transparent)]"
                }`}
              >
                <CheckCircle2 size={14} strokeWidth={2.5} />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-[var(--ink)]">
                    Fim da Sessão (Bloco Concluído)
                  </span>
                  {!isPlaySessionEnd && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] px-2 py-0.5 text-[10px] font-medium text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                      <VolumeX size={10} strokeWidth={2.2} />
                      Silencioso
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] leading-relaxed">
                  Toca quando todas as matérias do bloco são finalizadas com êxito.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
              <button
                type="button"
                disabled={!isPlaySessionEnd}
                onClick={() =>
                  previewSessionEndTone(
                    alarm.sessionEndTone,
                    alarm.volume,
                    alarm.sessionEndRepeats,
                  )
                }
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  isPlaySessionEnd
                    ? "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--mist)] cursor-pointer"
                    : "border-[color-mix(in_srgb,var(--line)_50%,transparent)] bg-[var(--surface)]/50 text-[color-mix(in_srgb,var(--ink)_35%,transparent)] cursor-not-allowed"
                }`}
                title={isPlaySessionEnd ? "Ouvir toque de fim de sessão" : "Som desativado para este evento"}
              >
                Testar
              </button>
              <label
                className="relative inline-flex cursor-pointer items-center shrink-0"
                title={isPlaySessionEnd ? "Desativar toque de fim de sessão" : "Ativar toque de fim de sessão"}
              >
                <input
                  type="checkbox"
                  checked={isPlaySessionEnd}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateAlarm({ ...alarm, playOnSessionEnd: checked });
                    if (checked) {
                      previewSessionEndTone(
                        alarm.sessionEndTone,
                        alarm.volume,
                        alarm.sessionEndRepeats,
                      );
                    }
                  }}
                  className="peer sr-only"
                />
                <div className="peer h-6 w-11 rounded-full bg-[var(--line)] after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:bg-[var(--signal)] peer-checked:after:translate-x-full peer-checked:after:border-white peer-focus:outline-none" />
              </label>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[color-mix(in_srgb,var(--line)_55%,transparent)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Toque
              </span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => updateAlarm({ ...alarm, playOnSessionEnd: false })}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                    !isPlaySessionEnd
                      ? "bg-[color-mix(in_srgb,var(--ink)_14%,transparent)] text-[var(--ink)] ring-1 ring-[color-mix(in_srgb,var(--ink)_28%,transparent)] font-semibold shadow-xs"
                      : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                  }`}
                  title="Desativar som neste evento"
                >
                  <VolumeX size={12} strokeWidth={2} />
                  <span>Sem som</span>
                </button>

                {SESSION_END_TONES.map(({ id, label }) => {
                  const active = isPlaySessionEnd && (alarm.sessionEndTone ?? "acorde") === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        updateAlarm({ ...alarm, playOnSessionEnd: true, sessionEndTone: id });
                        previewSessionEndTone(id, alarm.volume, alarm.sessionEndRepeats);
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/30 font-semibold"
                          : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className={`transition-opacity ${
                !isPlaySessionEnd ? "opacity-35 pointer-events-none select-none" : ""
              }`}
              title={!isPlaySessionEnd ? "Repetições desativadas enquanto o som estiver mudo" : undefined}
            >
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Repetições
              </span>
              <div className="mt-1 flex gap-1.5">
                {REPEAT_OPTIONS.map(({ value, label }) => {
                  const active = isPlaySessionEnd && (alarm.sessionEndRepeats ?? 2) === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      disabled={!isPlaySessionEnd}
                      onClick={() => {
                        updateAlarm({ ...alarm, sessionEndRepeats: value as 1 | 2 | 3 });
                        previewSessionEndTone(
                          alarm.sessionEndTone,
                          alarm.volume,
                          value as 1 | 2 | 3,
                        );
                      }}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/30"
                          : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* 4. Fim do Ciclo (Meta 100%) */}
        <div
          className={`rounded-xl border transition-all p-3.5 sm:p-4 ${
            isPlayCycleEnd
              ? "border-[color-mix(in_srgb,var(--line)_70%,transparent)] bg-[var(--mist)]/30"
              : "border-[color-mix(in_srgb,var(--line)_50%,transparent)] bg-[var(--mist)]/15 opacity-90"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 pr-2">
              <span
                className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${
                  isPlayCycleEnd
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                    : "bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] text-[color-mix(in_srgb,var(--ink)_45%,transparent)]"
                }`}
              >
                <Trophy size={14} strokeWidth={2.5} />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-[var(--ink)]">
                    Fim do Ciclo (Meta 100%)
                  </span>
                  {!isPlayCycleEnd && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ink)_8%,transparent)] px-2 py-0.5 text-[10px] font-medium text-[color-mix(in_srgb,var(--ink)_55%,transparent)]">
                      <VolumeX size={10} strokeWidth={2.2} />
                      Silencioso
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[color-mix(in_srgb,var(--ink)_65%,transparent)] leading-relaxed">
                  Som triunfal comemorativo quando todas as matérias do ciclo são completadas.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
              <button
                type="button"
                disabled={!isPlayCycleEnd}
                onClick={() =>
                  previewCycleEndTone(
                    alarm.cycleEndTone,
                    alarm.volume,
                    alarm.cycleEndRepeats,
                  )
                }
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  isPlayCycleEnd
                    ? "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--mist)] cursor-pointer"
                    : "border-[color-mix(in_srgb,var(--line)_50%,transparent)] bg-[var(--surface)]/50 text-[color-mix(in_srgb,var(--ink)_35%,transparent)] cursor-not-allowed"
                }`}
                title={isPlayCycleEnd ? "Ouvir celebração do ciclo" : "Som desativado para este evento"}
              >
                Testar
              </button>
              <label
                className="relative inline-flex cursor-pointer items-center shrink-0"
                title={isPlayCycleEnd ? "Desativar celebração do ciclo" : "Ativar celebração do ciclo"}
              >
                <input
                  type="checkbox"
                  checked={isPlayCycleEnd}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    updateAlarm({ ...alarm, playOnCycleEnd: checked });
                    if (checked) {
                      previewCycleEndTone(
                        alarm.cycleEndTone,
                        alarm.volume,
                        alarm.cycleEndRepeats,
                      );
                    }
                  }}
                  className="peer sr-only"
                />
                <div className="peer h-6 w-11 rounded-full bg-[var(--line)] after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:bg-[var(--signal)] peer-checked:after:translate-x-full peer-checked:after:border-white peer-focus:outline-none" />
              </label>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[color-mix(in_srgb,var(--line)_55%,transparent)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Toque de Celebração
              </span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => updateAlarm({ ...alarm, playOnCycleEnd: false })}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                    !isPlayCycleEnd
                      ? "bg-[color-mix(in_srgb,var(--ink)_14%,transparent)] text-[var(--ink)] ring-1 ring-[color-mix(in_srgb,var(--ink)_28%,transparent)] font-semibold shadow-xs"
                      : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                  }`}
                  title="Desativar som neste evento"
                >
                  <VolumeX size={12} strokeWidth={2} />
                  <span>Sem som</span>
                </button>

                {CYCLE_END_TONES.map(({ id, label }) => {
                  const active = isPlayCycleEnd && (alarm.cycleEndTone ?? "triunfo") === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        updateAlarm({ ...alarm, playOnCycleEnd: true, cycleEndTone: id });
                        previewCycleEndTone(
                          id,
                          alarm.volume,
                          alarm.cycleEndRepeats,
                        );
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/30 font-semibold"
                          : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className={`transition-opacity ${
                !isPlayCycleEnd ? "opacity-35 pointer-events-none select-none" : ""
              }`}
              title={!isPlayCycleEnd ? "Repetições desativadas enquanto o som estiver mudo" : undefined}
            >
              <span className="text-xs font-medium text-[color-mix(in_srgb,var(--ink)_65%,transparent)]">
                Repetições
              </span>
              <div className="mt-1 flex gap-1.5">
                {REPEAT_OPTIONS.map(({ value, label }) => {
                  const active = isPlayCycleEnd && (alarm.cycleEndRepeats ?? 1) === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      disabled={!isPlayCycleEnd}
                      onClick={() => {
                        updateAlarm({ ...alarm, cycleEndRepeats: value as 1 | 2 | 3 });
                        previewCycleEndTone(
                          alarm.cycleEndTone,
                          alarm.volume,
                          value as 1 | 2 | 3,
                        );
                      }}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/30"
                          : "bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[color-mix(in_srgb,var(--ink)_60%,transparent)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function ModulosSettings() {
  const [adminModules, setAdminModules] = useState<{revisao: boolean, semana: boolean} | null>(null);
  const [revisaoAtivo, setRevisaoAtivo] = useState(true);
  const [semanaAtivo, setSemanaAtivo] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const { data, error } = await supabase.rpc("get_my_modules");
      let adminAllowed = { revisao: true, semana: true };
      if (!error && data) {
        adminAllowed = typeof data === "string" ? JSON.parse(data) : data;
      }
      setAdminModules(adminAllowed);
    })();
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const storedRev = localStorage.getItem("foco_modulo_revisao");
      if (storedRev !== null) {
        setRevisaoAtivo(storedRev !== "false");
      }
      const storedSem = localStorage.getItem("foco_modulo_semana");
      if (storedSem !== null) {
        setSemanaAtivo(storedSem !== "false");
      }
    }
    (async () => {
      try {
        const store = await import("@/lib/revisao/revisao-store");
        const p = await store.loadPerfil();
        if (p?.modulos_ativos?.revisao !== undefined) {
          setRevisaoAtivo(p.modulos_ativos.revisao);
          localStorage.setItem(
            "foco_modulo_revisao",
            String(p.modulos_ativos.revisao),
          );
        }
      } catch {
        // offline / guest
      }
    })();
  }, []);

  async function toggleRevisao(ativo: boolean) {
    setSalvando(true);
    setRevisaoAtivo(ativo);
    if (typeof window !== "undefined") {
      localStorage.setItem("foco_modulo_revisao", String(ativo));
      window.dispatchEvent(new Event("foco-modulo-changed"));
    }
    try {
      const store = await import("@/lib/revisao/revisao-store");
      await store.setModuloAtivo("revisao", ativo);
      setMensagem(
        ativo ? "Módulo Fixação ativado!" : "Módulo Fixação desativado.",
      );
    } catch {
      setMensagem("Salvo localmente neste aparelho.");
    } finally {
      setSalvando(false);
      setTimeout(() => setMensagem(null), 3000);
    }
  }

  function toggleSemana(ativo: boolean) {
    setSalvando(true);
    setSemanaAtivo(ativo);
    if (typeof window !== "undefined") {
      localStorage.setItem("foco_modulo_semana", String(ativo));
      window.dispatchEvent(new Event("foco-modulo-changed"));
    }
    setMensagem(ativo ? "Módulo Semana ativado!" : "Módulo Semana desativado.");
    setSalvando(false);
    setTimeout(() => setMensagem(null), 3000);
  }

  if (adminModules && !adminModules.revisao && !adminModules.semana) {
    return null; // Nada a exibir se ambos estiverem bloqueados pelo admin
  }

  return (
    <div className="space-y-4">
      {adminModules?.revisao !== false && (
        <section className="surface mt-4 p-4 md:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)]">
                <Sparkles size={20} />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-base font-semibold tracking-tight text-[var(--ink)] md:text-lg">
                    Fixação Ativa
                  </h2>
                  <span className="rounded-full bg-[var(--signal-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--signal)]">
                    Opcional
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[color-mix(in_srgb,var(--ink)_75%,transparent)] leading-relaxed max-w-xl">
                  Caderno de erros, flashcards com repetição espaçada, tutor IA e diagnóstico de retenção.
                </p>
              </div>
            </div>

            <label className="relative inline-flex cursor-pointer items-center shrink-0 self-end sm:self-center">
              <input
                type="checkbox"
                checked={revisaoAtivo}
                disabled={salvando}
                onChange={(e) => toggleRevisao(e.target.checked)}
                className="peer sr-only"
              />
              <div className="peer h-6 w-11 rounded-full bg-[var(--line)] after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:bg-[var(--signal)] peer-checked:after:translate-x-full peer-checked:after:border-white peer-focus:outline-none" />
            </label>
          </div>
        </section>
      )}

      {adminModules?.semana !== false && (
        <section className="surface mt-4 p-4 md:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--signal-soft)] text-[var(--signal)]">
                <Calendar size={20} />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-base font-semibold tracking-tight text-[var(--ink)] md:text-lg">
                    Planejamento Semanal
                  </h2>
                  <span className="rounded-full bg-[var(--signal-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--signal)]">
                    Opcional
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[color-mix(in_srgb,var(--ink)_75%,transparent)] leading-relaxed max-w-xl">
                  Grade de horários da semana e metas de horas. Desative se preferir um visual minimalista focado apenas no Hoje.
                </p>
              </div>
            </div>

            <label className="relative inline-flex cursor-pointer items-center shrink-0 self-end sm:self-center">
              <input
                type="checkbox"
                checked={semanaAtivo}
                disabled={salvando}
                onChange={(e) => toggleSemana(e.target.checked)}
                className="peer sr-only"
              />
              <div className="peer h-6 w-11 rounded-full bg-[var(--line)] after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:border after:border-gray-300 after:bg-white after:transition-all after:content-[''] peer-checked:bg-[var(--signal)] peer-checked:after:translate-x-full peer-checked:after:border-white peer-focus:outline-none" />
            </label>
          </div>
        </section>
      )}

      {mensagem && (
        <p className="mt-3 text-xs font-medium text-[var(--signal)] sm:text-sm">
          {mensagem}
        </p>
      )}
    </div>
  );
}
