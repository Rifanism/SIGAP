import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Lock, X } from "lucide-react";
import { api } from "../api";
import type { AuthUser } from "../types";

interface LoginModalProps {
  open: boolean;
  notice?: string | null;
  onClose: () => void;
  onSuccess: (user: AuthUser) => void;
}

const INPUT_CLASS =
  "h-9 w-full rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--ground)] px-2.5 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)]/65 transition-colors hover:border-[var(--control)] focus:border-[var(--text)] focus:bg-[var(--surface)] focus:outline-none";

export function LoginModal({ open, notice, onClose, onSuccess }: LoginModalProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const userInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setPassword("");
    setShowPass(false);
    const timer = setTimeout(() => userInputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.login(username.trim(), password);
      onSuccess(res.user);
      setUsername("");
      setPassword("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal login.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[2100] flex items-center justify-center bg-[#131416]/35 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-login-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[380px] rounded-[14px] border border-[var(--border)] bg-[var(--ground)] p-2">
        <div className="flex items-center justify-between px-3 pt-2 pb-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-[var(--accent)]">
              <Lock className="h-3.5 w-3.5" strokeWidth={1.9} />
            </span>
            <div>
              <h2 id="admin-login-title" className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--text)]">
                Login Admin
              </h2>
              <p className="text-[11.5px] text-[var(--muted)]">Masuk untuk mengelola data SIGAP</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog login"
            className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] text-[var(--muted)] transition-colors hover:bg-[var(--active)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          {(errorMsg || notice) && (
            <div
              className={`rounded-[8px] border px-3 py-2 text-[12px] ${
                errorMsg
                  ? "border-[var(--accent)]/25 bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[#1b6c80]/25 bg-[#1b6c80]/8 text-[#1b6c80]"
              }`}
            >
              {errorMsg || notice}
            </div>
          )}

          <div>
            <label htmlFor="login-username" className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">
              Username
            </label>
            <input
              ref={userInputRef}
              id="login-username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label htmlFor="login-password" className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">
              Password
            </label>
            <div className="relative">
              <input
                id="login-password"
                type={showPass ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password"
                className={`${INPUT_CLASS} pr-9`}
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? "Sembunyikan password" : "Lihat password"}
                className="absolute top-1/2 right-1.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--text)]"
              >
                {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-9 w-full items-center justify-center rounded-[var(--radius-control)] bg-[var(--accent)] px-3 text-[13px] font-medium text-white transition-[filter,transform] hover:brightness-95 active:scale-[0.99] disabled:opacity-55"
          >
            {submitting ? "Memverifikasi..." : "Masuk"}
          </button>
        </form>
      </div>
    </div>
  );
}
