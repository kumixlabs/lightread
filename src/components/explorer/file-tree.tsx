import { useEffect, useMemo, useState } from "react";
import { FilePlus2, FolderPlus } from "lucide-react";
import { useTranslations } from "use-intl";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuTrigger,
} from "@kumix/ui/motion/context-menu";
import { FileTreeNode, NameInput } from "@/components/explorer/file-tree-node";
import { readDirectory } from "@/lib/tauri-api";
import { markTreeRead, useStore } from "@/stores/app-store";
import type { FileNode } from "@/types";

function filterTree(nodes: FileNode[], query: string): FileNode[] {
  if (!query) return nodes;
  const lower = query.toLowerCase();
  return nodes.reduce<FileNode[]>((acc, node) => {
    if (node.isDir) {
      const children = node.children ? filterTree(node.children, query) : [];
      const nameMatches = node.name.toLowerCase().includes(lower);
      if (nameMatches || children.length > 0) {
        acc.push({ ...node, children: node.children ? children : undefined });
      }
    } else {
      if (node.name.toLowerCase().includes(lower)) {
        acc.push(node);
      }
    }
    return acc;
  }, []);
}

export function FileTree() {
  const t = useTranslations("Sidebar");
  const treeT = useTranslations("Tree");
  const tree = useStore((s) => s.workspace.tree);
  const workspaceSeq = useStore((s) => s.workspaceSeq);
  const loading = useStore((s) => s.workspace.loading);
  const fileSearch = useStore((s) => s.fileSearch);
  const rootPath = useStore((s) => s.workspace.rootPath);
  const rootName = useStore((s) => s.workspace.rootName);

  // Lazy deep index: store tree is depth-1 (children expand lazily into local
  // state, invisible to filterTree). Fetch full tree once, only when the user
  // actually searches.
  // ponytail: depth 8 like Quick Open; incremental FS index if this ever gets slow.
  const treeVersion = useStore((s) => s.workspace.treeVersion);
  const [deepIndex, setDeepIndex] = useState<{
    rootPath: string;
    version: number;
    tree: FileNode[];
  } | null>(null);
  // Keyed on rootPath + version: switching workspaces or mutating the tree invalidates the index.
  const deepTree =
    deepIndex?.rootPath === rootPath && deepIndex?.version === treeVersion ? deepIndex.tree : null;
  useEffect(() => {
    if (!fileSearch.trim() || !rootPath || deepTree) return;
    let cancelled = false;
    markTreeRead();
    readDirectory(rootPath, 8)
      .then((t) => !cancelled && setDeepIndex({ rootPath, version: treeVersion, tree: t }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fileSearch, rootPath, deepTree, treeVersion]);
  const searchTree = fileSearch.trim() ? (deepTree ?? tree) : tree;
  const activeTabId = useStore((s) => s.activeTabId);

  // Switching tabs reveals the file in the tree: expand every ancestor dir.
  useEffect(() => {
    if (!rootPath || !activeTabId) return;
    const root = rootPath.replace(/\\/g, "/").replace(/\/$/, "");
    const file = activeTabId.replace(/\\/g, "/");
    if (!file.startsWith(`${root}/`)) return;
    const parts = file.slice(root.length + 1).split("/");
    const ancestors: string[] = [];
    for (let i = 1; i < parts.length; i++) {
      ancestors.push(`${root}/${parts.slice(0, i).join("/")}`);
    }
    if (ancestors.length === 0) return;
    useStore.setState((s) => {
      const next = new Set(s.expandedDirs);
      let added = false;
      for (const a of ancestors) {
        const posix = a.replace(/\\/g, "/");
        if (!next.has(posix)) {
          next.add(posix);
          added = true;
        }
      }
      return added ? { expandedDirs: next } : {};
    });
  }, [activeTabId, rootPath]);

  const filteredTree = useMemo(() => filterTree(searchTree, fileSearch), [searchTree, fileSearch]);
  const creating = useStore((s) => s.creating);
  const beginCreate = useStore((s) => s.beginCreate);
  const commitCreate = useStore((s) => s.commitCreate);
  const cancelFsEdit = useStore((s) => s.cancelFsEdit);

  const newMenu = (
    <ContextMenuContent ariaLabel={t("workspaceActions")}>
      <ContextMenuLabel>{rootName ?? t("workspaceLabel")}</ContextMenuLabel>
      <ContextMenuItem onSelect={() => rootPath && beginCreate(rootPath, "file")}>
        <FilePlus2 aria-hidden="true" className="size-4" />
        {t("newFile")}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => rootPath && beginCreate(rootPath, "dir")}>
        <FolderPlus aria-hidden="true" className="size-4" />
        {t("newFolder")}
      </ContextMenuItem>
    </ContextMenuContent>
  );

  const isCreatingInRoot =
    creating &&
    rootPath &&
    creating.parentPath.replace(/\\/g, "/").replace(/\/$/, "") ===
      rootPath.replace(/\\/g, "/").replace(/\/$/, "");

  if (loading) {
    return (
      <div className="text-muted-foreground flex items-center justify-center py-8 text-sm">
        {t("loading")}
      </div>
    );
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger className="flex min-h-full flex-1 flex-col">
        <div
          className="flex min-h-full flex-1 flex-col py-1"
          role="tree"
          aria-label={rootName ?? t("filesAria")}
        >
          {isCreatingInRoot && (
            <NameInput
              depth={0}
              placeholder={
                creating.type === "file" ? treeT("filePlaceholder") : treeT("folderPlaceholder")
              }
              onCommit={(n) => commitCreate(n)}
              onCancel={cancelFsEdit}
            />
          )}
          {filteredTree.length === 0 ? (
            <div className="text-muted-foreground flex flex-1 items-center justify-center px-4 py-8 text-center text-sm">
              {fileSearch ? t("noMatches", { query: fileSearch }) : t("noFiles")}
            </div>
          ) : (
            filteredTree.map((node) => (
              <FileTreeNode key={`${workspaceSeq}:${node.path}`} node={node} depth={0} />
            ))
          )}
          <div className="min-h-16 flex-1" />
        </div>
      </ContextMenuTrigger>
      {newMenu}
    </ContextMenu>
  );
}
