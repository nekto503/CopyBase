// Appearance page: full visual customization with a live preview strip.
// Settings persist via theme.ts (localStorage) and apply instantly.

import {
  ACCENTS,
  FONTS,
  ICON_SETS,
  DEFAULT_APPEARANCE,
  type Appearance,
  type AccentId,
  type FontId,
  type ThemeMode,
  type Density,
  type AnimLevel,
  type IconSetId,
} from "../theme";
import { Switch } from "./ui";
import { Star, Trash2, Copy, Plus } from "lucide-react";

interface Props {
  appearance: Appearance;
  onChange: (patch: Partial<Appearance>) => void;
}

export function AppearancePage({ appearance, onChange }: Props) {
  const set = <K extends keyof Appearance>(key: K, value: Appearance[K]) =>
    onChange({ [key]: value } as Partial<Appearance>);

  return (
    <div className="content appearance-page">
      <div className="content-head">
        <span className="content-title">Внешний вид</span>
        <span className="content-sub">применяется мгновенно и сохраняется</span>
      </div>

      {/* Theme */}
      <div className="set-section">
        <div className="set-section-title">Тема</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Режим</div>
            <div className="set-desc">Тёмная или светлая палитра интерфейса.</div>
          </div>
          <div className="seg">
            <button
              className={appearance.mode === "dark" ? "on" : ""}
              onClick={() => set("mode", "dark" as ThemeMode)}
            >
              Тёмная
            </button>
            <button
              className={appearance.mode === "light" ? "on" : ""}
              onClick={() => set("mode", "light" as ThemeMode)}
            >
              Светлая
            </button>
          </div>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Фон окна</div>
            <div className="set-desc">Однотонный фон или мягкие цветовые пятна «аврора».</div>
          </div>
          <div className="seg">
            <button
              className={appearance.windowBackground === "flat" ? "on" : ""}
              onClick={() => set("windowBackground", "flat")}
            >
              Однотонный
            </button>
            <button
              className={appearance.windowBackground === "aurora" ? "on" : ""}
              onClick={() => set("windowBackground", "aurora")}
            >
              Аврора
            </button>
          </div>
        </div>
      </div>

      {/* Accent */}
      <div className="set-section">
        <div className="set-section-title">Акцентный цвет</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Цвет</div>
            <div className="set-desc">Кнопки, активные элементы, выделение.</div>
            <div className="swatch-row" style={{ marginTop: 10 }}>
              {(Object.keys(ACCENTS) as Array<Exclude<AccentId, "custom">>).map((id) => (
                <button
                  key={id}
                  className={`swatch ${appearance.accent === id ? "on" : ""}`}
                  title={ACCENTS[id].label}
                  style={{ background: ACCENTS[id].hex }}
                  onClick={() => set("accent", id as AccentId)}
                />
              ))}
              <button
                className={`swatch custom ${appearance.accent === "custom" ? "on" : ""}`}
                title="Свой цвет"
                onClick={() => set("accent", "custom")}
              />
              {appearance.accent === "custom" && (
                <input
                  type="color"
                  value={appearance.customAccent}
                  onChange={(e) => set("customAccent", e.target.value)}
                />
              )}
            </div>
          </div>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Свой цвет (HEX)</div>
            <div className="set-desc">Например #8b7af7. Работает вместе с выбором «Свой».</div>
          </div>
          <input
            type="text"
            value={appearance.customAccent}
            placeholder="#8b7af7"
            onChange={(e) => set("customAccent", e.target.value)}
            style={{ width: 110 }}
          />
        </div>
      </div>

      {/* Shape */}
      <div className="set-section">
        <div className="set-section-title">Форма и размер</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Скругление углов</div>
            <div className="set-desc">Радиус плиток, кнопок и панелей.</div>
          </div>
          <div className="range-row">
            <input
              type="range"
              min={0}
              max={20}
              step={1}
              value={appearance.radius}
              onChange={(e) => set("radius", Number(e.target.value))}
            />
            <span className="set-desc">{appearance.radius} px</span>
          </div>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Размер плиток</div>
            <div className="set-desc">Минимальная ширина карточки в сетке.</div>
          </div>
          <div className="range-row">
            <input
              type="range"
              min={200}
              max={360}
              step={10}
              value={appearance.tileMinWidth}
              onChange={(e) => set("tileMinWidth", Number(e.target.value))}
            />
            <span className="set-desc">{appearance.tileMinWidth} px</span>
          </div>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Плотность интерфейса</div>
            <div className="set-desc">Отступы и интервалы между плитками.</div>
          </div>
          <div className="seg">
            {(
              [
                ["compact", "Компактно"],
                ["cozy", "Средне"],
                ["comfortable", "Свободно"],
              ] as Array<[Density, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                className={appearance.density === id ? "on" : ""}
                onClick={() => set("density", id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Typography */}
      <div className="set-section">
        <div className="set-section-title">Шрифты</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Шрифт интерфейса</div>
            <div className="set-desc">Применяется ко всем надписям приложения.</div>
          </div>
          <select value={appearance.font} onChange={(e) => set("font", e.target.value as FontId)}>
            {(Object.keys(FONTS) as FontId[]).map((id) => (
              <option key={id} value={id}>
                {FONTS[id].label}
              </option>
            ))}
          </select>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Размер текста</div>
            <div className="set-desc">Масштаб текста всего интерфейса (85–120%).</div>
          </div>
          <div className="range-row">
            <input
              type="range"
              min={0.85}
              max={1.2}
              step={0.05}
              value={appearance.fontScale}
              onChange={(e) => set("fontScale", Number(e.target.value))}
            />
            <span className="set-desc">{Math.round(appearance.fontScale * 100)}%</span>
          </div>
        </div>
      </div>

      {/* Animations */}
      <div className="set-section">
        <div className="set-section-title">Анимации</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Уровень</div>
            <div className="set-desc">
              Морфинг плиток и микро-переходы. «Полные» — эффектное разъезжание сетки.
            </div>
          </div>
          <div className="seg">
            {(
              [
                ["full", "Полные"],
                ["reduced", "Умеренные"],
                ["off", "Выключить"],
              ] as Array<[AnimLevel, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                className={appearance.animations === id ? "on" : ""}
                onClick={() => set("animations", id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Скорость анимаций</div>
            <div className="set-desc">
              Регулирует длительность всех анимаций переходов (морфинг сетки, списки, панели).
            </div>
          </div>
          <div className="range-row">
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.25}
              value={appearance.animSpeed}
              onChange={(e) => set("animSpeed", Number(e.target.value))}
            />
            <span className="set-desc">
              {appearance.animSpeed > 1.1
                ? "Ускоренно"
                : appearance.animSpeed < 0.9
                  ? "Замедленно"
                  : "Стандартно"}
              {" · "}
              {Math.round(420 / appearance.animSpeed)} мс
            </span>
          </div>
        </div>
      </div>

      {/* Icon set */}
      <div className="set-section">
        <div className="set-section-title">Комплект иконок</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Стиль иконок</div>
            <div className="set-desc">
              Все иконки приложения из одного семейства: меняется толщина линий — от тонких до сплошных.
            </div>
            <div className="iconset-preview" style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
              {(Object.keys(ICON_SETS) as IconSetId[]).map((id) => (
                <button
                  key={id}
                  className={`chip ${appearance.iconSet === id ? "on" : ""}`}
                  onClick={() => set("iconSet", id as IconSetId)}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Star size={13} strokeWidth={ICON_SETS[id].stroke} />
                    {ICON_SETS[id].label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Live preview */}
      <div className="set-section">
        <div className="set-section-title">Живое превью</div>
        <div style={{ padding: "4px 18px 18px" }}>
          <div className="live-preview">
            <button className="chip on">Категория</button>
            <button className="btn primary sm">
              <Copy size={13} /> Копировать
            </button>
            <button className="btn ghost sm">
              <Star size={13} fill="currentColor" />
            </button>
            <button className="btn danger sm">
              <Trash2 size={13} />
            </button>
            <span className="tile-time">Сегодня, 19:40</span>
            <button className="btn sm">
              <Plus size={13} /> Ещё
            </button>
          </div>
        </div>
      </div>

      {/* Reset */}
      <div className="set-section">
        <div className="set-section-title">Сброс</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Вернуть настройки по умолчанию</div>
            <div className="set-desc">Тёмная тема, фиолетовый акцент, стандартные отступы.</div>
          </div>
          <button className="btn" onClick={() => onChange({ ...DEFAULT_APPEARANCE })}>
            Сбросить
          </button>
        </div>
      </div>
    </div>
  );
}
