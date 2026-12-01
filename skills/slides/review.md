# Review with the person

## Show and comment

- `matter_slides_show` opens the deck in Slides' window, at a slide if given.
- `matter_slides_comment` leaves the person a comment on a slide, a thing on it (`thing`, its id) or a part of it (`region`, in points), for a question or to point at a change. It can carry gluons from `matter_gluons`. A comment sits on the latest kept version: when your changes since weren't kept yet, Slides keeps them as a new version for it. So save your version before you comment, and its note names what you changed.
- Comments live in Slides, not in the `.pptx`.

## Hand-offs

When the person hands a deck over ("Hand to agent"), read `matter_slides_comments` first: it picks up the hand-off and gives the open comments, the gluons they attached, what they had selected and their note.

1. Make what they ask, and look at each slide you changed.
2. Finish with `matter_slides_save_version`: a note for the person, and `replies` answering the comments you dealt with (each resolved unless `resolve: false`). Nothing to change? `unchanged: true` with a note.
3. That ends the hand-off and tells the person once.

Outside a hand-off, `matter_slides_reply` answers one comment, resolves it or opens it again, or replies and resolves in one call.

## Gluons

A deck is a gluon of kind `held-deck`. Given `{quark: "slides", kind: "held-deck", id}` on a message, board, project or thread, read it with `matter_slides_outline({deck: id})` and `matter_slides_read`. The tools that make or change a deck attach its gluon themselves.

## Versions, library and export

- `matter_slides_save_version` keeps the deck as its next version with a note; each version names the slides changed since the one before.
- `matter_slides_versions` lists kept versions; `matter_slides_restore` restores an earlier version (keeping the current state as a version first).
- `matter_slides_rename` renames a deck in Slides' library; `matter_slides_duplicate` copies it into a new deck; `matter_slides_remove` deletes a deck once the person confirms; `matter_slides_take_back` clears an active hand-off.
- `matter_slides_export` writes the `.pptx` where the person wants it, keeps it as a version, and answers the written `bytes`. With `as: "png"` it writes pictures instead: one slide's to a `.png` file, or every slide's into a folder (`01.png`, `02.png`…). It never writes over a file unless you give `replace: true`, and then the person is asked first, shown each file by name.
