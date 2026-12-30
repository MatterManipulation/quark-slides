import { useCall } from "@matter/sdk/window";
import { ProblemNotice, WindowDock } from "@matter/ui";
import { Decks } from "../../src/service.js";
import { useDraft } from "./drafts.js";

/** The bar of a deck's versions: keeps the deck as it is now, under a name if one is given. */
export function KeepDock({ deck }: { deck: string }) {
  const keeping = useCall(Decks.saveVersion);
  const [note, setNote] = useDraft(`version/${deck}`);
  const keep = async () => {
    const words = note.trim();
    const kept = await keeping.run({ deck, ...(words ? { note: words } : {}) });
    if (kept.ok) setNote("");
  };
  return (
    <>
      <ProblemNotice problem={keeping.problem} />
      <WindowDock
        label="Keep a version"
        lead={{
          label: "Keep version",
          icon: "add",
          ...(note.trim() ? {} : { quiet: true }),
          busy: keeping.busy,
          onSelect: () => void keep(),
        }}
      >
        <input
          className="slides-bar-field"
          aria-label="What this version is"
          placeholder="What this version is"
          enterKeyHint="done"
          autoComplete="off"
          maxLength={200}
          value={note}
          onChange={(event) => setNote(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) void keep();
          }}
        />
      </WindowDock>
    </>
  );
}
