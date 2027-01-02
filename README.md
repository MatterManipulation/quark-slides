<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/icon-dark.svg">
    <img src=".github/readme/icon-light.svg" width="72" height="72" alt="">
  </picture>
</p>

<h1 align="center">Slides</h1>

<p align="center">
  Decks you and your agents make, in PowerPoint’s format.<br>
  A quark for <a href="https://mattermanipulation.com">Matter</a>: get it in Matter’s <b>Marketplace</b>.
</p>

<p align="center">
  <img src=".github/readme/decks.png" alt="Slides with ten decks, each shown by its first slide: tardigrades, slime mould, time crystals, zombie ants and more">
</p>

Point at a slide and say what should change, and an agent makes the next version. Present the deck, or export a `.pptx` that opens in PowerPoint.

## Your decks

Your decks sit in one place, each with a picture of its first slide. **New deck** makes a blank deck of one slide. **From a template** starts one from a `.pptx` or `.potx` you choose, and **Import** brings in a deck to update. The file you chose is never written. On a computer you can also drop a `.pptx` on the window. Or ask your agent for a deck.

## Point at what should change

Open **Comments** from the deck's row. Select a thing on the slide and press **+**, or choose **Comment on a part of the slide** and drag over it. Then say what should change.

When your comments are ready, press **Hand to agent**. They go to the agent that made the deck's last version, or to Matter's agent. While the agent works, the button says so, and **Take back** ends it.

![A tardigrade deck open with two comments beside it: a box drawn round the tardigrade, and “Make the tardigrade the hero: larger, and nearer the middle”](screenshots/2-comments.png)

## See what changed

**Versions** lists every version with the slides it changed. Its compare button shows the slide as that version kept it, beside the slide now. **Restore** asks first, and keeps what the deck was.

![Versions open beside the deck, comparing the title slide as version 2 kept it with the slide now, its title shortened to “Back from space”](screenshots/3-compare.png)

## Change it yourself

Fix a typo, move a box or put the slides in order. Click a thing to select it: the bar over it makes all its text bold, italic, larger, smaller or another of the deck's colours, and duplicates or deletes it. Click again, or press Enter, to type in it. Drag a thing to move it, its handles to resize or turn it. Drag slides in the list to reorder them, and select several with Shift or Ctrl.

Undo takes back only what you did. When an agent changed the same thing since, it says so and leaves it.

On a phone the slides are the page, under each other. Tap one to have it alone, tap its words to edit them, and swipe to the next. The bar presents, and asks the deck's agent for a change in your words. Everything else is behind the "…", and comments and versions are the page beside.

In a narrow window the slides are a strip under the slide, and comments and versions open under it. In a short one they are a narrow rail beside the slide, which gets all the height. The zoom and the speaker notes are then in the deck's row, and notes, comments and versions open beside the slide.

## Present it, or take it to PowerPoint

**Present** shows the slides on black. Arrow keys, a tap or a swipe move between them. **Presenter view** adds your notes, the next slide and a timer.

![Presenter view: the slide on the left, and on the right the next slide, a timer at 0:06 and the speaker's notes](screenshots/4-presenter.png)

**Export**, in the deck's row, makes a `.pptx` that opens in PowerPoint and imports into Google Slides.

## Keep it beside other work

Hold a deck in another quark, on a Draw board or beside a Code thread. It shows its first slide, follows each change, and opens in Slides with a press.

![A Draw board called Science night holding two decks, Tardigrades and Zombie Ants, beside a note: “Open with the tardigrade, close on the ants”](screenshots/5-on-a-board.png)

## What your agent can do

- Make a deck, blank or from your template's layouts, theme and fonts, or bring in one to update.
- Read a deck's slides, change only what you pointed at, and look at each slide as you see it.
- Read your comments, answer them, and keep a version that names the slides it changed.
- Show you a slide in Slides' window.

## Limits

- Native charts and effects (glow, soft edge, reflection, 3D) aren't drawn in Slides. They stay in the file as they were, and PowerPoint shows them. Agents draw new charts as pictures.
- You can't add shapes, text boxes or tables by hand, or edit a table's cells: ask the agent.
- A slide show fills the window and keeps Matter's title row.
- Another computer's deck can't be exported from this window: export it from that computer's Slides.
- Opening a `.pptx` from your file manager doesn't open Slides yet: import or drop it into the window.
- Google Slides turns native charts into pictures and swaps fonts it doesn't have.

## Built on EigenPal's PPTX Editor

Slides reads, changes and writes decks with [EigenPal's PPTX Editor](https://github.com/eigenpal/pptx-editor), copied into `engine/` and changed there to fit Matter. Text is measured with [HarfBuzz](https://harfbuzz.github.io) and open fonts made to the widths of PowerPoint's own, so text in PowerPoint's common fonts wraps as it does there. `THIRD-PARTY-NOTICES.md` holds their licences.
