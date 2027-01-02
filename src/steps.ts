// An edit's steps, from what an agent sends to what the engine runs and back: each step checked
// against `OPERATIONS` before anything runs, a step's `ref` name standing for its index, a
// picture's file for its bytes; and each step's answer as the next call needs it.
import type {
  AutomationHandle,
  AutomationHost,
  AutomationOperation,
  AutomationOperationResult,
  AutomationValue,
} from "../engine/core/src/automation/index.ts";
import { type Field, type Fields, type Operation, operationOf } from "./operations.js";

/** Why a step can't run, before the engine sees it. */
export interface StepRefused {
  readonly step: number;
  readonly op: string;
  readonly ref?: string;
  readonly reason: string;
}

/** A step, as a refusal names it. */
export type StepAt = Omit<StepRefused, "reason">;

/** The fields an operation takes, as a refusal lists them. */
export const fieldList = (operation: Operation) => {
  const names = Object.keys(operation.fields);
  return names.length ? `${names.join(", ")}, ref` : "ref";
};

/** The most values a refusal names; past it, it says what the field's doc does. */
const NAMED_MOST = 20;

const typeOf = (value: unknown) =>
  value === null ? "null" : Array.isArray(value) ? "list" : typeof value;

const isRef = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  ((Object.keys(value).length === 1 && "ref" in value && typeof value.ref === "string") ||
    ("result" in value && typeof value.result === "number"));

/** What's wrong with `value` as `field` at `at`, or undefined. Collects the files it names. */
const checkField = (
  at: string,
  field: Field,
  value: unknown,
  files: Set<string>,
): string | undefined => {
  if (value === null) return field.nullable ? undefined : `${at} can't be null`;
  switch (field.type) {
    case "ref":
      return isRef(value) ? undefined : `${at} is a step's {ref: name}`;
    case "refs":
      return Array.isArray(value) && value.length > 0 && value.every(isRef)
        ? undefined
        : `${at} is a list of {ref: name}`;
    case "path":
      if (typeof value !== "string") return `${at} is an absolute file path`;
      files.add(value);
      return undefined;
    case "list":
      return Array.isArray(value) ? undefined : `${at} is a list`;
    case "object": {
      if (typeOf(value) !== "object") return `${at} is an object`;
      const object = value as Record<string, unknown>;
      if (field.kinds) {
        const kinds = Object.keys(field.kinds);
        const kind = object.kind;
        const fields = typeof kind === "string" ? field.kinds[kind] : undefined;
        if (!fields) return `${at}.kind is one of ${kinds.join(", ")}`;
        return checkFields(at, { kind: { type: "string", doc: "" }, ...fields }, object, files);
      }
      return field.fields ? checkFields(at, field.fields, object, files) : undefined;
    }
    default: {
      if (typeOf(value) !== field.type) return `${at} is a ${field.type}`;
      const { values, doc } = field;
      if (!values || values.includes(value as string)) return undefined;
      const takes =
        values.length > NAMED_MOST
          ? `${doc.charAt(0).toLowerCase()}${doc.slice(1)}`
          : `one of ${values.join(", ")}`;
      return `${at} can't be "${value}". It is ${takes}`;
    }
  }
};

const checkFields = (
  at: string,
  fields: Fields,
  object: Record<string, unknown>,
  files: Set<string>,
  extra: readonly string[] = [],
): string | undefined => {
  const names = Object.keys(fields);
  const listed = [...names.filter((name) => name !== "kind"), ...extra].join(", ");
  for (const key of Object.keys(object))
    if (!Object.hasOwn(fields, key) && !extra.includes(key))
      return `${at ? `${at} has` : "it has"} no field "${key}"; ${at || "it"} takes ${listed || "nothing"}`;
  for (const name of names) {
    const field = fields[name] as Field;
    const value = object[name];
    if (value === undefined) {
      if (field.required) return `give ${at ? `${at}.` : ""}${name}`;
      continue;
    }
    const wrong = checkField(at ? `${at}.${name}` : name, field, value, files);
    if (wrong) return wrong;
  }
  return undefined;
};

/** The steps checked, and each file they name with the first step that does; or the first step
 * refused. */
export const checkSteps = (
  steps: readonly Record<string, unknown>[],
): { ok: true; files: ReadonlyMap<string, StepAt> } | { ok: false; refused: StepRefused } => {
  const files = new Map<string, StepAt>();
  const named = new Set<string>();
  for (const [step, each] of steps.entries()) {
    const op = typeof each.op === "string" ? each.op : "";
    const ref = typeof each.ref === "string" ? each.ref : undefined;
    const here: StepAt = { step, op, ...(ref !== undefined ? { ref } : {}) };
    const refuse = (reason: string) => ({ ok: false as const, refused: { ...here, reason } });
    const operation = operationOf(op);
    if (!operation)
      return refuse(op ? `there's no operation "${op}"` : "give op, the operation's name");
    if (each.ref !== undefined && (ref === undefined || ref === ""))
      return refuse("ref is a name for this step");
    if (ref !== undefined && named.has(ref)) return refuse(`an earlier step is named "${ref}"`);
    const paths = new Set<string>();
    const wrong = checkFields("", operation.fields, each, paths, ["op", "ref"]);
    if (wrong) return refuse(wrong);
    for (const path of paths) if (!files.has(path)) files.set(path, here);
    const unnamed = refsIn(each).find((name) => !named.has(name));
    if (unnamed !== undefined) return refuse(`no earlier step is named "${unnamed}"`);
    if (ref !== undefined) named.add(ref);
  }
  return { ok: true, files };
};

/** The step names `value` points at, `{ref: name}` anywhere below its top level. */
const refsIn = (step: Record<string, unknown>): string[] => {
  const found: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value !== "object" || value === null) return;
    if (isRef(value) && "ref" in value) found.push(value.ref as string);
    else for (const each of Object.values(value)) walk(each);
  };
  for (const [key, value] of Object.entries(step)) if (key !== "ref") walk(value);
  return found;
};

/** The steps as the engine takes them: names as indexes, files as their bytes. */
export const toEngine = (
  steps: readonly Record<string, unknown>[],
  bytes: ReadonlyMap<string, string>,
): Record<string, unknown>[] => {
  const index = new Map<string, number>();
  steps.forEach((step, at) => {
    if (typeof step.ref === "string") index.set(step.ref, at);
  });
  const rewrite = (value: unknown, field: Field | undefined): unknown => {
    if (Array.isArray(value)) return value.map((each) => rewrite(each, undefined));
    if (typeof value !== "object" || value === null) return value;
    if (isRef(value) && "ref" in value) return { result: index.get(value.ref as string) };
    const object = value as Record<string, unknown>;
    const fields =
      field?.kinds && typeof object.kind === "string" ? field.kinds[object.kind] : field?.fields;
    return Object.fromEntries(
      Object.entries(object).map(([key, each]) => {
        const inner = fields?.[key];
        if (inner?.type === "path" && inner.sends && typeof each === "string")
          return [inner.sends, bytes.get(each)];
        return [key, rewrite(each, inner)];
      }),
    );
  };
  return steps.map((step) => {
    const operation = operationOf(step.op as string) as Operation;
    const { ref: _name, ...rest } = step;
    return rewrite(rest, { type: "object", doc: "", fields: operation.fields }) as Record<
      string,
      unknown
    >;
  });
};

/** The files a step reads, for the line the person approves. */
export const filesOf = (steps: readonly Record<string, unknown>[]) => {
  const checked = checkSteps(steps);
  return checked.ok ? [...checked.files.keys()] : [];
};

/** Text as an agent writes it: the engine reads paragraphs apart with `\r`. */
const lines = (text: string) => text.replace(/\r\n?/g, "\n");

/** Ops whose handle answer is a new or targeted thing, which the answer names by id. */
const MAKES = new Set(["addSlide", "duplicateSlide", "addShape", "group", "setTitle"]);

/** A handle as the next call names it: a slide, layout or master by its id, a thing by its id
 * and slide's. */
const named = (host: AutomationHost, handle: AutomationHandle): unknown => {
  const read = (operation: Record<string, unknown>) => {
    const [result] = host.execute({ operations: [operation as never] }).results;
    return result?.status === "ok" ? result.value : undefined;
  };
  if (handle.kind === "slide") {
    const slide = read({ op: "readSlide", slide: handle });
    return slide?.kind === "slide" ? slide.slide.id : null;
  }
  if (handle.kind === "shape") {
    const shape = read({ op: "readShape", shape: handle });
    const id = shape?.kind === "shape" ? shape.shape.id : null;
    const owner = read({ op: "parentOf", shape: handle, kind: "slide", orNull: true });
    const slide =
      owner?.kind === "handle" ? read({ op: "readSlide", slide: owner.handle }) : undefined;
    return slide?.kind === "slide" ? { id, slide: slide.slide.id } : { id };
  }
  if (handle.kind === "slideLayout") {
    const layout = read({ op: "readLayout", layout: handle });
    return layout?.kind === "layout" ? layout.layout.id : null;
  }
  if (handle.kind === "slideMaster") {
    // The engine reads a master as a layout without a master of its own.
    const master = read({ op: "readMaster", master: handle });
    return master?.kind === "layout" ? master.layout.id : null;
  }
  return null;
};

/** Values with each handle as its id and text with `\n` between paragraphs. */
const plain = (host: AutomationHost, value: unknown): unknown => {
  if (typeof value === "string") return lines(value);
  if (Array.isArray(value)) return value.map((each) => plain(host, each));
  if (typeof value !== "object" || value === null) return value;
  if ("ref" in value && "kind" in value && Object.keys(value).length === 2)
    return named(host, value as AutomationHandle);
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, plain(host, each)]));
};

/** What one step answers the agent, or undefined for nothing worth a token: a write that
 * applied, or a find whose thing the agent named itself. */
export const answerOf = (
  host: AutomationHost,
  op: string,
  value: AutomationValue,
): unknown | undefined => {
  switch (value.kind) {
    case "applied":
      return undefined;
    case "handle":
      return MAKES.has(op) ? named(host, value.handle) : undefined;
    case "handles":
      if (op === "applyLayout") {
        return value.handles.map((handle) => {
          const base = named(host, handle) as Record<string, unknown>;
          const [res] = host.execute({ operations: [{ op: "readShape", shape: handle }] }).results;
          const ph =
            res?.status === "ok" && res.value.kind === "shape"
              ? res.value.shape.placeholder?.type
              : undefined;
          return ph ? { ...base, placeholder: ph } : base;
        });
      }
      return value.handles.map((handle) => named(host, handle));
    case "null":
      return null;
    case "text":
      return lines(value.text);
    case "number":
    case "flag":
      return value.value;
    default: {
      const { kind: _kind, ...rest } = value as Record<string, unknown>;
      const inner = Object.values(rest);
      return plain(host, inner.length === 1 ? inner[0] : rest);
    }
  }
};

/** Google Slides keeps only multiples: it takes exact spacing E at size S as the multiple
 * E ÷ S of its single line, which is 1.2 × S, so the lines land 1.2 times too far apart. A
 * multiple of E ÷ (1.2 × S) draws the same in PowerPoint, Google Slides and Slides. */
const SINGLE_LINE = 1.2;

/** A step that sets exact line spacing: its index, the points, the text size it gives, and
 * else the read that answers the text's size after the edit, naming its thing by the step
 * that found it (`{result}`). */
export interface ExactSpacing {
  readonly step: number;
  readonly points: number;
  readonly size?: number;
  readonly read?: Record<string, unknown>;
}

const objectOf = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** The steps of `steps` (as the agent sent them, `engine` as the engine takes them) that set
 * exact line spacing in points. */
export const exactSpacings = (
  steps: readonly Record<string, unknown>[],
  engine: readonly Record<string, unknown>[],
): ExactSpacing[] =>
  steps.flatMap((step, at) => {
    const paragraph = objectOf(step.paragraph);
    const points = paragraph?.lineSpacing;
    if (paragraph?.lineSpacingRule !== "exactly" || typeof points !== "number") return [];
    const size = objectOf(step.font)?.size;
    if (typeof size === "number") return [{ step: at, points, size }];
    const sent = engine[at] ?? {};
    const shape = step.op === "setParagraph" ? sent.shape : { result: at };
    const cell = objectOf(sent.cell);
    // A size is read from one thing, or one cell of a table; a range of cells has none.
    if (cell && (typeof cell.row !== "number" || typeof cell.column !== "number" || cell.all))
      return [{ step: at, points }];
    const read = {
      op: "readFont",
      shape,
      ...(cell ? { cell: { row: cell.row, column: cell.column } } : {}),
      ...(sent.span ? { span: sent.span } : {}),
      orNull: true,
    };
    return [{ step: at, points, read }];
  });

/** The text sizes of `spacings` that the edit didn't give, each read alone once the edit
 * committed (`results` its steps' answers): a read the edit left impossible (it shortened or
 * removed that text) leaves its size unknown and never fails the edit. */
export const spacingSizes = (
  host: AutomationHost,
  spacings: readonly ExactSpacing[],
  results: readonly AutomationOperationResult[],
): Map<number, number> => {
  const sizes = new Map<number, number>();
  for (const { step, read } of spacings) {
    const found = read ? results[Number(objectOf(read.shape)?.result)] : undefined;
    if (found?.status !== "ok" || found.value.kind !== "handle") continue;
    const done = host.execute({
      operations: [{ ...read, shape: found.value.handle } as AutomationOperation],
    });
    const [answer] = done.results;
    if (
      done.ok &&
      answer?.status === "ok" &&
      answer.value.kind === "font" &&
      answer.value.font.size !== null
    )
      sizes.set(step, answer.value.font.size);
  }
  return sizes;
};

/** The one line an edit answers for steps that set exact line spacing, with the multiple that
 * draws each the same everywhere where its text's size is known; empty for none. */
export const exactSpacingCaution = (
  spacings: readonly ExactSpacing[],
  sizes: ReadonlyMap<number, number>,
): string => {
  if (spacings.length === 0) return "";
  const multiple = ({ step, points, size }: ExactSpacing) => {
    const at = size ?? sizes.get(step);
    return at === undefined
      ? `${points} ÷ (1.2 × its text's size)`
      : String(Math.round((points / (SINGLE_LINE * at)) * 100) / 100);
  };
  const which =
    spacings.length === 1
      ? `lineSpacing ${multiple(spacings[0] as ExactSpacing)} with rule multiple`
      : `with rule multiple, lineSpacing ${spacings.map((each) => `${multiple(each)} for step ${each.step}`).join(", ")}`;
  return `Google Slides draws exact line spacing about 1.2 times too far apart; ${which} looks the same in PowerPoint, Google Slides and Slides.`;
};
