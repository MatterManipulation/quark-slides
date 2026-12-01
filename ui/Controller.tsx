import { type QuarkViewProps, useCall, useLive } from "@matter/sdk/window";
import { Suspense, useEffect, useEffectEvent } from "react";
import { Pages, type PictureAsk } from "../src/service.js";
import { draw } from "./pageAsks.js";

/** The computer's own window's work: each picture of a slide the backend asks for, drawn
 * once. Matter mounts it only in its own window of its computer. */
export function Controller({ client }: QuarkViewProps) {
  return (
    <Suspense fallback={null}>
      <Asked client={client} />
    </Suspense>
  );
}

function Asked({ client }: QuarkViewProps) {
  const { pictures } = useLive(Pages.asks);
  return (
    <>
      {pictures.map((ask) => (
        <Answer key={ask.id} ask={ask} client={client} />
      ))}
    </>
  );
}

function Answer({ ask, client }: { ask: PictureAsk } & QuarkViewProps) {
  const drew = useCall(Pages.drew);
  const failed = useCall(Pages.failed);
  const run = useEffectEvent((signal: AbortSignal) => {
    draw(client, ask).then(
      (png) => {
        if (!signal.aborted) void drew.run({ ask: ask.id, png });
      },
      (error: unknown) => {
        if (!signal.aborted)
          void failed.run({
            ask: ask.id,
            message: error instanceof Error ? error.message : String(error),
          });
      },
    );
  });
  useEffect(() => {
    const stop = new AbortController();
    run(stop.signal);
    return () => stop.abort();
  }, []);
  return null;
}
