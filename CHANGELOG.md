# Changes

## Unreleased

- On a phone the slides are the page: under each other at the screen's full width, with a deck's name, comments and everything else in the head and the bar. The toolbar, the zoom, the notes and the strip of small slides are gone from it.
- Tap a slide to have it alone: tap words to edit them where they are, with bold, italic, size and colour in the bar, swipe to the next slide, pinch to look closer. A swipe no longer moves what is under the finger.
- Ask for a change from the bar: your words go to the agent that made the deck, as a comment on the slide you are at, handed over at once.
- A long deck stays light on a phone: only the slides near the screen are drawn.
- Presenting on a phone fills the screen with the slide. A swipe up shows its speaker notes, and Back ends it.
- The decks on a phone are two covers across with New deck in the bar. Hold one for its menu; importing and templates are behind the "…". Back brings them back where you left them.
- On a phone a comment, the speaker notes and a deck's new name are written in a sheet over the slide, and comments and versions are a page of their own. A tap on a comment goes to its slide, a tap on a version compares it, and the bar there keeps a version under a name you give it.
- An empty title or text box says "Tap to add title" under a finger.
- What you type on a phone isn't lost: a comment, a reply or a request you leave with Back is there when you come back to it, until you send it or press Cancel.
- Hold a slide on a phone for Move up and Move down.
- On a phone's sharp screen a slide is whole to its right edge: its background, wide pictures and tables no longer stop short of it, and page numbers, logos, handles and comment marks there stand where they belong.
- A part marked on a slide you have zoomed and scrolled is the part you drew, and the comment marks and the format bar stay with the slide as it scrolls.
- A comment on what is selected is on it when it is in a group, or is a group. It went to the whole slide, and an agent's comment on a group had its dot in the slide's corner.
- On an iPhone, Back, Matter's mark, the "…" and Present answer a tap while a slide is alone, also after a pinch. A swipe from the screen's left edge goes Back from any slide.

## 0.3.0

- An agent makes everyday changes to a deck from the Slides skill alone, without first reading the whole list of edit steps, which is also 40% shorter.
- An agent looks at up to eight slides in one call, on one sheet, instead of one call and one full picture for each. A slide of large photos comes as a JPEG, where its picture could be too large to send.
- Agents see what is inside a group: its words, tables and pictures, text there that overflows its box, and how to change them, and can comment on any of it. A comment's dot sits on its thing in a group too. They are also told when a picture's file is missing from the deck.
- Bringing a .pptx in tells an agent its slides and layouts at once, which every agent asked for next.
- An export that fails no longer adds a version to the deck, and exporting a .pptx to a folder's path says to give a file instead of offering to replace the folder.
- When an agent's edit is refused, it says what to give: the values a field takes, the file that isn't a picture, the cell a table's text needs. A bullet type that doesn't exist is refused instead of changing nothing, a name several decks share answers their ids, and a version that isn't there says where they're listed.

## 0.2.0

- A phone held sideways, or any short window, gives the slide all the height: the slides are a narrow rail beside it, the deck's row is one line with the zoom and the speaker notes, and notes, comments and versions open beside the slide. The slide is always fitted whole, however little room it has, and so is a slide show's and the presenter view's.
- A change to a deck saves much faster, most of all with many photos, and holds up your other decks far less: only what changed is written anew. A deck with a very large blank picture opens again after a change; before, it could be lost.
- Slides starts at once however many decks it keeps, where a few hundred large ones used to keep it from opening. Ctrl+K catches up in the background: a second or two after a start, and about a second after you stop changing a deck. An agent's list of decks no longer opens each one.
- Slides takes much less memory with many decks: the page of decks no longer opens each one for its cover, which is kept beside the deck and drawn again only when the deck or Slides changes.
- An open deck stays light however long you work on it: each edit sends its windows only what changed, where it sent every earlier edit again. It matters most on a phone or another computer.
- A deck opens with half the download, and a new version of it downloads next to nothing: the dots on the slides changed since the last version no longer fetch that version's whole file, which a deck of photos on a phone or another computer waited for.
- Presenting a deck of photos, or comparing its versions, no longer takes more memory each time. A save that fails leaves no unfinished file beside the deck.
- In a long session, a deck no longer goes back to “Opening…” now and then as you work: your place in the text, what you selected, the slide you're on and your Undo stay.
- Moving through a long deck is quick: showing another slide no longer lays out every picture in the slide list again, which took about half a second a slide in a deck of 100.
- A conversation with many slide cards stays quick while an agent edits: a card draws its slide again only while it is scrolled into view and only when its slide changed, and one that couldn't be drawn tries again instead of staying on "Drawing slide…".
- Commenting on a changed deck, handing it to an agent, exporting it and saving a version take far less time on a long deck, and hold up your other decks less. Restoring a version takes less time too.
- Typing on a slide with a picture as its background, and changing to one, no longer waits for the background, which the slide list also draws smoother.
- A long deck saves as quickly after you or your agents have changed all of its slides as after one.
- Dragging and typing in a long deck are smoother on screens of ordinary density.
- Speaker notes can be written in any deck: one that never had notes, as many made by other programs, took none, and words typed on a slide just before them weren't saved either. Notes a damaged slide can't hold say so, and the rest is saved.
- An agent's save that answers many comments is quick in a large library too: the library is written once for all of them. Deleting a deck no longer sends every deck and comment again to each open window.
- Typing goes on in every deck while an agent exports a deck's slides as pictures; it could wait more than a second. Deleting the deck meanwhile no longer spoils the pictures.
- Deleting slides from a long deck, and undoing it, no longer makes everyone wait: ten slides of a 150-slide template deck go several times faster, and Undo keeps far less in memory.
- Undo of a deleted slide brings it back as it was: it no longer gains empty boxes or loses its links to other slides, and Redo takes it away again, where it said someone else had changed it.
- Moving, pasting or deleting up to 1,000 things at once is saved, and so is its Undo. More than 500 was refused, and Try saving again sent the same again.
- Undo takes back a row or column you added to a table also once you typed in it. It was refused as someone else's change, and so were undoing anything before it and deleting the slide.
- Redo puts a copied, pasted or new thing back where it was, in its group and behind what was in front of it, rather than in front of everything.
- Several slides deleted at once go together and come back together, with their links to each other, even when one links to another: the delete stopped half way before. If someone changed one of them meanwhile, none goes.
- Undo brings back a slide with a threaded comment or an embedded control, which was lost before, and puts a section's first slide back in its own section.
- A slide with a picture you just pasted or replaced can be deleted at once, and Undo of duplicating it works. Both could be refused as someone else's change.
- A chart, SmartArt, an embedded file or a link you paste is saved whole, with a chart's workbook, and a duplicated chart is one of its own. Pasted ones were lost from the saved deck, though the window still showed them.
- Paste works right after a click on another slide in the slide list: what you copied or cut goes on that slide. It did nothing until you clicked the slide itself.

## 0.1.0

- Decks you and your agents make, kept as `.pptx`: new, from a template, imported or dropped, renamed, deleted and exported, each with a picture of its first slide. With Matter on several computers, each computer's decks are listed under its name.
- A deck's window: the slide list, the slide fitted to the room, speaker notes, comments on a slide, a thing or a part of it, versions with the slides they changed and a compare beside the slide, Hand to agent, and a slide show with a presenter view.
- Your own light edits: text, bold, italic, size and the deck's colours, moving, resizing, turning, duplicating and deleting things, replacing a picture, and reordering, duplicating and deleting slides. Undo takes back only what you did, and says so when an agent changed the same thing since.
- Agents make, read, look at, change and comment on decks with Slides' tools, each change guarded by the slide it read, and keep versions that answer your comments.
- A deck held in another quark shows its first slide live and opens in Slides.
- On a phone the slides are a strip under the slide, and comments and versions open under it.
