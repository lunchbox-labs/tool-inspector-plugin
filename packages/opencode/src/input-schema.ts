import { errorText } from "@lunchbox-labs/tool-inspector-core";

/** A tool's input as JSON Schema, or why this plugin couldn't convert it. */
export type InputSchema =
  { readonly schema: unknown } | { readonly error: string };

/** The part of Effect's `Schema` module the conversion uses. */
export interface EffectSchemas {
  isSchema(value: unknown): boolean;
  toJsonSchemaDocument(
    schema: never,
    options?: {
      readonly onExcessProperty?: "ignore" | "error";
      readonly referencePolicy?: () => undefined;
    },
  ): { readonly schema: unknown; readonly definitions: object };
}

/** The part of `zod/v4/core` the conversion uses. */
export interface ZodConverter {
  toJSONSchema(
    schema: unknown,
    options: { readonly target: "draft-2020-12"; readonly io: "input" },
  ): unknown;
}

/** The modules a conversion can need, each loaded only for a schema that needs it. */
export interface SchemaLoaders {
  /** The host's own Effect, whose schemas a bundled copy wouldn't recognise. */
  readonly effect: () => Promise<EffectSchemas>;
  /**
   * Zod's converter, for a Zod schema that can't convert itself. The host has one but doesn't
   * supply it to plugins, so this resolves only where a copy is installed beside the plugin.
   */
  readonly zod: () => Promise<ZodConverter>;
}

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

/** The definition a `#/$defs/<name>` reference names. */
function definitionName(reference: string): string | undefined {
  const match = /^#\/\$defs\/([^/]*)$/.exec(reference);
  if (match === null) {
    return undefined;
  }
  try {
    return decodeURIComponent(match[1])
      .replaceAll("~1", "/")
      .replaceAll("~0", "~");
  } catch {
    return undefined;
  }
}

/**
 * The host's inlining of the references Effect emits for named schemas, so a field shows its
 * shape where it is used. A definition that contains itself keeps its reference.
 */
function inlineLocalReferences(
  value: unknown,
  definitions?: Record<string, unknown>,
  seen: ReadonlySet<string> = new Set<string>(),
): unknown {
  if (Array.isArray(value)) {
    return (value as unknown[]).map((item) =>
      inlineLocalReferences(item, definitions, seen),
    );
  }
  if (!isRecord(value)) {
    return value;
  }
  const local =
    definitions ?? (isRecord(value.$defs) ? value.$defs : undefined);
  if (typeof value.$ref === "string" && local !== undefined) {
    const name = definitionName(value.$ref);
    const target =
      name !== undefined && !seen.has(name) && Object.hasOwn(local, name)
        ? local[name]
        : undefined;
    if (name !== undefined && target !== undefined && target !== null) {
      const { $ref: _reference, ...rest } = value;
      const resolved = inlineLocalReferences(
        target,
        local,
        new Set(seen).add(name),
      );
      const siblings = inlineLocalReferences(rest, local, seen);
      if (!isRecord(resolved) || !isRecord(siblings)) {
        return resolved;
      }
      return Object.keys(resolved).every((key) => !(key in siblings))
        ? { ...resolved, ...siblings }
        : { allOf: [resolved, siblings] };
    }
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      inlineLocalReferences(item, local, seen),
    ]),
  );
}

function hasLocalReference(value: unknown): boolean {
  if (Array.isArray(value)) {
    return (value as unknown[]).some(hasLocalReference);
  }
  if (!isRecord(value)) {
    return false;
  }
  return (
    (typeof value.$ref === "string" && value.$ref.startsWith("#/$defs/")) ||
    Object.values(value).some(hasLocalReference)
  );
}

function dropDefinitionsIfResolved(value: unknown): unknown {
  if (!isRecord(value) || hasLocalReference(value)) {
    return value;
  }
  const { $defs: _definitions, ...rest } = value;
  return rest;
}

const annotationKeywords = new Set([
  "title",
  "description",
  "default",
  "examples",
  "readOnly",
  "writeOnly",
]);

/**
 * The host describes an Effect struct without fields, which Effect emits as "anything but null",
 * as an empty object, keeping its annotations.
 */
function emptyInputJsonSchema(effect: EffectSchemas, schema: unknown): unknown {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- isSchema accepted the value.
  const document = effect.toJsonSchemaDocument(schema as never, {
    referencePolicy: () => undefined,
  });
  if (!isRecord(document.schema)) {
    return undefined;
  }
  const { not, ...rest } = document.schema;
  if (!isRecord(not) || not.type !== "null" || Object.keys(not).length !== 1) {
    return undefined;
  }
  if (!Object.keys(rest).every((key) => annotationKeywords.has(key))) {
    return undefined;
  }
  return {
    ...rest,
    type: "object",
    properties: {},
    additionalProperties: false,
  };
}

function effectJsonSchema(effect: EffectSchemas, schema: unknown): unknown {
  const empty = emptyInputJsonSchema(effect, schema);
  if (empty !== undefined) {
    return empty;
  }
  // The conversion checks the schema itself; `never` only satisfies each Effect version's own type.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- isSchema accepted the value.
  const document = effect.toJsonSchemaDocument(schema as never, {
    onExcessProperty: "error",
  });
  const root: unknown = document.schema;
  return dropDefinitionsIfResolved(
    inlineLocalReferences(
      flattenAllOf(
        Object.keys(document.definitions).length === 0 || !isRecord(root)
          ? root
          : { ...root, $defs: document.definitions },
      ),
    ),
  );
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

const draft = "draft-2020-12";

async function standardJsonSchema(
  schema: object,
  loaders: SchemaLoaders,
): Promise<InputSchema> {
  const standard: unknown = Reflect.get(schema, "~standard");
  const jsonSchema: unknown = isRecord(standard)
    ? standard.jsonSchema
    : undefined;
  const input: unknown = isRecord(jsonSchema) ? jsonSchema.input : undefined;
  if (typeof input === "function") {
    return jsonOnly(Reflect.apply(input, jsonSchema, [{ target: draft }]));
  }
  const vendor: unknown = isRecord(standard) ? standard.vendor : undefined;
  if (vendor !== "zod" && !("_zod" in schema)) {
    return {
      error: `its ${typeof vendor === "string" ? vendor : "Standard Schema"} schema doesn't convert to JSON Schema`,
    };
  }
  // The host converts a Zod schema with its own copy of Zod's converter. A plugin can't reach
  // that copy, so ask the schema, which classic Zod schemas answer, then a copy installed here.
  const convert: unknown = Reflect.get(schema, "toJSONSchema");
  if (typeof convert === "function") {
    return jsonOnly(
      Reflect.apply(convert, schema, [{ target: draft, io: "input" }]),
    );
  }
  let zod: ZodConverter;
  try {
    zod = await loaders.zod();
  } catch {
    return {
      error:
        "it is a Zod schema that can't convert itself, and Zod's converter isn't available to this plugin",
    };
  }
  return jsonOnly(zod.toJSONSchema(schema, { target: draft, io: "input" }));
}

/**
 * Effect and Standard schemas already converted, which the host also converts once per object.
 * Plain JSON Schema isn't kept, since a plugin can change it in place. The text gives each answer
 * its own copy, because another plugin can call the RPC in this process and change what it gets.
 */
const convertedSchemas = new WeakMap<object, string>();

function keepConverted(schema: object, converted: InputSchema): InputSchema {
  if ("schema" in converted) {
    convertedSchemas.set(schema, JSON.stringify(converted.schema));
  }
  return converted;
}

/**
 * Converts a registered tool's input to JSON Schema, following the host's own conversion case
 * by case: no input is an empty schema, a Standard Schema converts itself, an Effect schema goes
 * through the host's Effect and the host's simplification, and any other object is taken as JSON
 * Schema already. The host refuses to register a tool whose input it can't convert, so an error
 * here is this plugin's limit, not the tool's: a module it couldn't load, or a conversion that
 * differs from the host's.
 */
export async function inputJsonSchema(
  input: unknown,
  loaders: SchemaLoaders,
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
    const converted = convertedSchemas.get(input);
    if (converted !== undefined) {
      return { schema: JSON.parse(converted) as unknown };
    }
    if ("~standard" in input) {
      return keepConverted(input, await standardJsonSchema(input, loaders));
    }
    // An Effect schema is never a plain object, so plain JSON Schema needs no Effect.
    if (isPlainObject(input)) {
      return jsonOnly(input);
    }
    let effect: EffectSchemas;
    try {
      effect = await loaders.effect();
    } catch (error) {
      return {
        error: `this plugin couldn't load Effect to check it (${errorText(error)})`,
      };
    }
    return effect.isSchema(input)
      ? keepConverted(input, jsonOnly(effectJsonSchema(effect, input)))
      : jsonOnly(input);
  } catch (error) {
    return { error: errorText(error) };
  }
}
