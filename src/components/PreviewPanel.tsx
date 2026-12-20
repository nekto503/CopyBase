// Right-side preview panel: full content, metadata, actions.

import { useEffect, useRef } from "react";
import { Copy, Star, Trash2, Pencil, X, ArrowUpRight, Ban } from "lucide-react";

import type { Entry } from "../api";
import { entryImageUrl } from "../api";
import { formatTime, formatBytes, kindLabel } from "../lib";

interface Props {
  entry: Entry | null;
  onCopy: (id: number) => void;
  onStar: (id: number, favorite: boolean) => void;
  onDelete: (id: number) => void;
  onEdit: (entry: Entry) => void;
  onClose: () => void;
  onExcludeSource?: (appExe: string) => void;
}

export function PreviewPanel({ entry, onCopy, onStar, onDelete, onEdit, onClose, onExcludeSource }: Props) {
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [entry?.id]);

  return (
    <aside className={`preview ${entry ? "open" : ""}`} aria-hidden={!entry}>
      <div className="preview-inner">
        <div className="preview-head">
          <div className="preview-kind">
            <span className="kind-dot" style={{ background: "var(--accent)" }} />
            {entry ? kindLabel(entry.kind) : ""}
          </div>
          <div className="preview-title">{entry?.title ?? entry?.content?.split("\n")[0] ?? ""}</div>
          <button className="icon-btn" title="Закрыть (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {entry && (
          <>
            <div className="preview-content" ref={bodyRef}>
              {entry.kind === "image" ? (
                <div className="preview-img-wrap">
                  {entryImageUrl(entry) ? (
                    <img className="preview-img" src={entryImageUrl(entry)} alt="Изображение" />
                  ) : (
                    <div className="empty-hint">Изображение недоступно</div>
                  )}
                </div>
              ) : entry.kind === "file" ? (
                <div className="preview-text">
                  {(entry.content ?? "")
                    .split("\n")
                    .filter((l) => l.trim().length > 0)
                    .map((p, i) => (
                      <div key={i} className="preview-file-line">{p.split(/[\\/]/).pop() || p}</div>
                    ))}
                </div>
              ) : (
                <div className={`preview-text ${entry.kind === "code" ? "code" : ""}`}>{entry.content}</div>
              )}

              <div className="preview-meta">
                <div>
                  <b>Скопировано:</b> {formatTime(entry.created_at)}
                </div>
                <div>
                  <b>Тип:</b> {kindLabel(entry.kind)}
                  {entry.manual ? " · ручная запись" : ""}
                </div>
                <div>
                  <b>Размер:</b> {formatBytes(entry.size)}
                </div>
                {entry.copy_count > 0 && (
                  <div>
                    <b>Повторных копирований:</b> {entry.copy_count}
                  </div>
                )}
                {entry.tags && (
                  <div>
                    <b>Теги:</b> {entry.tags}
                  </div>
                )}
                {entry.source_app && (
                  <div>
                    <b>Источник:</b> {entry.source_app.split(/[\\/]/).pop()}
                  </div>
                )}
              </div>
            </div>

            <div className="preview-actions">
              <button className="btn primary" onClick={() => onCopy(entry.id)}>
                <Copy size={15} /> Копировать
              </button>
              <button
                className="btn ghost"
                onClick={() => onStar(entry.id, entry.favorite)}
                title="В избранное"
              >
                <Star size={15} fill={entry.favorite ? "currentColor" : "none"} />
              </button>
              <button className="btn ghost" onClick={() => onEdit(entry)} title="Редактировать">
                <Pencil size={15} />
              </button>
              {entry.kind === "link" && entry.content && (
                <a className="btn ghost" href={entry.content} target="_blank" rel="noreferrer" title="Открыть">
                  <ArrowUpRight size={15} />
                </a>
              )}
              <button className="btn danger" onClick={() => onDelete(entry.id)} title="Удалить">
                <Trash2 size={15} />
              </button>
              {entry.source_app && onExcludeSource && (
                <button
                  className="btn ghost"
                  onClick={() => onExcludeSource(entry.source_app as string)}
                  title={`Не сохранять копии из ${entry.source_app.split(/[\\/]/).pop()}`}
                >
                  <Ban size={15} /> Исключить источник
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
