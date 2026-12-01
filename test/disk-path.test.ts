// A path a caller names is one on this computer's own disks, checked before any file system
// call: on Windows a network share's is refused, since looking at one sends the share the
// person's credentials.
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";
import { diskPath } from "../src/disk-path.js";

const codeOf = (path: string, platform: string) => {
  const checked = diskPath(path, platform).pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(error.code)),
  );
  return Effect.runSync(checked);
};

it("refuses a Windows network share's path, however it is spelled", () => {
  expect(codeOf("\\\\host\\share\\deck.pptx", "win32")).toBe("PATH_ON_NETWORK");
  expect(codeOf("//host/share/deck.pptx", "win32")).toBe("PATH_ON_NETWORK");
  expect(codeOf("\\\\?\\UNC\\host\\share\\deck.pptx", "win32")).toBe("PATH_ON_NETWORK");
});

it("takes a drive's path on Windows and refuses one without a drive", () => {
  expect(codeOf("C:\\Users\\sam\\deck.pptx", "win32")).toBe("ok");
  expect(codeOf("D:/decks/deck.pptx", "win32")).toBe("ok");
  expect(codeOf("\\Users\\sam\\deck.pptx", "win32")).toBe("PATH_NOT_ABSOLUTE");
  expect(codeOf("deck.pptx", "win32")).toBe("PATH_NOT_ABSOLUTE");
});

it("takes an absolute path elsewhere", () => {
  expect(codeOf("/home/sam/deck.pptx", "linux")).toBe("ok");
  expect(codeOf("deck.pptx", "darwin")).toBe("PATH_NOT_ABSOLUTE");
});
