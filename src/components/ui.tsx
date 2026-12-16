// Small shared UI pieces: toasts, toggles, context menus, empty states.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle, XCircle, Inbox } from "lucide-react";

// ---------- Toasts ----------

export interface ToastMsg {
  id: number;
  text: string;
  kind: "ok" | "warn" | "err";
}

export function Toasts({ items }: { items: ToastMsg[] }) {
  return (
    <div className="toasts">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === "ok" && <CheckCircle2 size={16} />}
          {t.kind === "warn" && <AlertTriangle size={16} />}
          {t.kind === "err" && <XCircle size={16} />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

export function useToasts() {
  const [items, setItems] = useState<ToastMsg[]>([]);
  const push = (text: string, kind: ToastMsg["kind"] = "ok") => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-3), { id, text, kind }]);
    setTimeout(() => setItems((xs) => xs.filter((t) => t.id !== id)), 2600);
  };
  return { items, push };
}

// ---------- Toggle ----------

export function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`switch ${on ? "on" : ""}`}
      onClick={() => onChange(!on)}
    />
  );
}

// ---------- Context menu ----------

export interface CtxItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  onClick: () => void;
}

export function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: CtxItem[];
  onClose: () => void;
}) {
  // Clicking a menu item must NOT bubble to the window listener that closes
  // the menu: previously a click on "Копировать в группу…" would re-open the
  // menu (setCtxMenu) and the same event then reached this window listener,
  // closing it instantly — the menu appeared to blink/disappear.
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOnClick = (e: MouseEvent) => {
      if (ref.current && ref.current.contains(e.target as Node)) return;
      onClose();
    };
    const close = () => onClose();
    window.addEventListener("click", closeOnClick);
    window.addEventListener("contextmenu", closeOnClick);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("click", closeOnClick);
      window.removeEventListener("contextmenu", closeOnClick);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);

  const style = {
    left: Math.min(x, window.innerWidth - 210),
    top: Math.min(y, window.innerHeight - items.length * 34 - 16),
  };

  return (
    <div className="ctx" ref={ref} style={style} onClick={(e) => e.stopPropagation()}>
      {items.map((item) => (
        <button
          key={item.label}
          className="dd-item"
          style={item.danger ? { color: "var(--danger)" } : undefined}
          onClick={(e) => {
            e.stopPropagation();
            item.onClick();
            onClose();
          }}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Empty state ----------

export function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="empty">
      <div className="empty-art">
        <Inbox size={26} />
      </div>
      <div className="empty-title">{title}</div>
      <div className="empty-hint">{hint}</div>
    </div>
  );
}

// ---------- Confirm dialog ----------

export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
      if (e.key === "Enter") onConfirm();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, onConfirm]);

  return (
    <div className="modal-veil" onClick={onCancel}>
      <div className="modal" style={{ width: "min(420px, 92vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
        </div>
        <p style={{ margin: "0 0 16px", color: "var(--text-2)", fontSize: 13.5 }}>{text}</p>
        <div className="modal-actions">
          <button className="btn ghost" onClick={onCancel}>
            Отмена
          </button>
          <button className={`btn ${danger ? "danger" : "primary"}`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
