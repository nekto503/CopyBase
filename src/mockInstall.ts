// Dev-only IPC mock: patches window.__TAURI_INTERNALS__ so api.ts works in a browser.

import { MOCK_ENTRIES, MOCK_GROUPS, MOCK_SETTINGS, MOCK_STATS, mockImageEntry } from "./mock";

const entries = [...MOCK_ENTRIES, mockImageEntry()];

// In-memory copies for interactive preview.
let allEntries = entries.slice();
let groups = MOCK_GROUPS.slice();
const entriesByGroup = new Map<number, number[]>([
  [1, [4, 9]],
  [2, [3, 12]],
  [3, [12]],
  [4, [10]],
]);

const settings: Record<string, string> = {
  history_limit: String(MOCK_SETTINGS.history_limit),
  monitoring: "1",
  start_in_tray: "1",
  autostart: "1",
};

function respond(cmd: string, args: Record<string, unknown> | undefined): unknown {
  const a = (args ?? {}) as Record<string, unknown>;
  switch (cmd) {
    case "list_entries":
      return allEntries.filter((e) => e.in_history);
    case "list_favorites":
      return allEntries.filter((e) => e.favorite);
    case "get_entry": {
      const id = a.id as number;
      return allEntries.find((e) => e.id === id) ?? null;
    }
    case "set_favorite": {
      const e = allEntries.find((x) => x.id === a.id);
      if (e) e.favorite = Boolean(a.favorite);
      return null;
    }
    case "delete_entry":
      allEntries = allEntries.filter((e) => e.id !== a.id);
      emit("entries-changed", null);
      return null;
    case "delete_entries":
      allEntries = allEntries.filter((e) => !(a.ids as number[]).includes(e.id));
      emit("entries-changed", null);
      return null;
    case "add_manual_entry": {
      const id = Math.max(...allEntries.map((e) => e.id)) + 1;
      const e: typeof allEntries[number] = {
        id,
        kind: (a.kind as string) || "text",
        content: a.content as string,
        image_path: null,
        image_w: null,
        image_h: null,
        created_at: Math.floor(Date.now() / 1000),
        favorite: false,
        in_history: true,
        title: (a.title as string) || null,
        note: null,
        tags: (a.tags as string) || null,
        copy_count: 0,
        size: ((a.content as string) ?? "").length,
        source_app: null,
        manual: true,
      };
      allEntries = [e, ...allEntries];
      emit("entries-changed", null);
      return e;
    }
    case "update_entry": {
      const e = allEntries.find((x) => x.id === a.id);
      if (e) {
        if (typeof a.kind === "string") e.kind = a.kind;
        if (typeof a.title === "string") e.title = a.title || null;
        if (typeof a.content === "string") {
          e.content = a.content;
          e.size = a.content.length;
        }
        if (typeof a.tags === "string") e.tags = a.tags || null;
      }
      return e ?? null;
    }
    case "bump_copy_count": {
      const e = allEntries.find((x) => x.id === a.id);
      if (e) e.copy_count += 1;
      return null;
    }
    case "copy_entry": {
      const e = allEntries.find((x) => x.id === a.id);
      if (e) {
        if (e.content) navigator.clipboard?.writeText(e.content).catch(() => {});
        e.copy_count += 1;
      }
      emit("copied", { id: a.id });
      return null;
    }
    case "get_groups":
      return groups;
    case "create_group": {
      const id = Math.max(0, ...groups.map((g) => g.id)) + 1;
      const g = { id, parent_id: (a.parentId as number | null) ?? null, name: a.name as string, position: id };
      groups = [...groups, g];
      return g;
    }
    case "rename_group": {
      groups = groups.map((g) => (g.id === a.id ? { ...g, name: a.name as string } : g));
      return null;
    }
    case "delete_group":
      groups = groups.filter((g) => g.id !== a.id);
      return null;
    case "get_entries_in_group": {
      const ids = entriesByGroup.get(a.groupId as number) ?? [];
      return allEntries.filter((e) => ids.includes(e.id));
    }
    case "assign_to_group": {
      const gid = a.groupId as number | null;
      for (const [k, v] of entriesByGroup) v.filter((x) => x !== (a.entryId as number));
      // remove everywhere
      entriesByGroup.forEach((v, k) => entriesByGroup.set(k, v.filter((x) => x !== (a.entryId as number))));
      if (gid != null) {
        const v = entriesByGroup.get(gid) ?? [];
        v.push(a.entryId as number);
        entriesByGroup.set(gid, v);
      }
      return null;
    }
    case "get_settings":
      return {
        ...MOCK_SETTINGS,
        history_limit: Number(settings.history_limit),
        autostart: settings.autostart === "1",
        start_in_tray: settings.start_in_tray === "1",
        monitoring: settings.monitoring === "1",
      };
    case "set_setting":
      settings[a.key as string] = a.value as string;
      return null;
    case "set_hotkey": {
      const combo = (a.combo as string) || "";
      settings.hotkey_show = combo;
      emit("toast", `Горячая клавиша: ${combo}`);
      return combo;
    }
    case "change_storage_dir": {
      // Mirrors the real command: the UI picks the folder first, the chosen
      // path arrives as an argument (no second dialog inside the command).
      return a.newDir as string ?? "D:\\CopyBase";
    }
    case "pick_folder":
      return "D:\\CopyBase";
    case "get_group_entries_map": {
      // Group→entry-id map in one shot (mock mirrors the real command).
      const map: Array<[number, number[]]> = [];
      const byGroup = new Map<number, number[]>();
      for (const g of MOCK_GROUPS) {
        const ids = allEntries
          .filter((_, i) => (i + g.id) % 3 === 0) // deterministic pseudo-assignment
          .map((e) => e.id);
        byGroup.set(g.id, ids);
      }
      for (const [gid, ids] of byGroup) map.push([gid, ids]);
      return map;
    }
    case "get_stats": {
      return {
        ...MOCK_STATS,
        total: allEntries.length,
        favorites: allEntries.filter((e) => e.favorite).length,
      };
    }
    case "get_storage_info":
      return { dir: "C:\\Users\\User\\AppData\\Local\\CopyBase", db_size: 245760, total_size: 409600 };
    case "get_foreground_app":
      return null;
    case "is_monitoring_active":
      return settings.monitoring === "1";
    case "pause_monitoring":
      settings.monitoring = a.paused ? "0" : "1";
      emit("monitoring-changed", !a.paused);
      return null;
    case "clear_history":
      allEntries = allEntries.filter((e) => e.favorite);
      emit("entries-changed", null);
      return 12;
    case "clear_favorites":
      allEntries = allEntries.filter((e) => !e.favorite);
      emit("entries-changed", null);
      return 2;
    case "export_history":
      return "C:\\Users\\User\\Desktop\\copybase-export.json";
    case "import_history":
      return 0;
    case "get_app_version":
      return "1.2.0";
    default:
      return null;
  }
}

// Minimal event bus emulating tauri event API.
const listeners = new Map<string, Set<(payload: unknown) => void>>();
let evtId = 0;

function emit(event: string, payload: unknown) {
  (listeners.get(event) ?? []).forEach((fn) => fn(payload));
}

export function installMock() {
  const internals = (window as unknown as Record<string, unknown>)["__TAURI_INTERNALS__"];
  if (internals) return; // real Tauri present

  // Callback registry mimicking tauri's transformCallback for event handlers.
  let cbId = 0;
  const callbacks = new Map<number, (payload: unknown) => void>();
  const transformCallback = (cb: (payload: unknown) => void, once = false): number => {
    cbId += 1;
    const id = cbId;
    callbacks.set(id, cb);
    if (once) {
      const wrapped = (p: unknown) => {
        cb(p);
        callbacks.delete(id);
      };
      callbacks.set(id, wrapped);
    }
    return id;
  };

  (window as unknown as Record<string, unknown>)["__TAURI_EVENT_PLUGIN_INTERNALS__"] = {
    unregisterListener: () => {},
    registerListener: () => {},
  };

  (window as unknown as Record<string, unknown>)["__TAURI_INTERNALS__"] = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    convertFileSrc: (p: string) => p,
    plugins: {},
    transformCallback,
    invoke: (cmd: string, args: unknown) => {
      try {
        const a = args as Record<string, unknown> | undefined;
        // Event plugin routing: registrations from @tauri-apps/api/event.
        // The `handler` field is the numeric callback id returned by
        // transformCallback — resolve it back to the stored function.
        if (cmd === "plugin:event|listen") {
          const event = a?.event as string;
          const handlerId = a?.handler as number | undefined;
          const id = a?.id as number | undefined;
          if (event && handlerId != null) {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event)!.add((p) => {
              const fn = callbacks.get(handlerId);
              // The api listens via Event objects: { event, id, payload }.
              if (fn) fn({ event, id: handlerId, payload: p });
            });
          }
          return Promise.resolve(id ?? cbId++);
        }
        if (cmd === "plugin:event|unlisten") return Promise.resolve(null);
        return Promise.resolve(respond(cmd, a));
      } catch (e) {
        return Promise.reject(String(e));
      }
    },
  };
  evtId++;
}

// Allow the api.ts `listen` to find a mocked event module: it imports
// @tauri-apps/api/event, whose listen() uses __TAURI_INTERNALS__.invoke
// under the hood (plugin event system). For dev preview simplicity, we
// additionally expose a global hook.
(window as unknown as Record<string, unknown>)["__MOCK_READY__"] = true;
