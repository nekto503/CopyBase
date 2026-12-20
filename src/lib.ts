// Shared helpers: kind metadata, formatting, search.

import type { Entry } from "./api";

export type Kind = "text" | "link" | "code" | "command" | "email" | "ip" | "image" | "file" | "color" | "other";

export interface KindMeta {
  label: string;
  chip: string;
  dot: string;
}

export const KIND_META: Record<string, KindMeta> = {
  text: { label: "Текст", chip: "Текст", dot: "#8a90a6" },
  link: { label: "Ссылка", chip: "Ссылки", dot: "#6f9df0" },
  code: { label: "Код", chip: "Код", dot: "#8b7af7" },
  command: { label: "Команда", chip: "Команды", dot: "#79c49a" },
  email: { label: "Email", chip: "Email", dot: "#d9a35b" },
  ip: { label: "IP-адрес", chip: "IP", dot: "#d9a35b" },
  image: { label: "Изображение", chip: "Изображения", dot: "#5cb98c" },
  file: { label: "Файлы", chip: "Файлы", dot: "#c9a94e" },
  color: { label: "Цвет", chip: "Цвета", dot: "#e5686a" },
  other: { label: "Другое", chip: "Другое", dot: "#6e7386" },
};

export function kindLabel(kind: string): string {
  return KIND_META[kind]?.label ?? "Текст";
}

export function kindChip(kind: string): string {
  return KIND_META[kind]?.chip ?? "Текст";
}

export function kindDot(kind: string): string {
  return KIND_META[kind]?.dot ?? "#8a90a6";
}

/** Grouping key for the category filter chips. */
export function kindGroup(kind: string): string {
  switch (kind) {
    case "link":
    case "code":
    case "command":
    case "email":
    case "ip":
    case "image":
    case "file":
    case "color":
    case "text":
      return kind;
    default:
      return "other";
  }
}

const KIND_GROUP_ORDER: Array<[string, string]> = [
  ["all", "Всё"],
  ["text", "Текст"],
  ["link", "Ссылки"],
  ["code", "Код"],
  ["command", "Команды"],
  ["image", "Изображения"],
  ["file", "Файлы"],
  ["email", "Email"],
  ["ip", "IP"],
  ["color", "Цвета"],
  ["other", "Другое"],
];

export function kindGroups(): Array<[string, string]> {
  return KIND_GROUP_ORDER;
}

/** Format unix seconds → "Сегодня, 20:13" / "12 дек, 20:13". */
export function formatTime(ts: number): string {
  const d = new Date(ts * 1000);
  const now = new Date();
  const hm = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `Сегодня, ${hm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return `Вчера, ${hm}`;
  }
  const day = d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  return `${day.replace(".", "")}, ${hm}`;
}

export function formatBytes(n: number): string {
  if (!n) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ"];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${v < 10 && u > 0 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}

export function formatNum(n: number): string {
  return n.toLocaleString("ru-RU");
}

/** Display text for a tile: first line or the link itself. */
export function entryDisplay(e: Entry): string {
  if (e.kind === "image") return "";
  return e.content ?? "";
}

export function entryTitle(e: Entry): string {
  if (e.title) return e.title;
  const c = e.content ?? "";
  if (!c) return kindLabel(e.kind);
  const first = c.split("\n").find((l) => l.trim().length > 0) ?? "";
  return first.slice(0, 80);
}

/** Case-insensitive full-text search across content / title / tags. */
export function matchesQuery(e: Entry, q: string): boolean {
  if (!q.trim()) return true;
  const needle = q.trim().toLowerCase();
  const hay = [e.content ?? "", e.title ?? "", e.tags ?? ""].join("\n").toLowerCase();
  return needle.split(/\s+/).every((word) => hay.includes(word));
}
