// `skills/slides/operations.md`, written from `OPERATIONS`: a test holds the file to this.
import { type Fields, GROUPS, OPERATIONS, type Operation } from "./operations.js";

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

/** Each field by name, `*` if required, with what it means where that adds something. */
const listed = (fields: Fields): string =>
  Object.entries(fields)
    .map(
      ([name, spec]) =>
        `\`${name}${spec.required ? "*" : ""}\`${spec.shared || SAID.has(spec.doc) ? "" : ` (${spec.doc.replace(/\.$/, "")})`}`,
    )
    .join(", ");

const entry = (name: string, operation: Operation): string => {
  const fields = Object.entries(operation.fields).filter(([field]) => field !== "orNull");
  const head = `**${name}**: ${operation.does}`;
  const lines = [head];
  const plain = fields.filter(([, spec]) => spec.shared || !(spec.fields || spec.kinds));
  if (plain.length) lines.push(`- ${listed(Object.fromEntries(plain))}`);
  for (const [field, spec] of fields) {
    if (spec.shared) continue;
    const star = spec.required ? "*" : "";
    const doc = SAID.has(spec.doc) ? "" : ` (${spec.doc.replace(/\.$/, "")})`;
    if (spec.kinds)
      lines.push(
        `- \`${field}${star}\`${doc}, one of:`,
        ...Object.entries(spec.kinds).map(([kind, inner]) => {
          const rest = listed(inner);
          return `  - \`kind: "${kind}"\`${rest ? `: ${rest}` : ""}`;
        }),
      );
    else if (spec.fields) lines.push(`- \`${field}${star}\`${doc}: ${listed(spec.fields)}`);
  }
  lines.push(`\`${JSON.stringify(operation.example)}\``);
  return lines.join("\n");
};

export const operationsDoc = (): string => {
  const all = Object.entries(OPERATIONS) as [string, Operation][];
  const sections = GROUPS.map((group) =>
    [
      `## ${group}`,
      ...all
        .filter(([, operation]) => operation.group === group)
        .map(([name, operation]) => entry(name, operation)),
    ].join("\n\n"),
  );
  return `${[INTRO, ...sections].join("\n")}\n`;
};
