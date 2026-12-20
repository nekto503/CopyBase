// The morphing tile: one DOM element that is laid out as a card or a row,
// animated by the FLIP technique implemented in TilesGrid.

import { memo, useMemo } from "react";
import { Copy, Star, Trash2, ArrowUpRight, FileText, Link2, Code2, Terminal, Image, AtSign, Globe, Palette, Box, Folder } from "lucide-react";

import type { Entry } from "../api";
import { entryImageUrl } from "../api";
import { formatTime, kindLabel, kindDot } from "../lib";
import { iconStroke, loadAppearance } from "../theme";

const ICONS: Record<string, typeof FileText> = {
  text: FileText,
  link: Link2,
  code: Code2,
  command: Terminal,
  email: AtSign,
  ip: Globe,
  image: Image,
  file: Folder,
  color: Palette,
  other: Box,
};

function hostOf(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
}

/** Stroke width from the active icon set. The value is a CSS custom
 *  property already applied to :root by theme.ts — read it once here and
 *  cache it. This used to call getComputedStyle + localStorage on EVERY
 *  tile render, which for hundreds of rows was pure layout/IO churn. */
let cachedStroke = -1;
function tileStroke(): number {
  if (cachedStroke > 0) return cachedStroke;
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--icon-stroke");
  const v = parseFloat(raw);
  if (!Number.isNaN(v) && v > 0) {
    cachedStroke = v;
    return v;
  }
  return iconStroke(loadAppearance().iconSet);
}

/** Reset the cache when the icon set/appearance changes (theme.ts listeners
 *  can call this; harmless if unused). Export for appearance hooks. */
export function resetTileStrokeCache() {
  cachedStroke = -1;
}

export interface TileProps {
  entry: Entry;
  mode: "card" | "row";
  selected: boolean;
  multiMode?: boolean;
  isMultiSelected?: boolean;
  onToggleMulti?: (id: number) => void;
  onOpen: (id: number) => void;
  onCopy: (id: number) => void;
  onStar: (id: number, favorite: boolean) => void;
  onDelete: (id: number) => void;
}

function TileInner({ entry, mode, selected, multiMode, isMultiSelected, onToggleMulti, onOpen, onCopy, onStar, onDelete }: TileProps) {
  const Icon = ICONS[entry.kind] ?? FileText;
  const isCode = entry.kind === "code";
  const isImage = entry.kind === "image";
  const isFile = entry.kind === "file";
  // Use useMemo so a repeated render of the same entry (e.g. after a star
  // toggle) does not re-parse the URL / build the asset URL.
  const imageUrl = useMemo(() => (isImage ? entryImageUrl(entry) : undefined), [isImage, entry]);
  const displayHost = useMemo(() => {
    if (entry.kind === "link" && entry.content && !entry.title) return hostOf(entry.content);
    return null;
  }, [entry]);
  const fileLines = useMemo(
    () => (isFile ? (entry.content ?? "").split("\n").filter((l) => l.trim().length > 0) : []),
    [isFile, entry.content]
  );
  const fileSummary = useMemo(() => {
    if (!isFile) return null;
    const first = fileLines[0] ?? "";
    const name = first.split(/[\\/]/).pop() || first;
    return fileLines.length > 1 ? `${name}  +${fileLines.length - 1}` : name;
  }, [isFile, fileLines]);
  const sw = tileStroke();

  return (
    <div
      className={`tile ${selected ? "selected" : ""} ${
        multiMode && isMultiSelected ? "multi-selected" : ""
      }`}
      data-flip-id={entry.id}
      onClick={(ev) => {
        if ((ev.target as HTMLElement).closest("[data-no-open]")) return;
        if (multiMode) {
          ev.stopPropagation();
          onToggleMulti?.(entry.id);
          return;
        }
        onOpen(entry.id);
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(ev) => {
        if (multiMode) {
          if (ev.key === " ") {
            ev.preventDefault();
            onToggleMulti?.(entry.id);
          }
          return;
        }
        if (ev.key === "Enter") onOpen(entry.id);
        if (ev.key === "c" || ev.key === "с") onCopy(entry.id);
      }}
    >
      {multiMode && (
        <div className={`tile-check ${isMultiSelected ? "on" : ""}`} aria-hidden>
          {isMultiSelected ? "✓" : ""}
        </div>
      )}
      <div className={`tile-mode ${mode}`}>
        <div className="tile-ico" style={{ color: kindDot(entry.kind) }}>
          <Icon size={mode === "card" ? 13 : 19} strokeWidth={sw} />
          {mode === "card" && <span>{kindLabel(entry.kind)}</span>}
        </div>

        <div className="tile-body">
          {entry.title ? (
            <div className="tile-title" title={entry.title}>{entry.title}</div>
          ) : entry.kind === "link" && entry.content ? (
            <div className="tile-title" title={entry.content}>{hostOf(entry.content)}</div>
          ) : null}
          {isImage ? (
            imageUrl ? (
              <img className="tile-img" src={imageUrl} alt="" data-no-open loading="lazy" />
            ) : (
              <div className="tile-text" style={{ color: "var(--text-3)" }}>Изображение</div>
            )
          ) : isFile ? (
            <div className="tile-text">
              {fileLines.length > 0 ? (
                fileLines.slice(0, 3).map((p, i) => (
                  <div key={i} className="tile-file-line" title={p}>
                    {p.split(/[\\/]/).pop() || p}
                  </div>
                ))
              ) : (
                fileSummary
              )}
              {fileLines.length > 3 && (
                <div className="tile-file-more">+ ещё {fileLines.length - 3}</div>
              )}
            </div>
          ) : (
            <div className={`tile-text ${isCode ? "code" : ""}`}>{entry.content ?? ""}</div>
          )}
        </div>

        <div className="tile-foot">
          <span className="tile-time">{formatTime(entry.created_at)}</span>
          <div className="tile-actions">
            <button
              className={`tact star ${entry.favorite ? "on" : ""}`}
              title="В избранное"
              data-no-open
              onClick={(ev) => {
                ev.stopPropagation();
                onStar(entry.id, entry.favorite);
              }}
            >
              <Star size={15} fill={entry.favorite ? "currentColor" : "none"} />
            </button>
            {entry.kind === "link" && (
              <a
                className="tact"
                title="Открыть ссылку"
                data-no-open
                href={entry.content ?? "#"}
                target="_blank"
                rel="noreferrer"
                onClick={(ev) => ev.stopPropagation()}
              >
                <ArrowUpRight size={15} />
              </a>
            )}
            <button
              className="tact"
              title="Копировать"
              data-no-open
              onClick={(ev) => {
                ev.stopPropagation();
                onCopy(entry.id);
              }}
            >
              <Copy size={15} />
            </button>
            <button
              className="tact del"
              title="Удалить"
              data-no-open
              onClick={(ev) => {
                ev.stopPropagation();
                onDelete(entry.id);
              }}
            >
              <Trash2 size={15} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export const Tile = memo(TileInner);
