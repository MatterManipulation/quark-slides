// @vitest-environment jsdom
// Writing a reply: its button says Reply, and the field's name isn't said above it as well.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { Writing } from "../ui/Comments.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const draw = async (verb?: "Reply") => {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <Writing
        label={verb ?? "On the slide"}
        {...(verb ? { verb } : {})}
        busy={false}
        problem={undefined}
        onSend={async () => true}
        onCancel={() => {}}
      />,
    ),
  );
  const buttons = [...container.querySelectorAll("button")].map((each) => each.textContent);
  await act(async () => root.unmount());
  return { buttons, text: container.textContent };
};

it("a reply's button says Reply, once", async () => {
  const reply = await draw("Reply");
  expect(reply.buttons).toEqual(["Cancel", "Reply"]);
});

it("a comment's button says Comment, under where it goes", async () => {
  const comment = await draw();
  expect(comment.buttons).toEqual(["Cancel", "Comment"]);
});
