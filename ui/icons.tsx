// Slides' own glyphs, in Matter's 24-unit grid and stroke, for what Matter's registry hasn't.
import { IconFrame } from "@matter/ui";

type Glyph = { className?: string; label?: string };

export const MinusIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M5 12h14" />
  </IconFrame>
);

export const PlusIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M12 5v14M5 12h14" />
  </IconFrame>
);

export const PresentIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M8 5.5v13l10-6.5z" />
  </IconFrame>
);

export const RedoIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M15 14l5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </IconFrame>
);

export const UndoIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </IconFrame>
);

export const PictureIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <rect x="3.5" y="5" width="17" height="14" rx="2" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="M20.5 16l-5-5-8.5 8" />
  </IconFrame>
);

export const BoldIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" />
  </IconFrame>
);

export const ItalicIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M11 5h7M6 19h7M14.5 5l-5 14" />
  </IconFrame>
);

export const SmallerIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M4 18l4.5-11 4.5 11M5.8 14h5.4M16 12h5" />
  </IconFrame>
);

export const LargerIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M3 19l5-13 5 13M5 15h6M18.5 9v6M15.5 12h6" />
  </IconFrame>
);

export const ColourIcon = ({ swatch, ...props }: Glyph & { swatch: string | undefined }) => (
  <IconFrame {...props}>
    <path d="M7 15l5-11 5 11M8.8 11h6.4" />
    <rect
      x="4"
      y="18"
      width="16"
      height="3"
      rx="1"
      className="slides-swatch-bar"
      style={{ fill: swatch ?? "currentColor", stroke: "none" }}
    />
  </IconFrame>
);

export const CompareIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <rect x="3.5" y="5" width="7" height="14" rx="1.5" />
    <rect x="13.5" y="5" width="7" height="14" rx="1.5" />
  </IconFrame>
);

export const NotesIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M5 6h14M5 10h14M5 14h9" />
  </IconFrame>
);

/** A comment: a speech bubble, for counts of comments and the comment toggle. */
export const CommentIcon = (props: Glyph) => (
  <IconFrame {...props}>
    <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-7.5L7 20.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z" />
  </IconFrame>
);
