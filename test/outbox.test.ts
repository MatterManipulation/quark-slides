// The window's outbox: a batch keeps its change id each time it goes, so the deck's computer
// applies it once, and one that may have run never merges into later edits.
import { beforeEach, describe, expect, it } from "vitest";
import type { PersonEdit } from "../src/model.js";
import { outbox, type Send } from "../ui/outbox.js";

type Asked = Parameters<Send>[0];
type Answer = Awaited<ReturnType<Send>>;

const notes = (text: string): PersonEdit => ({ kind: "notes", slide: "256", text });
const lost: Answer = { outcome: "unknown", problem: { message: "The call was cut." } as never };
const done: Answer = { outcome: "answered", ok: true, value: { epoch: "e1", revision: 1 } };

/** A computer's call that holds each ask until the test answers it. */
const held = () => {
  const asked: { input: Asked; answer: (ran: Answer) => void }[] = [];
  const send: Send = (input) =>
    new Promise((answer) => {
      asked.push({ input, answer });
    });
  return { asked, send };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the outbox", () => {
  beforeEach(() => outbox.reset());

  it("sends a batch whose answer was lost again with its change id, and alone", async () => {
    const { asked, send } = held();
    outbox.put("here", "deck", [notes("First")], send);
    // The person types on while the first batch is out.
    outbox.put("here", "deck", [notes("Second")], send);
    const first = asked[0]?.input;
    expect(first?.changeId).toEqual(expect.any(String));

    asked[0]?.answer(lost);
    await settle();
    expect(asked[1]?.input).toEqual(first);

    // Lost again: it waits, said, and Try saving again sends it as it was, not with "Second".
    asked[1]?.answer(lost);
    await settle();
    expect(outbox.lane("here", "deck").failed).toBeDefined();
    outbox.retry("here", "deck");
    expect(asked[2]?.input).toEqual(first);

    asked[2]?.answer(done);
    await settle();
    const next = asked[3]?.input;
    expect(next?.edits).toEqual([notes("Second")]);
    expect(next?.changeId).not.toBe(first?.changeId);
  });
});
