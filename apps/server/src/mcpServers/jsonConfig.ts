/** Reading and editing JSON and JSONC config files in place, keeping comments and formatting. */
import * as Schema from "effect/Schema";
import * as Jsonc from "jsonc-parser";

/** A file its own tool could not read either. */
export class InvalidConfig extends Schema.TaggedError<InvalidConfig>()("InvalidConfig", {
  cause: Schema.optional(Schema.Defect()),
}) {}

/** A server written in a way this module does not edit, such as an inline TOML table. */
export class EditByHand extends Schema.TaggedError<EditByHand>()("EditByHand", {
  cause: Schema.optional(Schema.Defect()),
}) {}
export const isEditByHand = Schema.is(EditByHand);

export function parseJson(text: string, comments: boolean): unknown {
  if (text.trim() === "") return {};
  const errors: Array<Jsonc.ParseError> = [];
  const value: unknown = Jsonc.parse(text, errors, {
    disallowComments: !comments,
    allowTrailingComma: comments,
    allowEmptyContent: true,
  });
  if (errors.length > 0)
    throw new InvalidConfig({ cause: Jsonc.printParseErrorCode(errors[0]!.error) });
  return value;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function valueAt(document: unknown, path: ReadonlyArray<string>): unknown {
  let current = document;
  for (const key of path) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

function formatting(text: string): Jsonc.FormattingOptions {
  const indented = /^([ \t]+)\S/m.exec(text)?.[1];
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  if (indented?.startsWith("\t")) return { insertSpaces: false, tabSize: 1, eol };
  return { insertSpaces: true, tabSize: indented?.length ?? 2, eol };
}

/** Sets or, for `undefined`, removes the value at `path`, creating parents as needed. */
export function setJson(text: string, path: ReadonlyArray<string>, value: unknown): string {
  const base = text.trim() === "" ? "{}\n" : text;
  const edits = Jsonc.modify(base, [...path], value, { formattingOptions: formatting(base) });
  const result = Jsonc.applyEdits(base, edits);
  return result.endsWith("\n") || text.trim() !== "" ? result : `${result}\n`;
}
