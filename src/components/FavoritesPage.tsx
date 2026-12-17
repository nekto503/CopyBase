// Favorites page: group tree on the left (nested groups), entries on the right.

import { useMemo, useState } from "react";
import { FolderPlus, Folder, Pencil, Trash2, Star, ChevronRight, ChevronDown } from "lucide-react";

import type { Entry, Group } from "../api";
import { TilesGrid, type ViewMode } from "./TilesGrid";
import { EmptyState } from "./ui";
import { kindLabel, matchesQuery } from "../lib";

interface Props {
  groups: Group[];
  entriesByGroup: Map<number, Entry[]>;
  allFavorites: Entry[];
  query: string;
  mode: ViewMode;
  selectedId: number | null;
  multiMode?: boolean;
  multiSelected?: Set<number>;
  onToggleMulti?: (id: number) => void;
  onCreateGroup: (parent: number | null, name: string) => void;
  onRenameGroup: (id: number, name: string) => void;
  onDeleteGroup: (id: number) => void;
  onOpen: (id: number) => void;
  onCopy: (id: number) => void;
  onStar: (id: number, favorite: boolean) => void;
  onDelete: (id: number) => void;
}

interface TreeNode {
  group: Group | null; // null → root "Все избранное"
  children: TreeNode[];
  count: number;
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

function buildTree(groups: Group[], entriesByGroup: Map<number, Entry[]>): TreeNode[] {
  const nodes = new Map<number, TreeNode>();
  for (const g of groups) {
    nodes.set(g.id, { group: g, children: [], count: entriesByGroup.get(g.id)?.length ?? 0 });
  }
  const roots: TreeNode[] = [];
  for (const g of groups) {
    const node = nodes.get(g.id)!;
    if (g.parent_id != null && nodes.has(g.parent_id)) {
      nodes.get(g.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function FavoritesPage(props: Props) {
  const { groups, entriesByGroup, allFavorites, query, mode, selectedId, multiMode, multiSelected, onToggleMulti } = props;
  const [selectedGroup, setSelectedGroup] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [creatingIn, setCreatingIn] = useState<number | null | "root" | null>(null);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");

  const tree = useMemo(() => buildTree(groups, entriesByGroup), [groups, entriesByGroup]);

  const entries = (selectedGroup == null ? allFavorites : entriesByGroup.get(selectedGroup) ?? []).filter(
    (e) => matchesQuery(e, query)
  );

  const renderNode = (node: TreeNode, depth: number): JSX.Element => {
    const g = node.group!;
    const isSel = selectedGroup === g.id;
    const isOpen = !collapsed.has(g.id);
    return (
      <div key={g.id}>
        <div
          className={`group-node ${isSel ? "on" : ""}`}
          style={{ paddingLeft: 10 + depth * 16 }}
          onClick={() => setSelectedGroup(g.id)}
        >
          <button
            className="gmenu"
            style={{
              background: "none",
              display: "grid",
              placeItems: "center",
              color: "inherit",
              width: 18,
              height: 18,
            }}
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed((c) => {
                const n = new Set(c);
                if (n.has(g.id)) n.delete(g.id);
                else n.add(g.id);
                return n;
              });
            }}
          >
            {node.children.length > 0 &&
              (isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />)}
          </button>
          <Folder size={14} />
          {renaming === g.id ? (
            <input
              autoFocus
              value={renameText}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  props.onRenameGroup(g.id, renameText.trim() || g.name);
                  setRenaming(null);
                }
                if (e.key === "Escape") setRenaming(null);
              }}
              onBlur={() => setRenaming(null)}
              style={{
                background: "var(--surface-2)",
                border: "1px solid var(--accent-line)",
                borderRadius: 5,
                padding: "1px 6px",
                fontSize: 12.5,
                width: 130,
                outline: "none",
              }}
            />
          ) : (
            <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{g.name}</span>
          )}
          <span className="gcount">{node.count || ""}</span>
          {renaming !== g.id && (
            <span className="gmenu" style={{ display: "flex", gap: 2 }}>
              <button
                className="tact"
                title="Переименовать"
                onClick={(e) => {
                  e.stopPropagation();
                  setRenaming(g.id);
                  setRenameText(g.name);
                }}
              >
                <Pencil size={12} />
              </button>
              <button
                className="tact"
                title="Создать вложенную группу"
                onClick={(e) => {
                  e.stopPropagation();
                  setCreatingIn(g.id);
                  setNewName("");
                }}
              >
                <FolderPlus size={12} />
              </button>
              <button
                className="tact del"
                title="Удалить группу"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onDeleteGroup(g.id);
                }}
              >
                <Trash2 size={12} />
              </button>
            </span>
          )}
        </div>
        {isOpen && node.children.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  return (
    <div className="fav-layout">
      <div className="group-pane">
        <div
          className={`group-node ${selectedGroup == null ? "on" : ""}`}
          onClick={() => setSelectedGroup(null)}
        >
          <Star size={14} />
          Все избранное
          <span className="gcount">{allFavorites.length || ""}</span>
        </div>

        {tree.map((n) => renderNode(n, 0))}

        {(creatingIn === "root" || creatingIn === null) && (
          <div className="gtree-actions">
            <button className="btn sm ghost" onClick={() => setCreatingIn("root")}>
              <FolderPlus size={13} /> Новая группа
            </button>
          </div>
        )}

        {creatingIn === "root" && (
          <div style={{ padding: "8px 8px 0" }}>
            <input
              autoFocus
              value={newName}
              placeholder="Название группы"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newName.trim()) {
                  props.onCreateGroup(null, newName.trim());
                  setCreatingIn(null);
                  setNewName("");
                }
                if (e.key === "Escape") setCreatingIn(null);
              }}
              style={{
                width: "100%",
                background: "var(--surface-2)",
                border: "1px solid var(--accent-line)",
                borderRadius: 7,
                padding: "6px 9px",
                fontSize: 12.5,
                outline: "none",
              }}
            />
          </div>
        )}
        {typeof creatingIn === "number" && (
          <div style={{ padding: "8px 8px 0" }}>
            <input
              autoFocus
              value={newName}
              placeholder="Название вложенной группы"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newName.trim()) {
                  props.onCreateGroup(creatingIn, newName.trim());
                  setCreatingIn(null);
                  setNewName("");
                }
                if (e.key === "Escape") setCreatingIn(null);
              }}
              style={{
                width: "100%",
                background: "var(--surface-2)",
                border: "1px solid var(--accent-line)",
                borderRadius: 7,
                padding: "6px 9px",
                fontSize: 12.5,
                outline: "none",
              }}
            />
          </div>
        )}
      </div>

      <div style={{ overflowY: "auto", padding: "14px 18px 90px", minWidth: 0 }}>
        <div className="content-head">
          <span className="content-title">
            {selectedGroup == null
              ? "Избранное"
              : groups.find((g) => g.id === selectedGroup)?.name ?? "Группа"}
          </span>
          <span className="content-sub">
            {entries.length} {plural(entries.length, "запись", "записи", "записей")}
          </span>
        </div>
        {entries.length === 0 ? (
          <EmptyState
            title="В этой группе пока пусто"
            hint="Отмечайте записи звёздочкой и распределяйте их по группам — важное всегда будет под рукой."
          />
        ) : (
          <TilesGrid
            entries={entries}
            mode={mode}
            selectedId={selectedId}
            multiMode={multiMode}
            multiSelected={multiSelected}
            onToggleMulti={onToggleMulti}
            onOpen={props.onOpen}
            onCopy={props.onCopy}
            onStar={props.onStar}
            onDelete={props.onDelete}
          />
        )}
      </div>
    </div>
  );
}
