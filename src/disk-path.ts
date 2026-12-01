// What a caller may name as a file: an absolute path on this computer's own disks. As Matter's
// own `isDiskPath` reads it (the kit's `disk.ts`, which it doesn't export): on Windows a
// drive's path, never a network share's (`\\host\share`), since even looking at one hands that
// host the person's Windows credentials. Checked before any file system call.
import { isAbsolute } from "node:path";
import * as Effect from "effect/Effect";
import { PathNotAbsolute, PathOnNetwork } from "./errors.js";

const DRIVE = /^[A-Za-z]:[\\/]/;
const SHARE = /^[\\/]{2}/;

/** `path` if it is a file's absolute path on this computer's disks, else why not. */
export const diskPath = (
  path: string,
  platform: string = process.platform,
): Effect.Effect<string, PathNotAbsolute | PathOnNetwork> => {
  if (platform === "win32") {
    if (SHARE.test(path)) return Effect.fail(new PathOnNetwork({ path }));
    if (!DRIVE.test(path) || path.includes("\0")) return Effect.fail(new PathNotAbsolute({ path }));
    return Effect.succeed(path);
  }
  return isAbsolute(path) && !path.includes("\0")
    ? Effect.succeed(path)
    : Effect.fail(new PathNotAbsolute({ path }));
};
