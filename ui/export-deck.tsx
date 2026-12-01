import { problemOf } from "@matter/sdk";
import { type QuarkClient, useCall } from "@matter/sdk/window";
import { ConfirmModal } from "@matter/ui";
import { useEffect, useState } from "react";
import type { DeckRecord } from "../src/model.js";
import { Decks } from "../src/service.js";
import { FLEETING_MS } from "./Dismissable.js";

/** Whether this platform's native save chooser already asks before replacing an existing file:
 * macOS and Windows desktop choosers do, so Slides never asks twice there; Linux's GTK chooser
 * and Matter's remote/phone chooser do not, so Slides asks once itself. */
export function chooserAsksToReplace(
  platform = typeof navigator === "undefined" ? "" : navigator.platform,
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
  remote = false,
): boolean {
  if (remote) return false;
  if (/iPhone|iPad|iPod|Android/i.test(userAgent)) return false;
  return /Mac|Win/i.test(platform) || /Macintosh|Windows/i.test(userAgent);
}

/** The file's own name from a path on any platform. */
export const baseName = (path: string) => path.split(/[\\/]/).at(-1) || path;

/** Exports a deck through `client.pickSaveFile`: on platforms whose chooser doesn't confirm
 * overwrites, tries without `replace` first and asks once ("Replace <name>?") on `FILE_EXISTS`.
 * After a successful export keeps one quiet fleeting line with the file's name. */
export function useExportDeck(
  client: Pick<QuarkClient, "pickSaveFile"> | undefined,
  fileName: (deckName: string) => string,
  remote = false,
) {
  const calling = useCall(Decks.exportFile);
  const [asking, setAsking] = useState<{ deck: string; path: string; name: string }>();
  const [exported, setExported] = useState<{ name: string; at: number }>();
  const [problem, setProblem] = useState<{ message: string; guidance?: string }>();

  useEffect(() => {
    if (!exported) return;
    const timer = setTimeout(() => setExported(undefined), FLEETING_MS);
    return () => clearTimeout(timer);
  }, [exported]);

  const exportDeck = async (deck: Pick<DeckRecord, "id" | "name">) => {
    if (!client) return;
    setProblem(undefined);
    setExported(undefined);
    setAsking(undefined);
    try {
      const path = await client.pickSaveFile({
        title: "Export deck",
        extensions: ["pptx"],
        suggestedName: fileName(deck.name),
      });
      if (!path) return;
      const replace = chooserAsksToReplace(undefined, undefined, remote);
      const ran = await calling.run({
        deck: deck.id,
        path,
        ...(replace ? { replace: true } : {}),
      });
      if (ran.ok) {
        setExported({ name: baseName(path), at: Date.now() });
        return;
      }
      if (!replace && ran.problem?.code === "FILE_EXISTS") {
        setAsking({ deck: deck.id, path, name: baseName(path) });
        return;
      }
      if (ran.problem) setProblem(ran.problem);
    } catch (error) {
      setProblem(problemOf(error));
    }
  };

  const confirmReplace = async () => {
    if (!asking) return;
    const { deck, path, name } = asking;
    setAsking(undefined);
    const ran = await calling.run({ deck, path, replace: true });
    if (ran.ok) setExported({ name, at: Date.now() });
    else if (ran.problem) setProblem(ran.problem);
  };

  const modal = asking ? (
    <ConfirmModal
      title={`Replace ${asking.name}?`}
      body="A file with that name already exists there."
      destructive
      confirmLabel="Replace"
      onCancel={() => setAsking(undefined)}
      onConfirm={() => void confirmReplace()}
    />
  ) : null;

  return {
    busy: calling.busy,
    problem,
    dismissProblem: () => setProblem(undefined),
    notice: exported ? `Exported ${exported.name}` : undefined,
    exportDeck,
    modal,
  };
}
