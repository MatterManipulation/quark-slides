// The picture the page draws: a PNG, and a JPEG only where the ask lets a large one be.
import { afterEach, expect, it, vi } from "vitest";
import { draw } from "../ui/pageAsks.js";

afterEach(() => vi.unstubAllGlobals());

it("a picture is a PNG, and a JPEG only past the size the ask gives", async () => {
  class Drawn {
    src = "";
    decode = async () => {};
  }
  const bytes: Record<string, string> = { "image/png": "a large png", "image/jpeg": "jpeg" };
  const canvas = {
    getContext: () => ({ drawImage: () => {} }),
    toBlob: (done: (blob: Blob) => void, type: string) => done(new Blob([bytes[type] ?? ""])),
  };
  vi.stubGlobal("Image", Drawn);
  vi.stubGlobal("document", { createElement: () => canvas });
  const ask = { id: "1", svg: "<svg></svg>", fonts: [], pictures: [], width: 2, height: 1 };
  const drawn = async (pngMost?: number) =>
    atob(await draw({ fileUrl: (path) => path }, { ...ask, ...(pngMost ? { pngMost } : {}) }));
  // An export's file is a PNG whatever its size.
  expect(await drawn()).toBe("a large png");
  expect(await drawn(100)).toBe("a large png");
  expect(await drawn(5)).toBe("jpeg");
});
