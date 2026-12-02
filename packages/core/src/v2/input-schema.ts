import { errorText } from "../errors.ts";

/** A tool's input as JSON Schema, or why it couldn't be converted. */
export type InputSchema =
  { readonly schema: unknown } | { readonly error: string };

/** The part of Effect's `Schema` module the conversion uses. */
export interface EffectSchemas {
  isSchema(value: unknown): boolean;
  toJsonSchemaDocument(
    schema: never,
    options?: { readonly onExcessProperty?: "ignore" | "error" },
  ): { readonly schema: unknown; readonly definitions: object };
}

/** Loads the host's own Effect, whose schemas a bundled copy wouldn't recognise. */
export type EffectLoader = () => Promise<EffectSchemas>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlainObject(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function canFlattenAllOf(
  allOf: readonly Record<string, unknown>[],
  parent: Record<string, unknown>,
): boolean {
  const keys = new Set(Object.keys(parent).filter((key) => key !== "allOf"));
  return allOf.every((item) =>
    Object.keys(item).every((key) => {
      if (keys.has(key)) {
        return false;
      }
      keys.add(key);
      return true;
    }),
  );
}

/**
 * The host's own simplification of the JSON Schema Effect emits, so the input reads as the model
 * receives it: an integer's safe-integer range is dropped, and `allOf` members merge into their
 * parent when no keyword would be overwritten.
 */
function flattenAllOf(value: unknown): unknown {
  if (Array.isArray(value)) {
    return (value as unknown[]).map(flattenAllOf);
  }
  if (!isRecord(value)) {
    return value;
  }
  const integer = value.type === "integer";
  const schema = Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, item]) =>
          !integer ||
          !(
            (key === "minimum" && item === Number.MIN_SAFE_INTEGER) ||
            (key === "maximum" && item === Number.MAX_SAFE_INTEGER)
          ),
      )
      .map(([key, item]) => [key, flattenAllOf(item)]),
  );
  const allOf: unknown = schema.allOf;
  if (!Array.isArray(allOf)) {
    return schema;
  }
  const members = (allOf as unknown[]).filter(isRecord);
  if (members.length !== allOf.length || !canFlattenAllOf(members, schema)) {
    return schema;
  }
  const { allOf: _merged, ...rest } = schema;
  return flattenAllOf({ ...Object.assign({}, ...members), ...rest });
}

function effectJsonSchema(effect: EffectSchemas, schema: unknown): unknown {
  // The conversion checks the schema itself; `never` only satisfies each Effect version's own type.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- isSchema accepted the value.
  const document = effect.toJsonSchemaDocument(schema as never, {
    onExcessProperty: "error",
  });
  const root: unknown = document.schema;
  return flattenAllOf(
    Object.keys(document.definitions).length === 0 || !isRecord(root)
      ? root
      : { ...root, $defs: document.definitions },
  );
}

function standardJsonSchema(schema: object): InputSchema {
  const standard: unknown = Reflect.get(schema, "~standard");
  const jsonSchema: unknown = isRecord(standard)
    ? standard.jsonSchema
    : undefined;
  const input: unknown = isRecord(jsonSchema) ? jsonSchema.input : undefined;
  if (typeof input === "function") {
    return {
      schema: Reflect.apply(input, jsonSchema, [
        { target: "draft-2020-12" },
      ]) as unknown,
    };
  }
  // Zod 4 schemas convert themselves.
  const convert: unknown = Reflect.get(schema, "toJSONSchema");
  if (typeof convert === "function") {
    return {
      schema: Reflect.apply(convert, schema, [
        { target: "draft-2020-12", io: "input" },
      ]) as unknown,
    };
  }
  const vendor: unknown = isRecord(standard) ? standard.vendor : undefined;
  return {
    error: `its ${typeof vendor === "string" ? vendor : "Standard Schema"} schema doesn't convert to JSON Schema`,
  };
}

/** Only JSON survives the RPC, so anything else in a schema is dropped or refused here. */
function jsonOnly(schema: unknown): InputSchema {
  const text = JSON.stringify(schema);
  // JSON.stringify returns undefined for a function or symbol, whatever its declared type says.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- see above.
  if (text === undefined) {
    return { error: "its schema isn't JSON" };
  }
  return { schema: JSON.parse(text) as unknown };
}

/**
 * Converts a registered tool's input to JSON Schema the way the host does before it offers the
 * tool: no input is an empty schema, a Standard Schema converts itself, an Effect schema goes
 * through the host's Effect, and anything else is already JSON Schema.
 */
export async function inputJsonSchema(
  input: unknown,
  loadEffect: EffectLoader,
): Promise<InputSchema> {
  try {
    if (input === undefined || input === null) {
      return { schema: {} };
    }
    if (typeof input !== "object" && typeof input !== "function") {
      return typeof input === "boolean"
        ? { schema: input }
        : { error: "its input isn't a schema" };
    }
    if ("~standard" in input) {
      const converted = standardJsonSchema(input);
      return "error" in converted ? converted : jsonOnly(converted.schema);
    }
    if (isPlainObject(input)) {
      return jsonOnly(input);
    }
    let effect: EffectSchemas;
    try {
      effect = await loadEffect();
    } catch (error) {
      return {
        error: `Effect, which describes it, couldn't be loaded (${errorText(error)})`,
      };
    }
    if (!effect.isSchema(input)) {
      return { error: "its input isn't a schema this plugin can read" };
    }
    return jsonOnly(effectJsonSchema(effect, input));
  } catch (error) {
    return { error: errorText(error) };
  }
}
