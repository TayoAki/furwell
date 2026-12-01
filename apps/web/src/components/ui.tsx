"use client";
import clsx from "clsx";
import { X } from "lucide-react";
import { useEffect } from "react";

export function Button({ variant = "primary", size = "md", className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost"; size?: "sm" | "md" }) {
  return (
    <button
      {...p}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
        size === "md" ? "h-10 px-5 text-sm" : "h-8 px-3 text-[13px]",
        variant === "primary" && "bg-ink text-white hover:bg-black",
        variant === "secondary" && "border border-line bg-white hover:bg-tint",
        variant === "danger" && "bg-danger text-white hover:opacity-90",
        variant === "ghost" && "hover:bg-tint",
        className,
      )}
    />
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-semibold">{label}</span>
      {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
      {error && <span className="mt-1 block text-xs text-danger">{error}</span>}
    </label>
  );
}

const inputCls = "h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm outline-none focus:border-ink focus:ring-1 focus:ring-ink";
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={clsx(inputCls, p.className)} />;
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={clsx(inputCls, p.className)} />;
export const Textarea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={clsx(inputCls, "h-24 py-2", p.className)} />;

export const Card = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div {...p} className={clsx("rounded-xl border border-line bg-white", className)} />;

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "success" | "warning" | "danger" | "dark"; children: React.ReactNode }) {
  return (
    <span className={clsx("inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold",
      tone === "neutral" && "bg-tint text-ink", tone === "success" && "bg-success-tint text-success", tone === "warning" && "bg-warning-tint text-warning", tone === "danger" && "bg-danger-tint text-danger", tone === "dark" && "bg-ink text-white")}>
      {children}
    </span>
  );
}

export const statusTone = (s: string) => (s === "completed" ? "success" : s === "cancelled" || s === "no_show" || s === "skipped" ? "danger" : s === "requested" ? "warning" : s === "in_progress" || s === "checked_in" ? "dark" : "neutral") as "neutral";

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:items-center" onMouseDown={onClose}>
      <div role="dialog" aria-modal aria-label={title} className={clsx("w-full rounded-2xl bg-white p-6 shadow-xl", wide ? "max-w-2xl" : "max-w-md")} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="grid size-9 place-items-center rounded-full hover:bg-tint"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const PageHeader = ({ title, sub, actions }: { title: string; sub?: string; actions?: React.ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 className="font-display text-2xl font-bold">{title}</h1>
      {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
    </div>
    <div className="flex gap-2">{actions}</div>
  </div>
);

export const ErrorText = ({ error }: { error: string | null }) => (error ? <p role="alert" className="rounded-lg bg-danger-tint px-3 py-2 text-sm text-danger">{error}</p> : null);
export const Empty = ({ children }: { children: React.ReactNode }) => <div className="rounded-xl border border-dashed border-line-strong bg-white p-10 text-center text-sm text-muted">{children}</div>;
