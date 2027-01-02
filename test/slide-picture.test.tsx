// @vitest-environment jsdom
// A slide's picture carries its own faces. WebKit paints it before they are ready, and not again.
import { testClient } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { SlidePreview } from "../src/model.js";
import { SlideSvg } from "../ui/SlideSvg.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => vi.restoreAllMocks());

const preview = (words: string): SlidePreview => ({
  ...{ deck: "d1", name: "Harbour", slideCount: 1, slideId: "256", slideNumber: 1 },
  svg: `<svg xmlns="http://www.w3.org/2000/svg"><text>${words}</text></svg>`,
  ...{ fonts: [], pictures: [], width: 640, height: 360 },
});

it("a slide's picture is painted once it is whole, and stays while the next one loads", async () => {
  let made = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:test/${++made}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = (words: string) =>
    act(async () =>
      root.render(<SlideSvg client={testClient()} preview={preview(words)} alt="Harbour" />),
    );
  const picture = () => {
    const at = host.querySelector("img");
    if (!at) throw new Error("no picture");
    return at;
  };
  const loads = () => act(async () => picture().dispatchEvent(new Event("load")));

  await draw("Open day");
  expect(picture().style.visibility).toBe("hidden");
  await loads();
  expect(picture().style.visibility).toBe("");

  await draw("Open week");
  expect(picture().src).toBe("blob:test/2");
  expect(picture().style.visibility).toBe("");

  // Taken away, the next is a new picture, and waits as the first did.
  await act(async () =>
    root.render(<SlideSvg client={testClient()} preview={{ ...preview(""), svg: "" }} alt="" />),
  );
  expect(host.querySelector("img")).toBeNull();
  await draw("Open day");
  expect(picture().style.visibility).toBe("hidden");

  act(() => root.unmount());
  host.remove();
});
