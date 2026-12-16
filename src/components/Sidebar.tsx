// Left navigation: Главная / Избранное / Статистика / Внешний вид / Настройки.

import { House, Star, ChartColumn, Settings, Layers, Palette, Github } from "lucide-react";

export type Page = "home" | "favorites" | "stats" | "appearance" | "settings";

interface Props {
  page: Page;
  onNavigate: (page: Page) => void;
  counts: { total: number; favorites: number };
  monitoring: boolean;
}

const REPO_URL = "https://github.com/nekto503/CopyBase";

const ITEMS: Array<{ id: Page; label: string; icon: typeof House }> = [
  { id: "home", label: "Главная", icon: House },
  { id: "favorites", label: "Избранное", icon: Star },
  { id: "stats", label: "Статистика", icon: ChartColumn },
  { id: "appearance", label: "Внешний вид", icon: Palette },
  { id: "settings", label: "Настройки", icon: Settings },
];

export function Sidebar({ page, onNavigate, counts, monitoring }: Props) {
  return (
    <nav className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <Layers size={16} />
        </div>
        <div>
          <span className="brand-name">CopyBase</span>
          <span className="brand-sub">история буфера обмена</span>
        </div>
      </div>

      {ITEMS.map((item) => (
        <button
          key={item.id}
          className={`nav-item ${page === item.id ? "active" : ""}`}
          onClick={() => onNavigate(item.id)}
        >
          <item.icon size={17} />
          {item.label}
          {item.id === "home" && counts.total > 0 && <span className="nav-badge">{counts.total}</span>}
          {item.id === "favorites" && counts.favorites > 0 && (
            <span className="nav-badge">{counts.favorites}</span>
          )}
        </button>
      ))}

      <div className="sidebar-spacer" />

      <a
        className="nav-item repo-link"
        href={REPO_URL}
        target="_blank"
        rel="noreferrer"
        title="CopyBase на GitHub"
      >
        <Github size={17} />
        GitHub
      </a>

      <div className={`monitor-pill ${monitoring ? "" : "paused"}`}>
        <span className="monitor-dot" />
        {monitoring ? "Мониторинг активен" : "Мониторинг приостановлен"}
      </div>
    </nav>
  );
}
