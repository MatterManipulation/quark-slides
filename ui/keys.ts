// Keys as the person's system names them: ⌘ on a Mac, Ctrl elsewhere.

const onMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Cmd or Ctrl with `key` (and Shift), as `Tooltip`'s `shortcut` takes it. */
export const withMod = (key: string, shift = false) =>
  onMac
    ? { label: `${shift ? "⇧" : ""}⌘${key}`, keys: `Meta+${shift ? "Shift+" : ""}${key}` }
    : {
        label: `Ctrl+${shift ? "Shift+" : ""}${key}`,
        keys: `Control+${shift ? "Shift+" : ""}${key}`,
      };
/** The key that deletes a selected thing, as the person's keyboard marks it. */
export const deleteKey = onMac
  ? { label: "⌫", keys: "Backspace" }
  : { label: "Del", keys: "Delete" };
