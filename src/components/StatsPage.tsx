// Statistics page: numbers, per-kind breakdown, top-copied entries.

import { Star, Hash, Image as ImageIcon, Database, CalendarDays, CalendarRange } from "lucide-react";

import type { Stats } from "../api";
import { formatBytes, formatNum, kindLabel } from "../lib";
import { EmptyState } from "./ui";

export function StatsPage({ stats }: { stats: Stats | null }) {
  if (!stats) {
    return (
      <div className="content">
        <div className="spin" />
      </div>
    );
  }

  if (stats.total === 0) {
    return (
      <div className="content">
        <div className="content-head">
          <span className="content-title">Статистика</span>
        </div>
        <EmptyState
          title="Статистика появится после первых записей"
          hint="Скопируйте что-нибудь — и здесь появятся данные об использовании."
        />
      </div>
    );
  }

  const cards: Array<{ num: string; label: string; icon: typeof Hash }> = [
    { num: formatNum(stats.total), label: "Всего записей", icon: Hash },
    { num: formatNum(stats.copies_today), label: "Копирований за сегодня", icon: CalendarDays },
    { num: formatNum(stats.copies_week), label: "Копирований за неделю", icon: CalendarRange },
    { num: formatNum(stats.favorites), label: "В избранном", icon: Star },
    { num: formatNum(stats.images), label: "Изображений", icon: ImageIcon },
    { num: formatBytes(stats.storage_bytes), label: "Занято хранилище", icon: Database },
  ];

  const maxKind = Math.max(1, ...stats.by_kind.map(([, n]) => n));

  return (
    <div className="content">
      <div className="content-head">
        <span className="content-title">Статистика</span>
        <span className="content-sub">по локальным данным приложения</span>
      </div>

      <div className="stats-grid">
        {cards.map((c) => (
          <div key={c.label} className="stat-card">
            <div style={{ color: "var(--accent)", marginBottom: 8 }}>
              <c.icon size={16} />
            </div>
            <div className="stat-num">{c.num}</div>
            <div className="stat-label">{c.label}</div>
          </div>
        ))}
      </div>

      <div className="stat-card" style={{ marginBottom: 16 }}>
        <div className="content-title" style={{ fontSize: 14, marginBottom: 8 }}>
          Популярные категории
        </div>
        <div className="stat-rows">
          {stats.by_kind.map(([kind, n]) => (
            <div key={kind} className="stat-row">
              <span style={{ width: 120, flex: "none" }}>{kindLabel(kind)}</span>
              <div className="bar">
                <i style={{ width: `${(n / maxKind) * 100}%` }} />
              </div>
              <span style={{ width: 36, textAlign: "right", color: "var(--text-3)" }}>{n}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="stat-card">
        <div className="content-title" style={{ fontSize: 14, marginBottom: 8 }}>
          Самые часто копируемые
        </div>
        {stats.top_copied.length === 0 ? (
          <div className="empty-hint" style={{ padding: "8px 0" }}>
            Пока нет повторных копирований.
          </div>
        ) : (
          <div className="stat-rows">
            {stats.top_copied.map((e) => (
              <div key={e.id} className="stat-row" title={e.content ?? ""}>
                <span
                  style={{
                    flex: 1,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    fontFamily: e.kind === "code" ? "monospace" : "inherit",
                  }}
                >
                  {(e.content ?? "").split("\n")[0].slice(0, 90)}
                </span>
                <span style={{ color: "var(--accent-text)" }}>×{e.copy_count}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
