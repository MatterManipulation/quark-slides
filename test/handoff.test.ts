// Hand to agent and completion notifications:
// - waits for an open comment (refused with NO_OPEN_COMMENTS otherwise)
// - routes to the agent that made the latest agent version, or Matter's own agent
// - refuses AGENT_CHANGED on drift and AGENT_GONE when the agent is gone
// - carries the deck's gluon, open comments count, selection and attached gluons
// - comments() picks up the hand-off; saveVersion() answers replies, clears the hand-off,
//   and notifies the person ONCE; ordinary edits and saves without a hand-off notify nothing.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HELD_DECK } from "../src/gluon.js";
import { Decks, Tools } from "../src/service.js";
import { edit, layoutId, slides } from "./support.js";

it.effect(
  "hand-off waits for an open comment, carries gluon, selection and attached gluons, and notifies ONCE when finished",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      // Person makes a deck (no agent yet -> hands to Matter's own agent).
      const created = yield* quark.call(Decks.newDeck);
      yield* quark.call(Decks.rename, { deck: created.id, name: "Q4 launch" });
      const outline0 = yield* quark.agent.call(Tools.outline, { deck: created.id });
      const layout = layoutId(outline0.layouts, "Title Only");
      yield* edit(quark, created.id, [{ op: "addSlide", layoutId: layout }]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: created.id })).slides;
      if (!slide) throw new Error("Expected slide");
      const [title] = (yield* quark.agent.call(Tools.read, { deck: created.id, slide: slide.id }))
        .things;

      // Refused while there are no open comments.
      const noComments = yield* quark
        .call(Decks.handOff, { deck: created.id, seen: null, to: "matter" })
        .pipe(Effect.flip);
      expect(noComments.code).toBe("NO_OPEN_COMMENTS");
      expect(quark.agents.messages).toEqual([]);

      // Ordinary edits without a hand-off send zero notifications.
      expect(quark.notified).toEqual([]);

      // Person leaves an open comment and hands off with selection, attached gluon, and note.
      const comment = yield* quark.call(Decks.comment, {
        deck: created.id,
        slide: slide.id,
        ...(title ? { thing: title.id } : {}),
        body: "Shorten the headline.",
      });
      const refGluon = {
        quark: { id: "pdf", installation: "inst-pdf", title: "PDF" },
        kind: "document",
        id: "doc-1",
        title: "Q4 brief",
      };
      yield* quark.call(Decks.handOff, {
        deck: created.id,
        seen: null,
        to: "matter",
        selected: { slide: slide.id, ...(title ? { thing: title.id } : {}) },
        gluons: [refGluon],
        note: "Match the brief's tone.",
      });

      // Matter's own agent is told with the deck gluon, selection, attached gluon, and tool hint.
      expect(quark.agents.messages).toHaveLength(1);
      expect(quark.agents.messages[0]).toMatchObject({ kind: "matter" });
      const msg = quark.agents.messages[0]?.text ?? "";
      expect(msg).toContain("Q4 launch was handed over for revision: 1 open comment.");
      expect(msg).toContain(`{quark: "slides", kind: "${HELD_DECK}", id: "${created.id}"}`);
      expect(msg).toContain(`slide ${slide.id}`);
      if (title) expect(msg).toContain(`thing ${title.id}`);
      expect(msg).toContain(`{quark: "pdf", kind: "document", id: "doc-1"}`);
      expect(msg).toContain(`matter_slides_comments({deck: "${created.id}"})`);

      // Receiving agent reads feedback via comments(): picks up hand-off and gets selection + gluons.
      const feedback = yield* quark.agent.call(Tools.comments, { deck: created.id });
      expect(feedback.comments).toMatchObject([{ id: comment.id, new: true }]);
      expect(feedback.handoff).toMatchObject({
        to: "Matter",
        selected: { slide: slide.id, slideNumber: 1, ...(title ? { thing: title.id } : {}) },
        gluons: [{ quark: "pdf", kind: "document", id: "doc-1", title: "Q4 brief" }],
        note: "Match the brief's tone.",
      });
      const afterPickup = (yield* quark.read(Decks.state)).decks.find(
        (each) => each.id === created.id,
      );
      expect(afterPickup?.handoff?.pickedUp).toBeDefined();

      // Ordinary edit while handed off still sends zero notifications.
      const read = yield* quark.agent.call(Tools.read, { deck: created.id, slide: slide.id });
      yield* quark.agent.call(Tools.edit, {
        deck: created.id,
        read: [{ slide: slide.id, fingerprint: read.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: slide.id } },
          { op: "setSlideNotes", slide: { result: 0 }, text: "Tightened headline." },
        ] as never,
      });
      expect(quark.notified).toEqual([]);

      // Finishing the round via saveVersion answers replies, clears hand-off, and notifies ONCE.
      const finished = yield* quark.agent.call(Tools.saveVersion, {
        deck: created.id,
        note: "Shortened the headline on slide 1.",
        replies: [{ comment: comment.id, body: "Done — tightened to 4 words." }],
      });
      expect(finished.resolved).toEqual([comment.id]);
      expect(
        (yield* quark.read(Decks.state)).decks.find((each) => each.id === created.id)?.handoff,
      ).toBeUndefined();
      expect(quark.notified).toHaveLength(1);
      expect(quark.notified[0]).toMatchObject({
        title: `Q4 launch v${finished.version} is ready`,
        key: `handoff-${created.id}`,
      });
      expect(quark.notified[0]?.body).toContain("Shortened the headline on slide 1.");

      // A second saveVersion after the hand-off is done sends no second notification.
      yield* quark.agent.call(Tools.saveVersion, { deck: created.id, note: "Extra checkpoint" });
      expect(quark.notified).toHaveLength(1);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "agent drift is refused with AGENT_CHANGED, gone agent with AGENT_GONE, takeBack clears, and unchanged hand-back notifies once",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Roadmap" });
      const layout = layoutId(made.layouts, "Title Only");
      yield* edit(quark, made.deck, [{ op: "addSlide", layoutId: layout }]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("Expected slide");
      const comment = yield* quark.call(Decks.comment, {
        deck: made.deck,
        slide: slide.id,
        body: "Check slide 1.",
      });

      const currentDeck = (yield* quark.read(Decks.state)).decks.find(
        (each) => each.id === made.deck,
      );
      const agentId = currentDeck?.agent?.id ?? null;
      expect(agentId).not.toBeNull();

      // Stale `seen` (null instead of the deck's agent) is refused with AGENT_CHANGED.
      const drifted = yield* quark
        .call(Decks.handOff, { deck: made.deck, seen: null, to: "matter" })
        .pipe(Effect.flip);
      expect(drifted.code).toBe("AGENT_CHANGED");

      // Handing off to the deck's outside agent saves the hand-off without telling Matter.
      yield* quark.call(Decks.handOff, { deck: made.deck, seen: agentId, to: "agent" });
      expect(quark.agents.messages).toEqual([]);
      expect(
        (yield* quark.read(Decks.state)).decks.find((each) => each.id === made.deck)?.handoff?.to,
      ).toMatchObject({ id: agentId });

      // takeBack clears the hand-off without notifying.
      yield* quark.call(Decks.takeBack, { deck: made.deck });
      expect(
        (yield* quark.read(Decks.state)).decks.find((each) => each.id === made.deck)?.handoff,
      ).toBeUndefined();
      expect(quark.notified).toEqual([]);

      // Simulate a quark agent whose conversation is gone (as after a restart).
      const file = join(quark.dataDir, "library.json");
      const kept = JSON.parse(yield* Effect.promise(() => readFile(file, "utf8")));
      const goneId = `quark-agent:00000000-0000-4000-8000-000000000000/writer/${"0".repeat(32)}`;
      kept.data.decks[0].agent = {
        id: goneId,
        kind: "quark",
        name: "writer",
        quark: { id: "code", title: "Code" },
      };
      yield* Effect.promise(() => writeFile(file, JSON.stringify(kept)));
      yield* quark.restart;

      const refused = yield* quark
        .call(Decks.handOff, { deck: made.deck, seen: goneId, to: "agent" })
        .pipe(Effect.flip);
      expect(refused.code).toBe("AGENT_GONE");
      expect(refused.message).toBe("writer in Code is gone.");
      const afterGone = (yield* quark.read(Decks.state)).decks.find(
        (each) => each.id === made.deck,
      );
      expect(afterGone?.handoff).toBeUndefined();
      expect(afterGone?.agent?.gone).toBe(true);

      // Person chooses Matter's agent instead, then agent replies unchanged: true.
      yield* quark.call(Decks.handOff, { deck: made.deck, seen: goneId, to: "matter" });
      expect(quark.agents.messages).toHaveLength(1);
      const back = yield* quark.agent.call(Tools.saveVersion, {
        deck: made.deck,
        note: "Slide 1 already matches the figures.",
        unchanged: true,
        replies: [{ comment: comment.id, body: "Verified accurate." }],
      });
      expect(back.unchanged).toBe(true);
      expect(back.resolved).toEqual([comment.id]);
      expect(
        (yield* quark.read(Decks.state)).decks.find((each) => each.id === made.deck)?.handoff,
      ).toBeUndefined();
      expect(quark.notified).toHaveLength(1);
      expect(quark.notified[0]?.title).toContain("Roadmap");
      expect(quark.notified[0]?.body).toContain("Slide 1 already matches the figures.");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
