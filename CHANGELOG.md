# Changes

## Unreleased

- A phone held sideways, or any short window, gives the slide all the height: the slides are a narrow rail beside it, the deck's row is one line with the zoom and the speaker notes, and notes, comments and versions open beside the slide. The slide is always fitted whole, however little room it has, and so is a slide show's and the presenter view's.
- Deleting slides from a long deck, and undoing it, no longer makes everyone wait: ten slides of a 150-slide template deck go several times faster, and Undo keeps far less in memory.
- Undo of a deleted slide brings it back as it was: it no longer gains empty boxes or loses its links to other slides, and Redo takes it away again, where it said someone else had changed it.
- Several slides deleted at once go together and come back together, with their links to each other, even when one links to another: the delete stopped half way before. If someone changed one of them meanwhile, none goes.
- Undo brings back a slide with a threaded comment or an embedded control, which was lost before, and puts a section's first slide back in its own section.

## 0.1.0

- Decks you and your agents make, kept as `.pptx`: new, from a template, imported or dropped, renamed, deleted and exported, each with a picture of its first slide. With Matter on several computers, each computer's decks are listed under its name.
- A deck's window: the slide list, the slide fitted to the room, speaker notes, comments on a slide, a thing or a part of it, versions with the slides they changed and a compare beside the slide, Hand to agent, and a slide show with a presenter view.
- Your own light edits: text, bold, italic, size and the deck's colours, moving, resizing, turning, duplicating and deleting things, replacing a picture, and reordering, duplicating and deleting slides. Undo takes back only what you did, and says so when an agent changed the same thing since.
- Agents make, read, look at, change and comment on decks with Slides' tools, each change guarded by the slide it read, and keep versions that answer your comments.
- A deck held in another quark shows its first slide live and opens in Slides.
- On a phone the slides are a strip under the slide, and comments and versions open under it.
