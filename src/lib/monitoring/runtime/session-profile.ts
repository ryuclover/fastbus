import { createWriteStream } from "node:fs";
import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

type Archive = NodeJS.ReadableStream & {
  directory(path: string, destination: false): void;
  finalize(): Promise<void>;
};
const archiver = require("archiver") as (
  format: string,
  options: unknown,
) => Archive;
const unzipper = require("unzipper") as {
  Open: {
    buffer(data: Buffer): Promise<{
      files: { path: string; type: string; uncompressedSize: number }[];
    }>;
  };
};

/**
 * Exclude disposable caches and process locks, not authentication/storage state. The extension
 * and model caches matter beyond size: .crx files are zip archives, and their raw bytes inside our
 * archive make the streaming extractor used by RemoteAuth stop early ("unexpected end of file").
 */
export function includeProfilePath(root: string, candidate: string) {
  const path = relative(root, candidate);
  if (
    path.startsWith(`..${sep}`) ||
    path === ".." ||
    resolve(candidate) !== resolve(root, path)
  )
    return false;
  return !path
    .split(sep)
    .some((part) =>
      /^(?:Cache|Code Cache|GPUCache|GrShaderCache|ShaderCache|DawnGraphiteCache|Crashpad|BrowserMetrics|Singleton.*|LOCK|lockfile|DevToolsActivePort|component_crx_cache|extensions_crx_cache|WidevineCdm|ZxcvbnData|optimization_guide_model_store|OptGuideOnDeviceModel|screen_ai|Safe Browsing)$/.test(
        part,
      ),
    );
}
export async function assertSessionArchive(archive: Buffer) {
  const zip = await unzipper.Open.buffer(archive);
  const files = zip.files.filter(
    (file) => file.type === "File" && file.uncompressedSize > 0,
  );
  for (const directory of ["Default/IndexedDB/", "Default/Local Storage/"]) {
    if (!files.some((file) => file.path.startsWith(directory)))
      throw new Error("SESSION_BACKUP_INCOMPLETE");
  }
  for (const file of zip.files) {
    if (
      file.path.includes("\\") ||
      file.path.startsWith("/") ||
      file.path.split("/").includes("..") ||
      /^[a-z]:/i.test(file.path)
    )
      throw new Error("SESSION_BACKUP_INVALID");
  }
}
const LOCKED = new Set(["EBUSY", "EPERM", "EACCES"]);
/**
 * Copies the live profile. On Windows, Chromium keeps some files (cookie database) locked while it
 * runs; those are skipped instead of failing the whole backup. The archive is still verified for
 * IndexedDB and Local Storage, which is what the WhatsApp session actually needs.
 */
export async function copyProfile(
  from: string,
  to: string,
  filter: (path: string) => boolean,
  copy: typeof copyFile = copyFile,
  skipped: string[] = [],
) {
  await mkdir(to, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    if (!filter(source)) continue;
    const target = join(to, entry.name);
    if (entry.isDirectory())
      await copyProfile(source, target, filter, copy, skipped);
    else if (entry.isFile())
      try {
        await copy(source, target);
      } catch (error) {
        if (!LOCKED.has((error as NodeJS.ErrnoException).code || ""))
          throw error;
        skipped.push(source);
      }
  }
  return skipped;
}
export async function archiveSessionProfile(
  profile: string,
  stage: string,
  archivePath: string,
) {
  // All paths are supplied by RemoteAuth under its private runtime directory.
  const root = dirname(resolve(profile));
  if (
    !resolve(stage).startsWith(root + sep) ||
    !resolve(archivePath).startsWith(root + sep) ||
    resolve(profile) === resolve(stage) ||
    resolve(stage).startsWith(resolve(profile) + sep)
  )
    throw new Error("Invalid profile staging directory");
  await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  await mkdir(stage, { recursive: true, mode: 0o700 });
  await copyProfile(profile, stage, (source) =>
    includeProfilePath(profile, source),
  );
  const archive = archiver("zip", { zlib: { level: 1 } });
  const output = createWriteStream(archivePath, { mode: 0o600 });
  await new Promise<void>((done, fail) => {
    output.once("close", done);
    output.once("error", fail);
    archive.once("error", fail);
    archive.pipe(output);
    archive.directory(stage, false);
    void archive.finalize().catch(fail);
  });
  return archivePath;
}
