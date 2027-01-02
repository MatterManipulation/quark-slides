// `skills/slides/operations.md`, written from `OPERATIONS`: a test holds the file to this.
import { type Field, type Fields, GROUPS, OPERATIONS, type Operation } from "./operations.js";

const INTRO = `# Operations

\`matter_slides_edit\` runs its steps in order, all or none. Give each existing slide the steps change, with the fingerprint you read, in \`read\`: a change to one it doesn't name refuses the whole edit (\`SLIDES_UNREAD\`), naming the slides to read, and one changed since you read it too (\`SLIDE_CHANGED\`). \`read\` is optional only when the steps change no existing slide, such as only adding slides. A step on a layout, master or theme needs no fingerprint in \`read\`, though it changes every slide that uses it. A step is \`{op, ...fields}\`; \`*\` marks a required field. Any step may take \`ref: "name"\`: what it answers comes back under that name, and a later step points at what it found or made with \`{ref: "name"}\`, the value of every slide, thing, layout and master field. To change what exists, find it first:

\`[{"op":"getSlide","key":{"id":"256"},"ref":"s"}, {"op":"getShape","container":{"ref":"s"},"key":{"id":"5"},"ref":"t"}, {"op":"setText","shape":{"ref":"t"},"text":"New words"}]\`

The answer's \`results\` hold, by ref (else the step's index), what steps answered: a new slide's id, a new thing's \`{id, slide}\`, a read's value, a count. Writes answer nothing there. A field an operation doesn't take is refused, naming the fields it takes.

Lengths are points from the slide's top left; positions count from 0; colours are \`#RRGGBB\`. Shared fields:
- \`key\`: \`{id}\` as \`read\` gives it, or \`{index}\`.
- \`span\` \`{start*, length*}\`: part of a thing's text, all of it when absent; offsets count the text as \`setText\` took it, each paragraph break one character.
- \`cell\` \`{row*, column*}\`: one table cell (for reads and \`setText\`).
- \`cell\` (range, on writes: \`setFill\`, \`setFont\`, \`setParagraph\`, \`setTableCellBorder\`, \`setTableCellMargins\`, \`setTableCellAnchor\`): one cell \`{row, column}\`, a row \`{row, rowCount?}\`, a column \`{column, columnCount?}\`, a block \`{row, column, rowCount, columnCount}\`, or \`{all: true}\`.
- \`orNull\`: true answers null where nothing is found, instead of refusing.
`;

/** Docs the intro already says for every field. */
const SAID = new Set(["", "Points.", "From 0.", "`#RRGGBB`"]);

/** The operations whose example says more than their line does. */
const SHOWN = new Set([
  "setTitle",
  "setBackground",
  "setTransition",
  "addShape",
  "setShape",
  "setFont",
  "setTextFrame",
  "replaceColor",
  "styleTable",
  "setTableCellBorder",
]);

const all = Object.entries(OPERATIONS) as [string, Operation][];

/** The fields or kinds an object field holds. */
const inside = (spec: Field) => (spec.shared ? undefined : (spec.fields ?? spec.kinds));

/** What several operations take, by the name of the first field that holds it: said once. */
const common = new Map<object, { name: string; spec: Field }>();
const met = new Map<object, { name: string; spec: Field }>();
for (const [, operation] of all)
  for (const [name, spec] of Object.entries(operation.fields)) {
    const held = inside(spec);
    if (!held) continue;
    const first = met.get(held);
    if (first) common.set(held, first);
    else met.set(held, { name, spec });
  }

const note = ({ doc }: Field) => (SAID.has(doc) ? "" : ` (${doc.replace(/\.$/, "")})`);

/** Each field by name, `*` if required, with what it means where that adds something, and what
 * an object holds unless `common` or `kindLines` says it. */
const listed = (fields: Fields): string =>
  Object.entries(fields)
    .filter(([name]) => name !== "orNull")
    .map(([name, spec]) => {
      const star = spec.required ? "*" : "";
      if (spec.shared) return `${name}${star}`;
      const held = inside(spec);
      const once = held && common.get(held);
      const as = once && once.name !== name ? ` ${once.name}` : "";
      const own = spec.fields && !once ? ` {${listed(spec.fields)}}` : "";
      return `${name}${star}${as}${note(spec)}${own}`;
    })
    .join(", ");

const kindLines = ({ kinds = {} }: Field) =>
  Object.entries(kinds).map(([kind, fields]) => {
    const rest = listed(fields);
    return `  - ${kind}${rest ? `: ${rest}` : ""}`;
  });

const entry = (name: string, operation: Operation): string => {
  const fields = listed(operation.fields);
  const own = Object.values(operation.fields).filter(
    (spec) => spec.kinds && !common.has(spec.kinds),
  );
  return [
    `- **${name}**${fields ? ` ${fields}` : ""}: ${operation.does}`,
    ...own.flatMap(kindLines),
    ...(SHOWN.has(name) ? [`  \`${JSON.stringify(operation.example)}\``] : []),
  ].join("\n");
};

export const operationsDoc = (): string => {
  const shapes = [...common.values()].map(({ name, spec }) =>
    spec.kinds
      ? [`- ${name}, by \`kind\`:`, ...kindLines(spec)].join("\n")
      : `- ${name}: ${listed(spec.fields ?? {})}`,
  );
  const sections = GROUPS.map((group) =>
    [
      `## ${group}\n`,
      ...all
        .filter(([, operation]) => operation.group === group)
        .map(([name, operation]) => entry(name, operation)),
    ].join("\n"),
  );
  return `${[`${INTRO}\nObjects several operations take:\n${shapes.join("\n")}`, ...sections].join("\n\n")}\n`;
};
