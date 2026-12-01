import { problemOf } from "@matter/sdk";
import type { QuarkClient } from "@matter/sdk/window";
import { useCall } from "@matter/sdk/window";
import { Icon } from "@matter/ui";
import { type DragEvent, useState } from "react";
import { Decks } from "../src/service.js";

/** Whether a drag carries files. */
const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
const isDeck = (file: File) => /\.(pptx|potx)$/i.test(file.name);

/** A .pptx or .potx dropped on the window comes in as a deck, then `opened` shows it. While one
 * is dragged over, the window says where it goes; a drop of anything else says it isn't one,
 * until the person dismisses it or drops again. */
export function useDeckDrop(client: QuarkClient, opened: (deck: string) => void) {
  const importing = useCall(Decks.importFile);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<{ message: string; guidance?: string }>();
  // A failed import is said until dismissed: the call keeps its problem until it runs again.
  const [dismissed, setDismissed] = useState<unknown>();
  const handlers = {
    onDragOver(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave(event: DragEvent) {
      if (
        event.currentTarget === event.target ||
        !event.currentTarget.contains(event.relatedTarget as Node)
      )
        setOver(false);
    },
    async onDrop(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      setOver(false);
      setProblem(undefined);
      const file = [...event.dataTransfer.files].find(isDeck);
      if (!file) {
        setProblem({ message: "That isn't a PowerPoint deck. Drop a .pptx or a .potx." });
        return;
      }
      try {
        const path = await client.placeFile(file);
        const made = await importing.run({ path });
        if (made.ok) opened(made.value.id);
      } catch (error) {
        setProblem(problemOf(error));
      }
    },
  };
  const shown = over && (
    <div className="slides-drop" aria-hidden="true">
      <span>
        <Icon name="file" />
        Drop to bring the deck into Slides
      </span>
    </div>
  );
  const failed = problem ?? (importing.problem === dismissed ? undefined : importing.problem);
  const dismiss = () => {
    setProblem(undefined);
    setDismissed(importing.problem);
  };
  return { handlers, shown, problem: failed, dismiss, busy: importing.busy };
}
