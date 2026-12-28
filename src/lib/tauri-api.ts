import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openPath as openExternal, openUrl as openExternalUrl } from "@tauri-apps/plugin-opener";

import { detectFileType } from "@/lib/file-types/registry";
import { basename, extname } from "@/lib/utils";
import type { FileNode, LoadedFile } from "@/types";

interface RustFileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  children?: RustFileEntry[];
}

function convertNode(entry: RustFileEntry): FileNode {
  return {
    name: entry.name,
    path: entry.path,
    isDir: entry.is_dir,
    size: entry.size,
    children: entry.children?.map(convertNode),
  };
}

export async function readDirectory(path: string, maxDepth: number = 0): Promise<FileNode[]> {
  const entries = await invoke<RustFileEntry[]>("read_directory", { path, depth: 0, maxDepth });
  return entries.map(convertNode);
}

async function readTextFile(path: string) {
  return invoke<[string, NonNullable<LoadedFile["encoding"]>]>("read_text_file", { path });
}

export async function readTextFileLossy(path: string): Promise<string> {
  return invoke<string>("read_text_file_lossy", { path });
}

export async function getFileMetadata(path: string, statOnly = false) {
  return invoke<{
    size: number;
    is_dir: boolean;
    is_binary: boolean;
    modified: number | null;
    extension: string | null;
  }>("get_file_metadata", { path, statOnly });
}

export async function fileExists(path: string): Promise<boolean> {
  return invoke<boolean>("file_exists", { path });
}

export async function getCliArgs(): Promise<string[]> {
  return invoke<string[]>("get_cli_args");
}

/** Grant asset-protocol access to a user-opened path (file or folder). */
export async function grantAssetScope(
  path: string,
  isDir: boolean,
  recursive = false,
): Promise<void> {
  await invoke("grant_asset_scope", { path, isDir, recursive });
}

export async function startFileWatch(path: string, recursive = false): Promise<void> {
  await invoke("start_file_watch", { path, recursive });
}

/** Create an empty file. Fails if it already exists. */
export async function createFile(path: string): Promise<void> {
  await invoke("create_file", { path });
}

/** Create an empty directory. */
export async function createDir(path: string): Promise<void> {
  await invoke("create_dir", { path });
}

/** Rename/move a file or directory. Fails if target exists. */
export async function renamePath(from: string, to: string): Promise<void> {
  await invoke("rename_path", { from, to });
}

/** Move a file or directory to the OS trash (recoverable). */
export async function deletePath(path: string): Promise<void> {
  await invoke("delete_path", { path });
}

export async function stopFileWatch(path: string): Promise<void> {
  await invoke("stop_file_watch", { path });
}

export async function stopAllWatches(): Promise<void> {
  await invoke("stop_all_watches");
}

export interface SearchMatch {
  path: string;
  line: number;
  text: string;
}

export async function searchInProject(
  root: string,
  query: string,
  caseSensitive: boolean = false,
): Promise<SearchMatch[]> {
  return invoke<SearchMatch[]>("search_in_project", { root, query, caseSensitive });
}

export function writeTextFile(
  path: string,
  contents: string,
  encoding: LoadedFile["encoding"] = "utf8",
  expected?: [number, number],
) {
  return invoke<[number, number | null]>("write_text_file", { path, contents, encoding, expected });
}

export async function pickFile(): Promise<string | null> {
  const result = await openDialog({
    multiple: false,
    directory: false,
  });
  return typeof result === "string" ? result : null;
}

export async function pickSavePath(defaultName: string): Promise<string | null> {
  return saveDialog({ defaultPath: defaultName });
}

export async function pickFolder(): Promise<string | null> {
  const result = await openDialog({
    directory: true,
    multiple: false,
  });
  return typeof result === "string" ? result : null;
}

export async function openInDefaultApp(target: string): Promise<void> {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) {
    await openExternalUrl(target);
    return;
  }
  await openExternal(target);
}

/** Open untrusted Markdown web/mail links only; blocks local/UNC paths and dangerous schemes. */
export async function openSafeExternalUrl(href: string): Promise<void> {
  if (!/^(https?|mailto):/i.test(href)) return;
  await openExternalUrl(href);
}

export const isDevBuild = import.meta.env.DEV;

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function readAppConfig(): Promise<string | null> {
  return invoke<string | null>("read_app_config");
}

export async function writeAppConfig(content: string): Promise<void> {
  return invoke<void>("write_app_config", { content });
}

export async function supportsInAppUpdates(): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>("supports_in_app_updates").catch(() => false);
}

export async function getCacheSize(): Promise<number | null> {
  return isTauri() ? invoke<number | null>("cache_size") : null;
}

export function clearCache(): Promise<void> {
  return invoke<void>("clear_cache");
}

export async function resetWindowState(): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("reset_window_state");
}

/** Sync the custom maximize button's physical client rect with the Win32
 * Snap Layout hit-test overlay (no-op on non-Windows hosts and plain browsers). */
export async function setMaximizeButtonRect(rect: {
  left: number;
  top: number;
  right: number;
  bottom: number;
}): Promise<void> {
  if (!isTauri()) return;
  await invoke<void>("set_maximize_button_rect", { rect }).catch(() => {});
}

export async function loadFile(path: string): Promise<LoadedFile> {
  const name = basename(path);
  const ext = extname(path);
  const typeDef = detectFileType(name);
  const meta = await getFileMetadata(path);

  const isStreamable =
    typeDef.category === "image" || typeDef.category === "svg" || typeDef.category === "media";

  if (meta.is_binary && !isStreamable) {
    return {
      path,
      name,
      content: "",
      size: meta.size,
      extension: ext,
      viewerType: "unsupported",
      category: "unsupported",
      modified: meta.modified ?? undefined,
    };
  }

  if (typeDef.viewer === "image" || typeDef.viewer === "media") {
    return {
      path,
      name,
      content: "",
      size: meta.size,
      extension: ext,
      viewerType: typeDef.viewer,
      category: typeDef.category,
      modified: meta.modified ?? undefined,
    };
  }

  let content: string;
  let encoding: LoadedFile["encoding"];
  let lossy = false;
  try {
    [content, encoding] = await readTextFile(path);
  } catch (err) {
    if (String(err) !== "encoding_error") throw err;
    content = await readTextFileLossy(path);
    lossy = true;
  }

  const LARGE_FILE_THRESHOLD = 10 * 1024 * 1024;
  let truncated = false;
  if (content.length > LARGE_FILE_THRESHOLD) {
    content = content.slice(0, LARGE_FILE_THRESHOLD);
    truncated = true;
  }

  return {
    path,
    name,
    content,
    size: meta.size,
    extension: ext,
    viewerType: typeDef.viewer,
    language: typeDef.language,
    category: typeDef.category,
    modified: meta.modified ?? undefined,
    truncated,
    encoding,
    lossy,
  };
}
