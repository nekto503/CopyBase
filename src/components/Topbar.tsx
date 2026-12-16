// Topbar: search (Ctrl+K), filter dropdown, sort dropdown, view toggle.

import { useEffect, useRef, useState } from "react";
import { Search, SlidersHorizontal, ArrowDownWideNarrow, LayoutGrid, List, ChevronDown, Check, CheckSquare, Star, Trash2, X } from "lucide-react";

import type { ViewMode } from "./TilesGrid";

export type SortMode = "new" | "old" | "alpha" | "size" | "usage";
export type DateFilter = "all" | "today" | "week";
export type SizeFilter = "all" | "small" | "medium" | "large";

export interface FilterState {
  kind: string; // "all" | kind group
  date: DateFilter;
  size: SizeFilter;
  onlyFavorites: boolean;
  frequent: boolean;
}

interface Props {
  query: string;
  onQuery: (q: string) => void;
  filters: FilterState;
  onFilters: (f: FilterState) => void;
  sort: SortMode;
  onSort: (s: SortMode) => void;
  mode: ViewMode;
  onMode: (m: ViewMode) => void;
  multiMode?: boolean;
  multiCount?: number;
  onEnterMulti?: () => void;
  onExitMulti?: () => void;
  onMultiDelete?: () => void;
  onMultiStar?: () => void;
}

const SORTS: Array<{ id: SortMode; label: string }> = [
  { id: "new", label: "По новизне" },
  { id: "old", label: "По старым записям" },
  { id: "alpha", label: "По алфавиту" },
  { id: "size", label: "По размеру" },
  { id: "usage", label: "По частоте использования" },
];

const DATES: Array<{ id: DateFilter; label: string }> = [
  { id: "all", label: "За всё время" },
  { id: "today", label: "Сегодня" },
  { id: "week", label: "За неделю" },
];

const SIZES: Array<{ id: SizeFilter; label: string }> = [
  { id: "all", label: "Любой размер" },
  { id: "small", label: "Малые (< 100 Б)" },
  { id: "medium", label: "Средние (100 Б – 1 КБ)" },
  { id: "large", label: "Большие (> 1 КБ)" },
];

function DropdownButton({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  return (
    <div className="dropdown-anchor" ref={ref}>
      <button
        className={`icon-btn ${open ? "on" : ""}`}
        title={label}
        onClick={() => setOpen((o) => !o)}
      >
        {icon}
      </button>
      {open && (
        <div className="dropdown">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function CheckRow({ on, children, onClick }: { on: boolean; children: React.ReactNode; onClick?: () => void }) {
  return (
    <button className={`dd-item ${on ? "on" : ""}`} onClick={onClick}>
      {children}
      <Check size={14} className="dd-check" />
    </button>
  );
}

export function Topbar({ query, onQuery, filters, onFilters, sort, onSort, mode, onMode, multiMode, multiCount, onEnterMulti, onExitMulti, onMultiDelete, onMultiStar }: Props) {
  const searchRef = useRef<HTMLInputElement>(null);

  // Ctrl+K focuses the search field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header className="topbar">
      <div className="search">
        <Search size={15} />
        <input
          ref={searchRef}
          value={query}
          placeholder="Поиск по истории…"
          onChange={(e) => onQuery(e.target.value)}
        />
        <kbd>Ctrl K</kbd>
      </div>

      <div className="topbar-actions">
        <DropdownButton icon={<SlidersHorizontal size={16} />} label="Фильтры">
          {(close) => (
            <>
              <div className="dropdown-title">Тип содержимого</div>
              <CheckRow on={filters.kind === "all"} onClick={close}>
                Все типы
              </CheckRow>
              <div className="dd-sep" />
              <div className="dropdown-title">Дата</div>
              {DATES.map((d) => (
                <button
                  key={d.id}
                  className={`dd-item ${filters.date === d.id ? "on" : ""}`}
                  onClick={() => {
                    onFilters({ ...filters, date: d.id });
                    close();
                  }}
                >
                  {d.label}
                  {filters.date === d.id && <Check size={14} className="dd-check" />}
                </button>
              ))}
              <div className="dd-sep" />
              <div className="dropdown-title">Размер записи</div>
              {SIZES.map((s) => (
                <button
                  key={s.id}
                  className={`dd-item ${filters.size === s.id ? "on" : ""}`}
                  onClick={() => {
                    onFilters({ ...filters, size: s.id });
                    close();
                  }}
                >
                  {s.label}
                  {filters.size === s.id && <Check size={14} className="dd-check" />}
                </button>
              ))}
              <div className="dd-sep" />
              <button
                className={`dd-item ${filters.onlyFavorites ? "on" : ""}`}
                onClick={() => onFilters({ ...filters, onlyFavorites: !filters.onlyFavorites })}
              >
                Только избранное
              </button>
              <button
                className={`dd-item ${filters.frequent ? "on" : ""}`}
                onClick={() => onFilters({ ...filters, frequent: !filters.frequent })}
              >
                Часто используемые
              </button>
            </>
          )}
        </DropdownButton>

        <DropdownButton icon={<ArrowDownWideNarrow size={16} />} label="Сортировка">
          {(close) =>
            SORTS.map((s) => (
              <button
                key={s.id}
                className={`dd-item ${sort === s.id ? "on" : ""}`}
                onClick={() => {
                  onSort(s.id);
                  close();
                }}
              >
                {s.label}
                {sort === s.id && <Check size={14} className="dd-check" />}
              </button>
            ))
          }
        </DropdownButton>

        {/* Multi-select: enter / mass actions */}
        {!multiMode ? (
          <button className="icon-btn" title="Выбрать несколько" onClick={onEnterMulti}>
            <CheckSquare size={16} />
          </button>
        ) : (
          <div className="multi-toolbar">
            <span className="multi-count">{multiCount ?? 0}</span>
            <button className="icon-btn" title="В избранное / убрать" onClick={onMultiStar}>
              <Star size={15} />
            </button>
            <button className="icon-btn danger" title="Удалить выбранное" onClick={onMultiDelete}>
              <Trash2 size={15} />
            </button>
            <button className="icon-btn" title="Отмена" onClick={onExitMulti}>
              <X size={15} />
            </button>
          </div>
        )}

        {/* View toggle: two icon-only buttons (no labels). */}
        <div className="view-toggle" role="group" aria-label="Вид списка">
          <button
            className={mode === "card" ? "on" : ""}
            title="Плитки"
            aria-pressed={mode === "card"}
            onClick={() => onMode("card")}
          >
            <LayoutGrid size={16} />
          </button>
          <button
            className={mode === "row" ? "on" : ""}
            title="Список"
            aria-pressed={mode === "row"}
            onClick={() => onMode("row")}
          >
            <List size={16} />
          </button>
        </div>
      </div>
    </header>
  );
}
