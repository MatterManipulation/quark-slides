// Notifications for the person, fitted to Matter's limits. A refused notification
// (notifications off, or rate-limited) is logged and never fails a saved change.
import { NOTIFICATION_LIMITS } from "@matter/sdk";
import { type Notification, Person } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";

export interface Announcement extends Omit<Notification, "title"> {
  readonly about: string;
  readonly title: (about: string) => string;
}

const oneLine = (text: string) => text.replace(/\s|\p{Cc}/gu, " ").trim();

const fitCodePoints = (text: string, max: number) => {
  const points = Array.from(text);
  return points.length <= max ? text : `${points.slice(0, Math.max(1, max - 1)).join("")}…`;
};

const fittedTitle = ({ about, title }: Pick<Announcement, "about" | "title">) => {
  const clean = oneLine(about) || "Deck";
  const room = Math.max(8, NOTIFICATION_LIMITS.titleChars - Array.from(title("")).length);
  return fitCodePoints(title(fitCodePoints(clean, room)), NOTIFICATION_LIMITS.titleChars);
};

/** Tells the person of a finished hand-off. Never fails the caller on refusal. */
export const announce = ({ about, title, body, ...notification }: Announcement) =>
  Person.notify({
    ...notification,
    title: fittedTitle({ about, title }),
    ...(body ? { body: fitCodePoints(body.trim(), NOTIFICATION_LIMITS.bodyChars) } : {}),
  }).pipe(
    Effect.catch((refused) =>
      Effect.logWarning("The saved change's notification was refused").pipe(
        Effect.annotateLogs({ code: refused.code }),
      ),
    ),
  );
