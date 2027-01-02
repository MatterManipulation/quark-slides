import { useCall } from "@matter/sdk/window";
import {
  ActionMenu,
  Button,
  HandRow,
  Icon,
  ListState,
  ProblemNotice,
  relativeTime,
  TextField,
  Tooltip,
  useActionMenu,
  useInHand,
  useNow,
} from "@matter/ui";
import { useState } from "react";
import type { DeckRecord, VersionRecord } from "../src/model.js";
import { Decks } from "../src/service.js";

const WHY: Readonly<Record<VersionRecord["reason"], string>> = {
  created: "Made",
  imported: "Brought in",
  asked: "Kept",
  export: "Exported",
  "hand-off": "Handed to an agent",
  comment: "Commented on",
  restored: "Restored",
};

/** A failure worth saying: the person's own No to restoring isn't one. */
export const said = <P extends { readonly code?: string }>(problem: P | undefined) =>
  problem?.code === "DECLINED" ? undefined : problem;

const byWhom = ({ by }: VersionRecord) => (by === "person" ? "You" : by);

/** The deck's kept versions, newest first, each with the slides it changed: compare one with
 * the slide shown, restore one (it asks), or keep the deck as it is now (in the hand from the
 * bar, `KeepDock`). */
export function Versions({
  deck,
  comparing,
  onCompare,
}: {
  deck: DeckRecord;
  comparing: number | undefined;
  onCompare(version: number | undefined): void;
}) {
  const keeping = useCall(Decks.saveVersion);
  const restoring = useCall(Decks.restore);
  const [note, setNote] = useState("");
  const now = useNow();
  const hand = useInHand();
  const versions = [...deck.versions].reverse();
  if (hand)
    return (
      <div className="slides-versions">
        <ProblemNotice problem={said(restoring.problem)} />
        {versions.length === 0 ? (
          <ListState>No versions kept yet</ListState>
        ) : (
          versions.map((version, at) => (
            <VersionRow
              key={version.n}
              version={version}
              now={now}
              onCompare={() => onCompare(version.n)}
              onRestore={
                at === 0
                  ? undefined
                  : () => void restoring.run({ deck: deck.id, version: version.n })
              }
            />
          ))
        )}
      </div>
    );
  return (
    <div className="slides-versions">
      <form
        className="slides-keep"
        onSubmit={async (event) => {
          event.preventDefault();
          const made = await keeping.run({
            deck: deck.id,
            ...(note.trim() ? { note: note.trim() } : {}),
          });
          if (made.ok) setNote("");
        }}
      >
        <TextField
          size="sm"
          aria-label="What this version is"
          placeholder="What this version is"
          value={note}
          maxLength={200}
          onChange={(event) => setNote(event.currentTarget.value)}
        />
        <Button size="xs" type="submit" busy={keeping.busy}>
          Keep version
        </Button>
      </form>
      <ProblemNotice problem={keeping.problem ?? said(restoring.problem)} />
      {versions.length === 0 ? (
        <ListState>No versions kept yet</ListState>
      ) : (
        <ol className="slides-version-list">
          {versions.map((version, at) => {
            const when = Date.parse(version.at);
            const latest = at === 0;
            return (
              <li
                key={version.n}
                className="slides-version"
                data-comparing={comparing === version.n || undefined}
              >
                <div className="slides-version-line">
                  <span className="slides-version-n">v{version.n}</span>
                  <span className="slides-version-why">{version.note ?? WHY[version.reason]}</span>
                </div>
                <div className="slides-version-meta">
                  {byWhom(version)}
                  {Number.isFinite(when) && (
                    <time dateTime={version.at}> · {relativeTime(when, now)}</time>
                  )}
                  {version.changedSlides.length > 0 &&
                    ` · ${version.changedSlides.length} slide${version.changedSlides.length === 1 ? "" : "s"} changed`}
                </div>
                <div className="slides-version-acts">
                  <Tooltip
                    label={
                      comparing === version.n
                        ? "Stop comparing"
                        : `Compare v${version.n} with the slide shown`
                    }
                  >
                    <Button
                      size="xs"
                      aria-label={
                        comparing === version.n ? "Stop comparing" : `Compare v${version.n}`
                      }
                      icon={<Icon name="splitVertical" />}
                      active={comparing === version.n}
                      onClick={() => onCompare(comparing === version.n ? undefined : version.n)}
                    />
                  </Tooltip>
                  {!latest && (
                    <Tooltip label={`Make the deck v${version.n} again; it asks first`}>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`Restore version ${version.n}`}
                        busy={restoring.busy}
                        onClick={() => void restoring.run({ deck: deck.id, version: version.n })}
                      >
                        Restore…
                      </Button>
                    </Tooltip>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** A version in the hand: a tap compares it, and Restore is in its menu. */
function VersionRow({
  version,
  now,
  onCompare,
  onRestore,
}: {
  version: VersionRecord;
  now: number;
  onCompare(): void;
  /** Nothing for the latest, which the deck is. */
  onRestore: (() => void) | undefined;
}) {
  const menu = useActionMenu({ disabled: !onRestore });
  const when = Date.parse(version.at);
  const name = version.note ?? WHY[version.reason];
  return (
    <div {...menu.target}>
      <HandRow
        name={name}
        line={[
          `v${version.n}`,
          byWhom(version),
          ...(Number.isFinite(when) ? [relativeTime(when, now)] : []),
        ].join(" · ")}
        onClick={onCompare}
        end={
          onRestore && (
            <Button
              {...menu.button}
              variant="ghost"
              aria-label={`Options for v${version.n}`}
              icon={<Icon name="more" />}
            />
          )
        }
      />
      <ActionMenu
        menu={menu}
        label={`Options for v${version.n}`}
        name={name}
        detail={`v${version.n}`}
        groups={[
          [
            { label: "Compare", icon: "splitVertical", onSelect: onCompare },
            ...(onRestore
              ? [{ label: "Restore…", icon: "history" as const, onSelect: onRestore }]
              : []),
          ],
        ]}
      />
    </div>
  );
}
