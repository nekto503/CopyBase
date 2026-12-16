// Appearance engine: themes, accents, radius, fonts, density, tile size,
// animations. Persists in localStorage (instant, no backend round-trip).

export type ThemeMode = "dark" | "light";
export type AccentId = "violet" | "blue" | "teal" | "green" | "amber" | "rose" | "custom";
export type FontId = "system" | "inter" | "segoe" | "serif" | "mono";
export type Density = "compact" | "cozy" | "comfortable";
export type AnimLevel = "full" | "reduced" | "off";
export type IconSetId = "line" | "thin" | "bold" | "duo";

export interface Appearance {
  mode: ThemeMode;
  accent: AccentId;
  customAccent: string; // hex, used when accent === "custom"
  radius: number; // px 0–20
  font: FontId;
  fontScale: number; // 0.85–1.2
  density: Density;
  tileMinWidth: number; // px 200–360 (card grid)
  animations: AnimLevel;
  animSpeed: number; // 0.5–2 multiplier: 0.5 = twice as fast, 2 = slow-motion
  windowBackground: "flat" | "aurora"; // subtle app backdrop
  iconSet: IconSetId;
}

export const DEFAULT_APPEARANCE: Appearance = {
  mode: "dark",
  accent: "violet",
  customAccent: "#8b7af7",
  radius: 12,
  font: "system",
  fontScale: 1,
  density: "cozy",
  tileMinWidth: 250,
  animations: "full",
  animSpeed: 1,
  windowBackground: "flat",
  iconSet: "line",
};

/** Icon sets are stroke-width variants of the same lucide glyphs: the pack
 *  stays consistent (every icon from the same family), but feels different. */
export const ICON_SETS: Record<IconSetId, { label: string; stroke: number }> = {
  line: { label: "Линейные", stroke: 2 },
  thin: { label: "Тонкие", stroke: 1.25 },
  bold: { label: "Сплошные", stroke: 2.75 },
  duo: { label: "Контурные+", stroke: 1.75 },
};

export function iconStroke(id: IconSetId): number {
  return ICON_SETS[id]?.stroke ?? 2;
}

export const ACCENTS: Record<Exclude<AccentId, "custom">, { label: string; hex: string }> = {
  violet: { label: "Фиолетовый", hex: "#8b7af7" },
  blue: { label: "Синий", hex: "#5b9df0" },
  teal: { label: "Бирюзовый", hex: "#4ec5c0" },
  green: { label: "Зелёный", hex: "#5cb98c" },
  amber: { label: "Янтарь", hex: "#d9a35b" },
  rose: { label: "Розовый", hex: "#e57ca4" },
};

export const FONTS: Record<FontId, { label: string; stack: string }> = {
  system: { label: "Системный", stack: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif' },
  inter: { label: "Inter", stack: '"Inter", "Segoe UI", system-ui, sans-serif' },
  segoe: { label: "Segoe UI", stack: '"Segoe UI", Tahoma, sans-serif' },
  serif: { label: "С засечками", stack: '"Georgia", "Times New Roman", serif' },
  mono: { label: "Моноширинный", stack: '"Cascadia Code", "JetBrains Mono", Consolas, monospace' },
};

const DENSITY_PAD: Record<Density, { side: number; gap: number; row: number }> = {
  compact: { side: 14, gap: 8, row: 56 },
  cozy: { side: 18, gap: 14, row: 64 },
  comfortable: { side: 24, gap: 20, row: 74 },
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function mix(hex1: string, hex2: string, t: number): string {
  const p = (h: string) => {
    const v = h.replace("#", "");
    return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
  };
  const a = p(hex1);
  const b = p(hex2);
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function withAlpha(hex: string, alpha: number): string {
  const v = hex.replace("#", "");
  const r = parseInt(v.slice(0, 2), 16);
  const g = parseInt(v.slice(2, 4), 16);
  const b = parseInt(v.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Dark/light palette derived from the accent color. */
function palette(app: Appearance) {
  const accent = app.accent === "custom" ? normalizeHex(app.customAccent) || "#8b7af7" : ACCENTS[app.accent].hex;
  const dark = app.mode === "dark";

  const bg = dark ? "#141519" : "#f2f3f7";
  const bgPanel = dark ? "#171920" : "#f7f8fa";
  const bgElev = dark ? "#1a1c22" : "#ffffff";
  const surface = dark ? "#1e2129" : "#ffffff";
  const surface2 = dark ? "#23262f" : "#e9ebf1";
  const surfaceHover = dark ? "#272b35" : "#eef0f5";
  const border = dark ? "#2b2f3a" : "#d6d9e2";
  const borderSoft = dark ? "#242832" : "#e0e3ea";
  const text = dark ? "#eceef4" : "#1d2027";
  const text2 = dark ? "#a7abbf" : "#5a5f6e";
  const text3 = dark ? "#6e7386" : "#8b90a0";

  return {
    accent,
    accentText: dark ? mix(accent, "#ffffff", 0.18) : mix(accent, "#000000", 0.35),
    accentSoft: withAlpha(accent, dark ? 0.14 : 0.12),
    accentLine: withAlpha(accent, dark ? 0.35 : 0.45),
    bg,
    bgPanel,
    bgElev,
    surface,
    surface2,
    surfaceHover,
    border,
    borderSoft,
    text,
    text2,
    text3,
    danger: dark ? "#e5686a" : "#c94e50",
    dangerSoft: dark ? "rgba(229,104,106,0.12)" : "rgba(201,78,80,0.10)",
    ok: dark ? "#5cb98c" : "#3d9468",
    star: dark ? "#e8c35a" : "#c99a20",
    shadowCard: dark ? "0 1px 2px rgba(0,0,0,0.35)" : "0 1px 2px rgba(20,22,30,0.08)",
    shadowPop: dark ? "0 12px 32px rgba(0,0,0,0.45)" : "0 12px 32px rgba(20,22,30,0.16)",
  };
}

function normalizeHex(s: string): string | null {
  const t = s.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(t)) return t.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(t)) {
    return "#" + t.slice(1).split("").map((c) => c + c).join("").toLowerCase();
  }
  return null;
}

/** Apply the appearance to :root as CSS custom properties. */
export function applyAppearance(app: Appearance) {
  const p = palette(app);
  const root = document.documentElement;
  const set = (k: string, v: string) => root.style.setProperty(k, v);

  set("--accent", p.accent);
  set("--accent-soft", p.accentSoft);
  set("--accent-line", p.accentLine);
  set("--accent-text", p.accentText);
  set("--bg", p.bg);
  set("--bg-panel", p.bgPanel);
  set("--bg-elev", p.bgElev);
  set("--surface", p.surface);
  set("--surface-2", p.surface2);
  set("--surface-hover", p.surfaceHover);
  set("--border", p.border);
  set("--border-soft", p.borderSoft);
  set("--text", p.text);
  set("--text-2", p.text2);
  set("--text-3", p.text3);
  set("--danger", p.danger);
  set("--danger-soft", p.dangerSoft);
  set("--ok", p.ok);
  set("--star", p.star);
  set("--shadow-card", p.shadowCard);
  set("--shadow-pop", p.shadowPop);

  set("--radius", `${app.radius}px`);
  set("--radius-sm", `${Math.max(4, Math.round(app.radius * 0.67))}px`);
  set("--radius-lg", `${Math.round(app.radius * 1.33)}px`);

  set("--font-ui", FONTS[app.font].stack);
  set("--font-scale", String(app.fontScale));

  const d = DENSITY_PAD[app.density];
  set("--pad-side", `${d.side}px`);
  set("--grid-gap", `${d.gap}px`);
  set("--row-h", `${d.row}px`);
  set("--tile-min", `${app.tileMinWidth}px`);

  // Animations: levels gate FLIP duration and micro-transitions; animSpeed is
  // the SPEED multiplier: 0.5× = slow-motion, 2× = twice as fast (duration is
  // divided by it — the slider's right side = faster, as users expect).
  const speed = clamp(app.animSpeed, 0.5, 2);
  const flipDur = Math.round((app.animations === "full" ? 420 : app.animations === "reduced" ? 200 : 0) / speed);
  const fastDur = Math.round((app.animations === "off" ? 0 : 140) / speed);
  set("--anim-flip", `${flipDur}ms cubic-bezier(0.22, 0.68, 0, 1)`);
  set("--anim-fast", `${fastDur}ms cubic-bezier(0.32, 0.72, 0, 1)`);
  set("--anim-enabled", app.animations === "off" ? "0" : "1");

  // Icon set: stroke width shared by every icon in the app.
  set("--icon-stroke", String(iconStroke(app.iconSet)));

  // Window background style.
  document.body.dataset.bgstyle = app.windowBackground;

  document.body.style.fontFamily = FONTS[app.font].stack;
  document.body.style.fontSize = `${Math.round(14 * app.fontScale)}px`;
  document.body.style.background = app.windowBackground === "aurora" ? buildAurora(p.accent, app.mode) : p.bg;

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute("content", app.mode);
}

function buildAurora(accent: string, mode: ThemeMode): string {
  const a = withAlpha(accent, mode === "dark" ? 0.1 : 0.14);
  const base = mode === "dark" ? "#141519" : "#f2f3f7";
  return `radial-gradient(1100px 500px at 12% -10%, ${a}, transparent 60%), radial-gradient(900px 420px at 88% -16%, ${a}, transparent 55%), ${base}`;
}

export function loadAppearance(): Appearance {
  try {
    const raw = localStorage.getItem("bufer.appearance");
    if (raw) return { ...DEFAULT_APPEARANCE, ...(JSON.parse(raw) as Partial<Appearance>) };
  } catch {
    /* fallthrough */
  }
  return DEFAULT_APPEARANCE;
}

export function saveAppearance(app: Appearance) {
  localStorage.setItem("bufer.appearance", JSON.stringify(app));
}
