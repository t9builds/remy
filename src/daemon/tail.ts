/** Follows a file as lines are appended to it; the daemon reads the hooks' events this way. */
import { readFileSync, statSync } from "node:fs";

/** Calls `onLine` with each line appended to `path` from now on, checking every `everyMs`; follows the file when it's rotated. */
export function tailLines(path: string, onLine: (line: string) => void, everyMs = 2_000) {
  let seenSize = 0;
  let offset = 0;
  /** The line that ends at `offset`. A rotation keeps the newest lines, so this is where to go on after one. */
  let last = Buffer.alloc(0);

  /** The complete lines after `offset`, which moves past them. Reads the whole file: rotation keeps it to a few MB. */
  const fresh = (): string[] => {
    let data: Buffer;
    try {
      const { size } = statSync(path);
      if (size === seenSize) return [];
      data = readFileSync(path);
      seenSize = size;
    } catch {
      return [];
    }
    if (!data.subarray(Math.max(0, offset - last.length), offset).equals(last)) {
      const at = data.lastIndexOf(last);
      offset = at === -1 ? 0 : at + last.length;
    }
    const end = data.lastIndexOf("\n") + 1;
    if (end <= offset) return [];
    const lines = data.toString("utf8", offset, end).split("\n").filter(Boolean);
    offset = end;
    last = Buffer.from(data.subarray(data.subarray(0, end - 1).lastIndexOf("\n") + 1, end));
    return lines;
  };

  fresh(); // only lines from now on
  return setInterval(() => {
    for (const l of fresh()) onLine(l);
  }, everyMs);
}
