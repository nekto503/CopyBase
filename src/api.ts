// IPC bridge to the Rust backend + shared view types.

import { convertFileSrcOpt } from "./convert";

export interface Entry {
  id: number;
  kind: string; // text | link | code | command | email | ip | image | color | other
  content: string | null;
  image_path: string | null;
  image_w: number | null;
  image_h: number | null;
  created_at: number; // unix seconds
  favorite: boolean;
  in_history: boolean;
  title: string | null;
  note: string | null;
  tags: string | null;
  copy_count: number;
  size: number;
  source_app: string | null;
  manual: boolean;
}

export interface Group {
  id: number;
  parent_id: number | null;
  name: string;
  position: number;
}

export interface AppSettings {
  history_limit: number;
  storage_dir: string | null;
  autostart: boolean;
  start_in_tray: boolean;
  monitoring: boolean;
  hotkey_show: string | null;
  hotkey_search: string | null;
  auto_clean_days: number | null;
  exclude_sensitive: boolean;
  exclude_onetime: boolean;
  exclude_password: boolean;
  excluded_apps: string | null;
}

export interface Stats {
  total: number;
  favorites: number;
  images: number;
  copies_today: number;
  copies_week: number;
  storage_bytes: number;
  by_kind: Array<[string, number]>;
  top_copied: Entry[];
}

const invoke = (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
  // @tauri-apps/api is bundled via the Tauri runtime on the user's machine.
  // The import must be static so vite can resolve it.
  return import('@tauri-apps/api/core').then((m) => m.invoke(cmd, args));
};

export const api = {
  listEntries: () => invoke('list_entries') as Promise<Entry[]>,
  listFavorites: () => invoke('list_favorites') as Promise<Entry[]>,
  getEntry: (id: number) => invoke('get_entry', { id }) as Promise<Entry | null>,
  setFavorite: (id: number, favorite: boolean) => invoke('set_favorite', { id, favorite }) as Promise<void>,
  deleteEntry: (id: number) => invoke('delete_entry', { id }) as Promise<void>,
  deleteEntries: (ids: number[]) => invoke('delete_entries', { ids }) as Promise<number>,
  addManualEntry: (kind: string, title: string | null, content: string, tags: string | null) =>
    invoke('add_manual_entry', { kind, title, content, tags }) as Promise<Entry>,
  updateEntry: (id: number, data: { kind?: string; title?: string; content?: string; tags?: string; note?: string }) =>
    invoke('update_entry', { id, ...data }) as Promise<Entry>,
  bumpCopyCount: (id: number) => invoke('bump_copy_count', { id }) as Promise<void>,
  copyEntry: (id: number) => invoke('copy_entry', { id }) as Promise<void>,

  getGroups: () => invoke('get_groups') as Promise<Group[]>,
  createGroup: (parentId: number | null, name: string) =>
    invoke('create_group', { parentId, name }) as Promise<Group>,
  renameGroup: (id: number, name: string) => invoke('rename_group', { id, name }) as Promise<void>,
  deleteGroup: (id: number) => invoke('delete_group', { id }) as Promise<void>,
  getEntriesInGroup: (groupId: number) => invoke('get_entries_in_group', { groupId }) as Promise<Entry[]>,
  getGroupEntriesMap: () => invoke('get_group_entries_map') as Promise<Array<[number, number[]]>>,
  assignToGroup: (entryId: number, groupId: number | null) =>
    invoke('assign_to_group', { entryId, groupId }) as Promise<void>,

  getSettings: () => invoke('get_settings') as Promise<AppSettings>,
  setSetting: (key: string, value: string) => invoke('set_setting', { key, value }) as Promise<void>,
  setHotkey: (combo: string) => invoke('set_hotkey', { combo }) as Promise<string>,
  changeStorageDir: (newDir: string) => invoke('change_storage_dir', { newDir }) as Promise<string>,
  pickFolder: () => invoke('pick_folder') as Promise<string | null>,

  getStats: () => invoke('get_stats') as Promise<Stats>,
  clearHistory: () => invoke('clear_history') as Promise<number>,
  clearFavorites: () => invoke('clear_favorites') as Promise<number>,
  exportHistory: () => invoke('export_history') as Promise<string | null>,
  importHistory: () => invoke('import_history') as Promise<number>,
  pauseMonitoring: (paused: boolean) => invoke('pause_monitoring', { paused }) as Promise<void>,
  isMonitoringActive: () => invoke('is_monitoring_active') as Promise<boolean>,
  hideMain: () => invoke('hide_main') as Promise<void>,
  getStorageInfo: () =>
    invoke('get_storage_info') as Promise<{ dir: string; db_size: number; total_size: number }>,
  getForegroundApp: () => invoke('get_foreground_app') as Promise<string | null>,
  getAppVersion: () => invoke('get_app_version') as Promise<string>,
};

/** Convert an entry's stored image path to a webview-loadable URL.
 *  Handles Windows paths (C:\...) via Tauri's asset protocol; in browser
 *  dev mode returns the path unchanged (mock images are data URLs). */
export function entryImageUrl(entry: Entry): string | undefined {
  return convertFileSrcOpt(entry.image_path);
}

/** Subscribe to backend events (entry-added, entries-changed, navigate...). */
export function listen(event: string, handler: (payload: unknown) => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  import('@tauri-apps/api/event').then((m) => {
    if (disposed) return;
    m.listen(event, (e) => handler(e.payload)).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
  }).catch(() => {
    // Not in Tauri (browser dev): ignore silently.
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}
