// App root: state management, layout, keyboard, events wiring.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Star, Trash2, Plus, FileText, Code2, Link2, Terminal, FilePlus2, Palette } from "lucide-react";

import { api, listen, type Entry, type Group, type AppSettings } from "./api";
import { Sidebar, type Page } from "./components/Sidebar";
import { Topbar, type FilterState, type SortMode } from "./components/Topbar";
import { TilesGrid, type ViewMode } from "./components/TilesGrid";
import { PreviewPanel } from "./components/PreviewPanel";
import { FavoritesPage } from "./components/FavoritesPage";
import { StatsPage } from "./components/StatsPage";
import { SettingsPage } from "./components/SettingsPage";
import { AppearancePage } from "./components/AppearancePage";
import { TitleBar } from "./components/TitleBar";
import { EntryModal } from "./components/EntryModal";
import { Toasts, useToasts, ConfirmDialog, EmptyState, ContextMenu, type CtxItem } from "./components/ui";
import { kindGroup, kindGroups, matchesQuery, formatBytes } from "./lib";
import {
  loadAppearance,
  saveAppearance,
  applyAppearance,
  type Appearance,
} from "./theme";

const DAY = 86400;

export function App() {
  // --- appearance (applies immediately) ---
  const [appearance, setAppearance] = useState<Appearance>(() => {
    const a = loadAppearance();
    applyAppearance(a);
    return a;
  });

  const patchAppearance = useCallback((patch: Partial<Appearance>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch };
      applyAppearance(next);
      saveAppearance(next);
      return next;
    });
  }, []);

  // --- core state ---
  const [entries, setEntries] = useState<Entry[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [entriesByGroup, setEntriesByGroup] = useState<Map<number, Entry[]>>(new Map());
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [storageInfo, setStorageInfo] = useState<{ dir: string; db_size: number; total_size: number } | null>(null);
  const [stats, setStats] = useState<null | import("./api").Stats>(null);
  const [monitoring, setMonitoring] = useState(true);
  const [loading, setLoading] = useState(true);
  const [appVersion, setAppVersion] = useState<string | undefined>(undefined);

  // --- ui state (persisted in localStorage) ---
  const [page, setPage] = useState<Page>(readLS("bufer.page", "home"));
  const [mode, setMode] = useState<ViewMode>(readLS("bufer.mode", "card"));
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortMode>(readLS("bufer.sort", "new"));
  const [kindFilter, setKindFilter] = useState<string>(readLS("bufer.kindFilter", "all"));
  const [filters, setFilters] = useState<FilterState>({
    kind: "all",
    date: "all",
    size: "all",
    onlyFavorites: false,
    frequent: false,
  });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [multiMode, setMultiMode] = useState(false);
  const [multiSelected, setMultiSelected] = useState<Set<number>>(() => new Set());
  const [previewOpen, setPreviewOpen] = useState(readLS("bufer.preview", true));
  const [editingEntry, setEditingEntry] = useState<Entry | null>(null);
  const [creatingKind, setCreatingKind] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | { title: string; text: string; label: string; action: () => void }>(null);
  const [ctxMenu, setCtxMenu] = useState<null | { x: number; y: number; items: CtxItem[] }>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);

  const { items: toasts, push: toast } = useToasts();

  // --- persistence of view state ---
  const persist = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
  const changePage = (p: Page) => {
    setPage(p);
    persist("bufer.page", p);
  };
  const changeMode = (m: ViewMode) => {
    setMode(m);
    persist("bufer.mode", m);
  };
  const changeSort = (s: SortMode) => {
    setSort(s);
    persist("bufer.sort", s);
  };
  const changeKindFilter = (k: string) => {
    setKindFilter(k);
    persist("bufer.kindFilter", k);
  };
  const changePreview = (v: boolean) => {
    setPreviewOpen(v);
    persist("bufer.preview", v);
  };

  // --- data loading ---
  const refreshAll = useCallback(async () => {
    const [es, gs, st, si, mon] = await Promise.all([
      api.listEntries().catch(() => [] as Entry[]),
      api.getGroups().catch(() => [] as Group[]),
      api.getSettings().catch(() => null),
      api.getStorageInfo().catch(() => null),
      api.isMonitoringActive().catch(() => true),
    ]);
    setEntries(es);
    setGroups(gs);
    setSettings(st);
    setStorageInfo(si);
    setMonitoring(mon);
    setLoading(false);
  }, []);

  const refreshGroupsData = useCallback(async () => {
    // ONE query for all group→entries mappings (was N+1 queries per refresh
    // — a stall source with several groups on every clipboard event).
    const [gs, idMap, all] = await Promise.all([
      api.getGroups().catch(() => [] as Group[]),
      api.getGroupEntriesMap().catch(() => [] as Array<[number, number[]]>),
      api.listEntries().catch(() => [] as Entry[]),
    ]);
    setGroups(gs);
    setEntries(all);
    const byIds = new Map<number, number[]>(idMap);
    const byId = new Map(all.map((e) => [e.id, e]));
    const map = new Map<number, Entry[]>();
    for (const g of gs) {
      const ids = byIds.get(g.id) ?? [];
      const list = ids.map((id) => byId.get(id)).filter((e): e is Entry => Boolean(e));
      map.set(g.id, list);
    }
    setEntriesByGroup(map);
  }, []);

  const refreshStats = useCallback(async () => {
    const s = await api.getStats().catch(() => null);
    setStats(s);
  }, []);

  useEffect(() => {
    refreshAll();
    refreshGroupsData();
    refreshStats();
    api.getAppVersion().then(setAppVersion).catch(() => {});
  }, [refreshAll, refreshGroupsData, refreshStats]);

  // --- backend events (debounced: a burst of copies used to trigger a
  // refresh storm — one per event — which froze the UI thread in React) ---
  useEffect(() => {
    let timer: number | undefined;
    const kick = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        api.listEntries().then(setEntries).catch(() => {});
        refreshGroupsData();
        refreshStats();
      }, 150);
    };
    const offs = [
      listen("entry-added", kick),
      listen("entries-changed", kick),
      listen("clipboard-skipped", (payload) => {
        const p = payload as { skipped_reason?: string };
        if (p?.skipped_reason) toast(`Пропущено: ${p.skipped_reason}`, "warn");
      }),
      listen("monitoring-changed", (payload) => {
        setMonitoring(Boolean(payload));
        toast(payload ? "Мониторинг возобновлён" : "Мониторинг приостановлен", payload ? "ok" : "warn");
      }),
      listen("navigate", (payload) => {
        const p = String(payload);
        if (p === "home" || p === "settings") changePage(p);
      }),
      listen("toast", (payload) => toast(String(payload), "ok")),
    ];
    return () => {
      offs.forEach((off) => off());
      window.clearTimeout(timer);
    };
  }, [toast, refreshGroupsData, refreshStats]);

  // --- keyboard: Esc closes preview; Ctrl+A selects; Delete deletes ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editingEntry || creatingKind !== null) return; // modals handle their own Esc
        if (ctxMenu) setCtxMenu(null);
        else if (selectedId != null) {
          setSelectedId(null);
          changePreview(false);
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && page === "home") {
        e.preventDefault();
      }
      if (e.key === "Delete") {
        // Never hijack Delete while the user is typing in a field: otherwise
        // editing the search box / a modal input would trigger deletion.
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if (multiMode && multiSelected.size > 0) {
          e.preventDefault();
          const ids = Array.from(multiSelected);
          setConfirm({
            title: `Удалить записей: ${ids.length}?`,
            text: "Выбранные записи будут удалены безвозвратно.",
            label: "Удалить",
            action: () => void doDelete(ids),
          });
          exitMulti();
        } else if (selectedId != null) {
          void askDelete([selectedId]);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, page, editingEntry, creatingKind, ctxMenu, multiMode, multiSelected]);

  // Close the "+" menu on outside click.
  useEffect(() => {
    if (!addMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) setAddMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [addMenuOpen]);

  // --- operations ---
  const doCopy = useCallback(
    async (id: number) => {
      try {
        await api.copyEntry(id);
        toast("Скопировано в буфер обмена", "ok");
        api.listEntries().then(setEntries).catch(() => {});
      } catch (e) {
        toast(String(e), "err");
      }
    },
    [toast]
  );

  const doStar = useCallback(
    async (id: number, favorite: boolean) => {
      const next = !favorite;
      await api.setFavorite(id, next).catch(() => {});
      setEntries((xs) => xs.map((x) => (x.id === id ? { ...x, favorite: next } : x)));
      refreshStats();
      toast(next ? "Добавлено в избранное" : "Удалено из избранного", "ok");
    },
    [refreshStats, toast]
  );

  const doDelete = useCallback(
    async (ids: number[]) => {
      if (ids.length === 1) await api.deleteEntry(ids[0]).catch(() => {});
      else await api.deleteEntries(ids).catch(() => {});
      setEntries((xs) => xs.filter((x) => !ids.includes(x.id)));
      setSelectedId((cur) => (cur != null && ids.includes(cur) ? null : cur));
      refreshGroupsData();
      refreshStats();
      toast(ids.length === 1 ? "Запись удалена" : `Удалено записей: ${ids.length}`, "ok");
    },
    [refreshGroupsData, refreshStats, toast]
  );

  const askDelete = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) {
        toast("Сначала выберите записи", "warn");
        return;
      }
      setConfirm({
        title: "Удалить записи?",
        text:
          ids.length === 1
            ? "Запись будет удалена безвозвратно."
            : `Будет удалено записей: ${ids.length}. Действие необратимо.`,
        label: "Удалить",
        action: () => void doDelete(ids),
      });
    },
    [doDelete, toast]
  );

  const deleteOne = useCallback((id: number) => askDelete([id]), [askDelete]);

  const openEntry = useCallback(
    (id: number) => {
      setSelectedId(id);
      changePreview(true);
    },
    []
  );

  // --- multi-select (mass operations) ---
  const enterMulti = useCallback(() => {
    setMultiMode(true);
    setMultiSelected(new Set());
  }, []);
  const exitMulti = useCallback(() => {
    setMultiMode(false);
    setMultiSelected(new Set());
    setSelectedId(null);
  }, []);
  const toggleMulti = useCallback((id: number) => {
    setMultiSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const multiCount = multiSelected.size;

  const multiDelete = useCallback(() => {
    const ids = Array.from(multiSelected);
    if (ids.length === 0) {
      toast("Сначала выберите записи", "warn");
      return;
    }
    setConfirm({
      title: `Удалить записей: ${ids.length}?`,
      text: "Выбранные записи будут удалены безвозвратно.",
      label: "Удалить",
      action: () => void doDelete(ids),
    });
    exitMulti();
  }, [multiSelected, toast, doDelete, exitMulti]);

  const multiStar = useCallback(async () => {
    const ids = Array.from(multiSelected);
    if (ids.length === 0) return;
    const anyNonFav = entries.some((e) => ids.includes(e.id) && !e.favorite);
    const target = anyNonFav;
    for (const id of ids) {
      await api.setFavorite(id, target).catch(() => {});
      setEntries((xs) => xs.map((x) => (x.id === id ? { ...x, favorite: target } : x)));
    }
    refreshStats();
    toast(target ? `В избранное: ${ids.length}` : `Из избранного: ${ids.length}`, "ok");
    exitMulti();
  }, [multiSelected, entries, refreshStats, toast, exitMulti]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedId) ?? null,
    [entries, selectedId]
  );

  // --- filtering / sorting pipeline (home page) ---
  const visibleEntries = useMemo(() => {
    let list = entries.slice();
    if (page === "home") {
      if (kindFilter !== "all") list = list.filter((e) => kindGroup(e.kind) === kindFilter);
      const nowSec = Math.floor(Date.now() / 1000);
      if (filters.date === "today") list = list.filter((e) => nowSec - e.created_at < DAY);
      if (filters.date === "week") list = list.filter((e) => nowSec - e.created_at < 7 * DAY);
      if (filters.size === "small") list = list.filter((e) => e.size < 100);
      if (filters.size === "medium") list = list.filter((e) => e.size >= 100 && e.size <= 1024);
      if (filters.size === "large") list = list.filter((e) => e.size > 1024);
      if (filters.onlyFavorites) list = list.filter((e) => e.favorite);
      if (filters.frequent) list = list.filter((e) => e.copy_count > 0);
      list = list.filter((e) => matchesQuery(e, query));
    }
    switch (sort) {
      case "new":
        list.sort((a, b) => b.created_at - a.created_at);
        break;
      case "old":
        list.sort((a, b) => a.created_at - b.created_at);
        break;
      case "alpha":
        list.sort((a, b) => (a.title ?? a.content ?? "").localeCompare(b.title ?? b.content ?? "", "ru"));
        break;
      case "size":
        list.sort((a, b) => b.size - a.size);
        break;
      case "usage":
        list.sort((a, b) => b.copy_count - a.copy_count || b.created_at - a.created_at);
        break;
    }
    return list;
  }, [entries, page, kindFilter, filters, query, sort]);

  const kindCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) {
      const k = kindGroup(e.kind);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [entries]);

  const favoritesList = useMemo(() => entries.filter((e) => e.favorite), [entries]);

  // --- tiles context menu ---
  const tileCtx = useCallback(
    (e: Entry, x: number, y: number) => {
      setCtxMenu({
        x,
        y,
        items: [
          { label: "Копировать", onClick: () => void doCopy(e.id) },
          {
            label: e.favorite ? "Убрать из избранного" : "В избранное",
            onClick: () => void doStar(e.id, e.favorite),
          },
          { label: "Редактировать", onClick: () => setEditingEntry(e) },
          {
            label: "Копировать в группу…",
            onClick: () => {
              if (groups.length === 0) {
                toast("Сначала создайте группу во вкладке «Избранное»", "warn");
                return;
              }
              setCtxMenu({
                x,
                y,
                items: groups.map((g) => ({
                  label: `→ ${g.name}`,
                  onClick: async () => {
                    await api.assignToGroup(e.id, g.id).catch(() => {});
                    refreshGroupsData();
                    toast(`Добавлено в группу «${g.name}»`, "ok");
                  },
                })),
              });
            },
          },
          { label: "Удалить", danger: true, onClick: () => askDelete([e.id]) },
        ],
      });
    },
    [doCopy, doStar, groups, refreshGroupsData, toast, askDelete]
  );

  // --- render ---
  const showGrid = page === "home";

  const excludeSource = useCallback(
    async (sourceExe: string) => {
      const exeName = sourceExe.split(/[\\/]/).pop() ?? sourceExe;
      const current = settings?.excluded_apps ?? "";
      const list = current
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!list.some((n) => n.toLowerCase() === exeName.toLowerCase())) {
        list.push(exeName);
      }
      const joined = list.join(", ");
      await api.setSetting("excluded_apps", joined).catch(() => {});
      setSettings((s) => (s ? { ...s, excluded_apps: joined } : s));
      toast(`Копии из ${exeName} больше не сохраняются`, "ok");
    },
    [settings, toast]
  );

  return (
    <div
      className="app"
      onContextMenu={(e) => {
        const tile = (e.target as HTMLElement).closest(".tile") as HTMLElement | null;
        if (tile) {
          e.preventDefault();
          const id = Number(tile.dataset.flipId);
          const entry = entries.find((x) => x.id === id);
          if (entry) tileCtx(entry, e.clientX, e.clientY);
        }
      }}
    >
      <TitleBar version={appVersion} />
      <Sidebar page={page} onNavigate={changePage} counts={{ total: entries.length, favorites: favoritesList.length }} monitoring={monitoring} />
      <Topbar
        query={query}
        onQuery={setQuery}
        filters={filters}
        onFilters={setFilters}
        sort={sort}
        onSort={changeSort}
        mode={mode}
        onMode={changeMode}
        multiMode={multiMode}
        multiCount={multiCount}
        onEnterMulti={enterMulti}
        onExitMulti={exitMulti}
        onMultiDelete={multiDelete}
        onMultiStar={() => void multiStar()}
      />

      <main className="main">
        {showGrid && (
          <div className="content">
            <div className="content-head">
              <span className="content-title">История копирований</span>
              <span className="content-sub">
                {visibleEntries.length} из {entries.length}
                {storageInfo ? ` · ${formatBytes(storageInfo.total_size)}` : ""}
              </span>
            </div>

            {/* Category chips */}
            <div className="chips">
              {kindGroups().map(([id, label]) => {
                const on = kindFilter === id;
                const n = id === "all" ? entries.length : kindCounts.get(id) ?? 0;
                if (id !== "all" && n === 0 && !on) return null;
                return (
                  <button key={id} className={`chip ${on ? "on" : ""}`} onClick={() => changeKindFilter(id)}>
                    {label}
                    <b>{n}</b>
                  </button>
                );
              })}
            </div>

            {loading ? (
              <div className="spin" />
            ) : visibleEntries.length === 0 ? (
              query ? (
                <EmptyState
                  title="Ничего не найдено"
                  hint={`По запросу «${query}» нет записей. Попробуйте другой запрос.`}
                />
              ) : (
                <EmptyState
                  title="Здесь пока пусто"
                  hint="Скопируйте любой текст, и он автоматически появится в вашей истории."
                />
              )
            ) : (
              <TilesGrid
                entries={visibleEntries}
                mode={mode}
                selectedId={selectedId}
                multiMode={multiMode}
                multiSelected={multiSelected}
                onToggleMulti={toggleMulti}
                onOpen={openEntry}
                onCopy={doCopy}
                onStar={doStar}
                onDelete={deleteOne}
              />
            )}
          </div>
        )}

        {page === "favorites" && (
          <FavoritesPage
            groups={groups}
            entriesByGroup={entriesByGroup}
            allFavorites={favoritesList}
            query={query}
            mode={mode}
            selectedId={selectedId}
            multiMode={multiMode}
            multiSelected={multiSelected}
            onToggleMulti={toggleMulti}
            onCreateGroup={async (parent, name) => {
              await api.createGroup(parent, name).catch(() => {});
              refreshGroupsData();
            }}
            onRenameGroup={async (id, name) => {
              await api.renameGroup(id, name).catch(() => {});
              refreshGroupsData();
            }}
            onDeleteGroup={async (id) => {
              setConfirm({
                title: "Удалить группу?",
                text: "Записи, находившиеся в группе, не будут удалены — они останутся в избранном.",
                label: "Удалить группу",
                action: async () => {
                  await api.deleteGroup(id).catch(() => {});
                  refreshGroupsData();
                  toast("Группа удалена", "ok");
                },
              });
            }}
            onOpen={openEntry}
            onCopy={doCopy}
            onStar={doStar}
            onDelete={deleteOne}
          />
        )}

        {page === "stats" && <StatsPage stats={stats} />}

        {page === "appearance" && <AppearancePage appearance={appearance} onChange={patchAppearance} />}

        {page === "settings" && (
          <SettingsPage
            settings={settings}
            storageInfo={storageInfo}
            appearance={appearance}
            onAppearanceChange={patchAppearance}
            onSetSetting={(key, value) => {
              api.setSetting(key, value).catch(() => {});
              if (key === "monitoring") setMonitoring(value === "1");
              api.getSettings().then(setSettings).catch(() => {});
            }}
            onChangeStorage={async (dir) => {
              const trimmed = dir.trim();
              if (!trimmed) return false;
              try {
                await api.changeStorageDir(trimmed);
                toast("Хранилище перенесено", "ok");
                refreshAll();
                return true;
              } catch (e) {
                toast(`Ошибка переноса: ${e}`, "err");
                return false;
              }
            }}
            onSetHotkey={async (combo) => {
              try {
                const normalized = await api.setHotkey(combo);
                toast(`Горячая клавиша: ${normalized}`, "ok");
                return normalized;
              } catch (e) {
                toast(String(e), "err");
                return combo;
              }
            }}
            onClearHistory={() =>
              setConfirm({
                title: "Очистить историю?",
                text: "Все обычные записи будут удалены. Избранное сохранится.",
                label: "Очистить историю",
                action: async () => {
                  const n = await api.clearHistory().catch(() => 0);
                  toast(`История очищена (${n})`, "ok");
                  refreshAll();
                },
              })
            }
            onClearFavorites={() =>
              setConfirm({
                title: "Очистить избранное?",
                text: "Все избранные записи будут удалены безвозвратно.",
                label: "Очистить избранное",
                action: async () => {
                  const n = await api.clearFavorites().catch(() => 0);
                  toast(`Избранное очищено (${n})`, "ok");
                  refreshAll();
                },
              })
            }
            onExport={async () => {
              const p = await api.exportHistory().catch(() => null);
              if (p) toast(`Экспортировано: ${p}`, "ok");
            }}
            onImport={async () => {
              const n = await api.importHistory().catch(() => 0);
              toast(n > 0 ? `Импортировано записей: ${n}` : "Импорт отменён", n > 0 ? "ok" : "warn");
              refreshAll();
            }}
          />
        )}

        <PreviewPanel
          entry={selectedEntry}
          onCopy={doCopy}
          onStar={doStar}
          onDelete={deleteOne}
          onEdit={(e) => setEditingEntry(e)}
          onExcludeSource={(exe) => void excludeSource(exe)}
          onClose={() => {
            setSelectedId(null);
            changePreview(false);
          }}
        />
      </main>

      {/* Bottom floating action bar */}
      <div className="actionbar">
        <button
          className={`abtn star ${selectedEntry?.favorite ? "on" : ""}`}
          onClick={() => {
            if (selectedId != null) void doStar(selectedId, selectedEntry?.favorite ?? false);
            else changePage("favorites");
          }}
          title={selectedId != null ? "В избранное" : "Открыть избранное"}
        >
          <Star size={15} fill={selectedEntry?.favorite ? "currentColor" : "none"} />
          Избранное
        </button>
        <button
          className="abtn del"
          onClick={() => (selectedId != null ? askDelete([selectedId]) : toast("Сначала выберите запись", "warn"))}
          title="Удалить выбранное"
        >
          <Trash2 size={15} />
          Удалить
        </button>
        <div className="dropdown-anchor" ref={addMenuRef}>
          <button
            className="abtn add"
            onClick={() => setAddMenuOpen((o) => !o)}
            title="Добавить запись"
          >
            <Plus size={15} />
            Добавить
          </button>
          {addMenuOpen && (
            <div className="dropdown" style={{ bottom: "calc(100% + 10px)", top: "auto" }}>
              <div className="dropdown-title">Создать</div>
              {(
                [
                  ["text", "Текстовая заметка", FileText],
                  ["code", "Сниппет", Code2],
                  ["link", "Ссылка", Link2],
                  ["command", "Команда", Terminal],
                  ["other", "Пользовательская запись", FilePlus2],
                ] as Array<[string, string, typeof FileText]>
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  className="dd-item"
                  onClick={() => {
                    setCreatingKind(id);
                    setAddMenuOpen(false);
                  }}
                >
                  <Icon size={14} />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modals & overlays */}
      {creatingKind !== null && !editingEntry && (
        <EntryModal
          editing={null}
          initialKind={creatingKind}
          onSave={async (data) => {
            try {
              await api.addManualEntry(data.kind, data.title, data.content, data.tags);
              setCreatingKind(null);
              toast("Запись создана", "ok");
              refreshAll();
              refreshStats();
            } catch (e) {
              toast(String(e), "err");
            }
          }}
          onCancel={() => setCreatingKind(null)}
        />
      )}

      {editingEntry && (
        <EntryModal
          editing={editingEntry}
          onSave={async (data) => {
            try {
              await api.updateEntry(editingEntry.id, data);
              setEditingEntry(null);
              toast("Изменения сохранены", "ok");
              refreshAll();
            } catch (e) {
              toast(String(e), "err");
            }
          }}
          onCancel={() => setEditingEntry(null)}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          text={confirm.text}
          confirmLabel={confirm.label}
          danger
          onConfirm={() => {
            confirm.action();
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}

      {ctxMenu && (
        <ContextMenu x={ctxMenu.x} y={ctxMenu.y} items={ctxMenu.items} onClose={() => setCtxMenu(null)} />
      )}

      <Toasts items={toasts} />
    </div>
  );
}

function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
