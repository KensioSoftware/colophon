import { renameSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { assertArrayLength, assertNumberBetween } from "@kensio/smartass";
import { describe, it, onTestFinished } from "vitest";

import { maxOpenFiles, walkContent } from "./walk.js";

const postCount = maxOpenFiles * 3;

/** Write a directory of posts that all have the same title. */
async function writePosts(dir: string, title: string): Promise<void> {
  await mkdir(dir);
  await Promise.all(
    Array.from({ length: postCount }, (_, index) =>
      writeFile(
        path.join(dir, `${String(index)}.md`),
        `---\ntitle: ${title}\n---\n`,
      ),
    ),
  );
}

describe("walkContent over more files than it opens at once", () => {
  it("holds no more files open than the limit", async () => {
    // Given a link to a directory with more posts than the limit, and a second
    // link to the same posts with different contents.
    const root = await mkdtemp(path.join(tmpdir(), "colophon-walk-limit-"));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    await writePosts(path.join(root, "before"), "before");
    await writePosts(path.join(root, "after"), "after");
    const dir = path.join(root, "content");
    const replacement = path.join(root, "replacement");
    await symlink("before", dir);
    await symlink("after", replacement);

    // When the second link replaces the first as soon as one post has been
    // read. A file already open keeps its old contents, and a file opened later
    // has the new ones. The rename is atomic, so every path stays readable.
    let hasSwapped = false;
    const files = await walkContent({
      dir,
      defaultTemplate: "card",
      props: ({ title }) => {
        if (!hasSwapped) {
          hasSwapped = true;
          renameSync(replacement, dir);
        }
        return { title };
      },
    });

    // Then the old contents came only from the files open at that moment.
    assertArrayLength(files, postCount);
    const opened = files.filter((file) => file.props["title"] === "before");
    assertNumberBetween(opened.length, 1, maxOpenFiles);
  });
});
