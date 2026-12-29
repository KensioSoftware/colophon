import { readdir } from "node:fs/promises";
import path from "node:path";

import { mapConcurrent } from "../pool.js";
import type { ContentFile, ContentOptions } from "../types.js";
import { defaultContentExtensions, readContentFile } from "./read.js";

/**
 * How many content files a walk holds open at once.
 *
 * `readFile` keeps its file open across several trips through the libuv thread
 * pool. Starting every read together therefore opens the whole tree, and a
 * tree of tens of thousands of files can use up the operating system's file
 * table.
 *
 * The pool has four threads by default, and 32 reads keep it busy with room
 * for a larger one. The number is also well below the 256 open files a macOS
 * shell allows a process by default. It is separate from `generate`'s
 * `concurrency`, which follows the number of CPUs because rendering is bound
 * by them.
 */
export const maxOpenFiles = 32;

/**
 * Options for {@link walkContent}: everything a project can say about reading
 * its own content, plus the directory to read it from. Only `dir` is required.
 */
export interface WalkOptions extends ContentOptions {
  /** Root directory to search recursively for content files. */
  readonly dir: string;
}

/**
 * Find the content files under `dir`, in directory order.
 *
 * The recursion needs no limit of its own. `readdir` opens, lists and closes a
 * directory in one job on the libuv thread pool, so the pool already caps how
 * many are open at once.
 */
async function collectContentFiles(
  dir: string,
  extensions: readonly string[],
): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });

  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        return collectContentFiles(entryPath, extensions);
      }

      if (
        entry.isFile() &&
        extensions.some((extension) => entry.name.endsWith(extension))
      ) {
        return [entryPath];
      }

      return [];
    }),
  );

  return nested.flat();
}

/**
 * Walk a content tree, read each file's frontmatter with `gray-matter`, and
 * return the files that image props can be built for. This is the host-project
 * concern of finding content and reading frontmatter, kept separate from
 * rendering.
 */
export async function walkContent(
  options: WalkOptions,
): Promise<ContentFile[]> {
  const extensions = options.extensions ?? defaultContentExtensions;
  const filePaths = await collectContentFiles(options.dir, extensions);

  const files = await mapConcurrent(filePaths, maxOpenFiles, async (filePath) =>
    readContentFile(filePath, options.dir, options),
  );

  return files.filter((file): file is ContentFile => file !== undefined);
}
