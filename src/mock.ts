// Dev-only mock of the Tauri IPC layer so the UI can be previewed in a browser.
// Imported by main.tsx only when window.__TAURI_INTERNALS__ is absent.

import type { Entry, Group, AppSettings, Stats } from "./api";

const now = Math.floor(Date.now() / 1000);

const mk = (i: number, kind: string, content: string | null, extra: Partial<Entry> = {}): Entry => ({
  id: i,
  kind,
  content,
  image_path: null,
  image_w: null,
  image_h: null,
  created_at: now - i * 137,
  favorite: false,
  in_history: true,
  title: null,
  note: null,
  tags: null,
  copy_count: 0,
  size: (content?.length ?? 0) as number,
  source_app: null,
  manual: false,
  ...extra,
});

export const MOCK_ENTRIES: Entry[] = [
  mk(1, "text", "Привет, как дела?\nХорошо, спасибо!\nА у тебя как настроение сегодня?", { copy_count: 3 }),
  mk(15, "file", "C:\\Users\\User\\Documents\\Отчёт за квартал.pdf\nC:\\Users\\User\\Documents\\Договор.pdf\nC:\\Users\\User\\Pictures\\Схема.png", { created_at: now - 90, copy_count: 1 }),
  mk(2, "link", "https://github.com/nekto503"),
  mk(3, "code", "const app = () => {\n    return <div />;\n};", { copy_count: 7 }),
  mk(4, "command", "npm run dev"),
  mk(5, "text", "Встреча в 15:00 в переговорной Б, взять с собой ноутбук и отчёт за прошлую неделю.", { favorite: true }),
  mk(6, "email", " nekto503@example.com ".trim()),
  mk(7, "text", "Расчётный счёт: 40817810XXXXX\nПроверить статус перевода до пятницы, связаться с банком если будут вопросы по документам.", { copy_count: 2 }),
  mk(8, "ip", "192.168.1.42"),
  mk(9, "command", "git status", { copy_count: 4 }),
  mk(10, "text", "Идея приложения: плиточная библиотека буфера обмена с группировкой избранного и статистикой использования, всё локально.", { favorite: true, title: "Идея приложения" }),
  mk(11, "text", "Длинная заметка для проверки обрезки текста в плитке. ".repeat(14)),
  mk(12, "code", ".container {\n    display: flex;\n    flex-direction: column;\n    gap: 12px;\n}"),
  mk(13, "color", "#8B7AF7"),
  mk(14, "text", "Пароль от Wi-Fi в офисе: проверить в 1Password"),
];

export const MOCK_GROUPS: Group[] = [
  { id: 1, parent_id: null, name: "Команды", position: 1 },
  { id: 2, parent_id: null, name: "Скрипты", position: 2 },
  { id: 3, parent_id: 2, name: "React", position: 3 },
  { id: 4, parent_id: null, name: "Промты", position: 4 },
];

export const MOCK_SETTINGS: AppSettings = {
  history_limit: 100,
  storage_dir: null,
  autostart: true,
  start_in_tray: true,
  monitoring: true,
  hotkey_show: "Ctrl+Shift+B",
  hotkey_search: "Ctrl+K",
  auto_clean_days: null,
  exclude_sensitive: false,
  exclude_onetime: true,
  exclude_password: true,
  excluded_apps: null,
};

export const MOCK_STATS: Stats = {
  total: 14,
  favorites: 2,
  images: 0,
  copies_today: 5,
  copies_week: 11,
  storage_bytes: 245760,
  by_kind: [
    ["text", 7],
    ["command", 2],
    ["code", 2],
    ["link", 1],
    ["email", 1],
    ["ip", 1],
    ["color", 1],
    ["file", 1],
  ],
  top_copied: [
    { ...mk(3, "code", "const app = () => {\n    return <div />;\n};"), copy_count: 7 },
    { ...mk(9, "command", "git status"), copy_count: 4 },
    { ...mk(1, "text", "Привет, как дела?"), copy_count: 3 },
  ],
};

/** Simulated image entry using a generated canvas PNG (dev only). */
export function mockImageEntry(): Entry {
  const id = 99;
  return {
    ...mk(id, "image", null),
    image_path: mockPngDataUrl(),
    image_w: 320,
    image_h: 200,
    size: 4200,
  };
}

function mockPngDataUrl(): string {
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = 200;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 320, 200);
  g.addColorStop(0, "#2b2f3a");
  g.addColorStop(1, "#46356b");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 320, 200);
  ctx.fillStyle = "#8b7af7";
  ctx.beginPath();
  ctx.arc(160, 100, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#eceef4";
  ctx.font = "bold 20px sans-serif";
  ctx.fillText("CopyBase", 108, 108);
  return c.toDataURL("image/png");
}
