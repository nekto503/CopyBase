// Modal for creating / editing entries (manual notes, snippets, links, commands).

import { useEffect, useState } from "react";

import type { Entry } from "../api";

const KINDS: Array<[string, string]> = [
  ["text", "Текстовая заметка"],
  ["code", "Сниппет (код)"],
  ["link", "Ссылка"],
  ["command", "Команда"],
  ["other", "Пользовательская запись"],
];

interface Props {
  editing: Entry | null; // null → creation
  initialKind?: string;
  onSave: (data: { kind: string; title: string; content: string; tags: string; note: string }) => void;
  onCancel: () => void;
}

export function EntryModal({ editing, initialKind = "text", onSave, onCancel }: Props) {
  const [kind, setKind] = useState(initialKind);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [tags, setTags] = useState("");

  useEffect(() => {
    if (editing) {
      setKind(editing.kind);
      setTitle(editing.title ?? "");
      setContent(editing.content ?? "");
      setTags(editing.tags ?? "");
    } else {
      setKind(initialKind);
      setTitle("");
      setContent("");
      setTags("");
    }
  }, [editing, initialKind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const isEdit = Boolean(editing);
  const save = () => {
    if (!content.trim() && kind !== "image") return;
    onSave({
      kind,
      title: title.trim(),
      content,
      tags: tags.trim(),
      note: editing?.note ?? "",
    });
  };

  return (
    <div className="modal-veil" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{isEdit ? "Редактирование записи" : "Новая запись"}</h3>
        </div>

        <div className="field">
          <label>Тип</label>
          <div className="seg">
            {KINDS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={kind === id ? "on" : ""}
                onClick={() => setKind(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>Название</label>
          <input
            type="text"
            value={title}
            placeholder="Например: react useState пример"
            onChange={(e) => setTitle(e.target.value)}
            autoFocus={!isEdit}
          />
        </div>

        <div className="field">
          <label>Содержимое</label>
          <textarea
            className={kind === "code" ? "code" : ""}
            value={content}
            placeholder={kind === "code" ? "const app = () => …" : "Введите текст…"}
            onChange={(e) => setContent(e.target.value)}
          />
        </div>

        <div className="field">
          <label>Теги</label>
          <input
            type="text"
            value={tags}
            placeholder="работа, шаблон (через запятую)"
            onChange={(e) => setTags(e.target.value)}
          />
          <div className="hint">Теги упрощают поиск и группировку.</div>
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onCancel}>
            Отмена
          </button>
          <button className="btn primary" onClick={save} disabled={!content.trim()}>
            Сохранить
          </button>
        </div>
      </div>
    </div>
  );
}
