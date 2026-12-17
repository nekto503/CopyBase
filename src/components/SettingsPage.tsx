// Settings page: history limit, storage path, hotkey, autostart, privacy,
// maintenance + "Внешний вид" as an embedded tab.

import { useEffect, useState } from "react";
import { FolderOpen, Download, Upload, Trash2, HardDrive, ShieldCheck, Keyboard, Palette } from "lucide-react";

import type { AppSettings } from "../api";
import { api } from "../api";
import { Switch } from "./ui";
import { formatBytes } from "../lib";
import { AppearancePage } from "./AppearancePage";
import type { Appearance } from "../theme";

interface Props {
  settings: AppSettings | null;
  storageInfo: { dir: string; db_size: number; total_size: number } | null;
  appearance: Appearance;
  onAppearanceChange: (patch: Partial<Appearance>) => void;
  onSetSetting: (key: string, value: string) => void;
  onChangeStorage: (dir: string) => Promise<boolean>;
  onSetHotkey: (combo: string) => Promise<string>;
  onClearHistory: () => void;
  onClearFavorites: () => void;
  onExport: () => void;
  onImport: () => void;
}

type SettingsTab = "main" | "appearance";

const LIMITS = [10, 50, 100, 200, 500, 1000];

export function SettingsPage(props: Props) {
  const { settings, storageInfo } = props;
  const [tab, setTab] = useState<SettingsTab>("main");
  const [customLimit, setCustomLimit] = useState("");
  const [storagePath, setStoragePath] = useState("");
  const [storageBusy, setStorageBusy] = useState(false);
  const [hotkey, setHotkey] = useState("");
  const [hotkeyBusy, setHotkeyBusy] = useState(false);

  useEffect(() => {
    if (settings && !LIMITS.includes(settings.history_limit)) {
      setCustomLimit(String(settings.history_limit));
    }
    if (storageInfo?.dir && storagePath !== storageInfo.dir) {
      setStoragePath(storageInfo.dir);
    }
    if (settings?.hotkey_show && hotkey !== settings.hotkey_show) {
      setHotkey(settings.hotkey_show);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, storageInfo]);

  const moveStorage = async () => {
    const dir = storagePath.trim();
    if (!dir) return;
    setStorageBusy(true);
    try {
      const ok = await props.onChangeStorage(dir);
      if (!ok) return;
    } finally {
      setStorageBusy(false);
    }
  };

  const browseStorage = async () => {
    const picked = await api.pickFolder().catch(() => null);
    if (picked) setStoragePath(picked);
  };

  const applyHotkey = async () => {
    const combo = hotkey.trim();
    if (!combo) return;
    setHotkeyBusy(true);
    try {
      const normalized = await props.onSetHotkey(combo);
      setHotkey(normalized);
    } finally {
      setHotkeyBusy(false);
    }
  };

  if (!settings) {
    return (
      <div className="content">
        <div className="spin" />
      </div>
    );
  }

  return (
    <div className="content">
      <div className="content-head">
        <span className="content-title">Настройки</span>
        <span className="content-sub">все данные хранятся локально</span>
      </div>

      {/* Settings tabs: Основные / Внешний вид */}
      <div className="settings-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === "main"}
          className={tab === "main" ? "on" : ""}
          onClick={() => setTab("main")}
        >
          Основные
        </button>
        <button
          role="tab"
          aria-selected={tab === "appearance"}
          className={tab === "appearance" ? "on" : ""}
          onClick={() => setTab("appearance")}
        >
          <Palette size={13} /> Внешний вид
        </button>
      </div>

      {tab === "main" ? (
        <>
      {/* История */}
      <div className="set-section">
        <div className="set-section-title">История</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Хранить записей</div>
            <div className="set-desc">
              Старые записи (кроме избранных) удаляются автоматически при превышении лимита.
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
            {LIMITS.map((n) => (
              <button
                key={n}
                className="btn sm"
                style={
                  settings.history_limit === n
                    ? { background: "var(--accent-soft)", color: "var(--accent-text)", borderColor: "var(--accent-line)" }
                    : undefined
                }
                onClick={() => props.onSetSetting("history_limit", String(n))}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Пользовательский лимит</div>
            <div className="set-desc">Любое число от 10 до 10000.</div>
          </div>
          <input
            type="text"
            inputMode="numeric"
            placeholder={`${settings.history_limit}`}
            value={customLimit}
            onChange={(e) => setCustomLimit(e.target.value.replace(/\D/g, ""))}
            onBlur={() => {
              const n = Number(customLimit);
              if (n >= 10 && n <= 10000) props.onSetSetting("history_limit", String(n));
            }}
            style={{ width: 90 }}
          />
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Автоочистка старше</div>
            <div className="set-desc">Удалять записи старше N дней (0 — не удалять).</div>
          </div>
          <select
            value={String(settings.auto_clean_days ?? 0)}
            onChange={(e) => props.onSetSetting("auto_clean_days", e.target.value)}
          >
            {[0, 7, 14, 30, 90, 180, 365].map((d) => (
              <option key={d} value={d}>
                {d === 0 ? "не очищать" : `${d} дн.`}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Хранилище */}
      <div className="set-section">
        <div className="set-section-title">Хранилище</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Папка данных</div>
            <div className="set-desc">
              База данных и изображения. Можно указать любую папку на любом диске (например,
              <b> D:\CopyBase</b>), чтобы не занимать место на системном диске C:.
              {storageInfo ? ` Сейчас занято: ${formatBytes(storageInfo.total_size)}.` : ""}
            </div>
            <div className="storage-path-row" style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
              <div className="path-display" style={{ flex: 1, maxWidth: "none" }}>
                <HardDrive size={14} />
                <input
                  type="text"
                  value={storagePath}
                  placeholder="D:\CopyBase"
                  onChange={(e) => setStoragePath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void moveStorage();
                  }}
                  style={{
                    flex: 1,
                    background: "none",
                    border: "none",
                    outline: "none",
                    color: "var(--text-2)",
                    font: "inherit",
                    minWidth: 0,
                  }}
                />
              </div>
              <button className="btn sm" onClick={browseStorage} title="Выбрать папку…">
                <FolderOpen size={14} /> Обзор
              </button>
              <button className="btn sm primary" onClick={() => void moveStorage()} disabled={storageBusy}>
                {storageBusy ? "Перенос…" : "Переместить"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Горячая клавиша */}
      <div className="set-section">
        <div className="set-section-title">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Keyboard size={13} /> Горячая клавиша
          </span>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Показывать окно</div>
            <div className="set-desc">
              Открывать CopyBase из любого приложения, как системные Windows{" "}
              <kbd style={{ font: "inherit", color: "var(--accent-text)" }}>Win + V</kbd>. Формат:
              модификаторы через <b>+</b> и клавиша, например{" "}
              <span style={{ color: "var(--text-2)" }}>Ctrl+Shift+B</span>,{" "}
              <span style={{ color: "var(--text-2)" }}>Alt+Space</span>.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="text"
              value={hotkey}
              placeholder="Ctrl+Shift+B"
              onChange={(e) => setHotkey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void applyHotkey();
              }}
              style={{ width: 170 }}
            />
            <button className="btn sm primary" onClick={() => void applyHotkey()} disabled={hotkeyBusy}>
              {hotkeyBusy ? "…" : "Применить"}
            </button>
          </div>
        </div>
      </div>

      {/* Запуск */}
      <div className="set-section">
        <div className="set-section-title">Запуск</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Автозапуск с Windows</div>
            <div className="set-desc">Приложение стартует свёрнутым в трей.</div>
          </div>
          <Switch on={settings.autostart} onChange={(v) => props.onSetSetting("autostart", v ? "1" : "0")} />
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Сворачивать в трей при закрытии</div>
            <div className="set-desc">Окно скрывается, мониторинг продолжается. Выход — через меню трея.</div>
          </div>
          <Switch
            on={settings.start_in_tray}
            onChange={(v) => props.onSetSetting("start_in_tray", v ? "1" : "0")}
          />
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Мониторинг буфера</div>
            <div className="set-desc">Отслеживание копирований в фоновом режиме.</div>
          </div>
          <Switch on={settings.monitoring} onChange={(v) => props.onSetSetting("monitoring", v ? "1" : "0")} />
        </div>
      </div>

      {/* Конфиденциальность */}
      <div className="set-section">
        <div className="set-section-title">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ShieldCheck size={13} /> Конфиденциальность
          </span>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Пропускать одноразовые коды</div>
            <div className="set-desc">Не сохранять записи, похожие на SMS/подтверждения.</div>
          </div>
          <Switch
            on={settings.exclude_onetime}
            onChange={(v) => props.onSetSetting("exclude_onetime", v ? "1" : "0")}
          />
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Пропускать пароли и токены</div>
            <div className="set-desc">Длинные случайные строки из менеджеров паролей.</div>
          </div>
          <Switch
            on={settings.exclude_password}
            onChange={(v) => props.onSetSetting("exclude_password", v ? "1" : "0")}
          />
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Исключить приложения</div>
            <div className="set-desc">
              Имена exe-файлов через запятую; копии из них не сохраняются.
            </div>
          </div>
          <input
            type="text"
            defaultValue={settings.excluded_apps ?? ""}
            placeholder="keepassxc, 1password"
            style={{ width: 260 }}
            onBlur={(e) => props.onSetSetting("excluded_apps", e.target.value.trim())}
          />
        </div>
      </div>

      {/* Данные */}
      <div className="set-section">
        <div className="set-section-title">Данные</div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Экспорт истории</div>
            <div className="set-desc">Сохранить все записи в JSON-файл.</div>
          </div>
          <button className="btn" onClick={props.onExport}>
            <Download size={14} /> Экспорт
          </button>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Импорт истории</div>
            <div className="set-desc">Добавить записи из JSON-файла.</div>
          </div>
          <button className="btn" onClick={props.onImport}>
            <Upload size={14} /> Импорт
          </button>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Очистить историю</div>
            <div className="set-desc">Удалить все обычные записи. Избранное сохранится.</div>
          </div>
          <button className="btn danger" onClick={props.onClearHistory}>
            <Trash2 size={14} /> Очистить
          </button>
        </div>
        <div className="set-row">
          <div className="set-info">
            <div className="set-name">Очистить избранное</div>
            <div className="set-desc">Удалить все избранные записи.</div>
          </div>
          <button className="btn danger" onClick={props.onClearFavorites}>
            <Trash2 size={14} /> Очистить
          </button>
        </div>
      </div>
        </>
      ) : (
        <AppearancePage appearance={props.appearance} onChange={props.onAppearanceChange} />
      )}
    </div>
  );
}
