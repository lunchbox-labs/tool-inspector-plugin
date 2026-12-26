export type TextTone = "plain" | "name" | "muted";

export interface TextSegment {
  text: string;
  tone: TextTone;
}

/** A line of rendered text, split into toned segments so the viewer can colour names and types. */
export type TextLine = TextSegment[];

type JsonObject = Record<string, unknown>;

const indentWidth = 2;
const maximumDepth = 8;
const maximumLines = 400;
const maximumLineLength = 400;
const maximumCharacters = 100_000;
const maximumTypeLength = 200;
const maximumDescriptionLength = 4_000;
/** Enum values, tuple elements and union options named in a type before the rest are counted. */
const maximumNamedValues = 10;
/** How deep array items, unions and `allOf` members are followed when looking for fields. */
const maximumNesting = 64;
/**
 * Caps the reference lookups behind one schema, so schemas whose references fan out are cut
 * short instead of stalling the TUI.
 */
const maximumReferenceLookups = 50_000;
/**
 * Caps the keywords, fields, options and names gone through behind one schema, as each lookup can
 * go through all of a large definition's.
 */
const maximumEntries = 2_000_000;

/** Thrown when a schema would take more lines, text or work than a detail view allows. */
class SchemaTooLarge extends Error {}

interface Rendering {
  /** The host's name, for notes about what it reported. */
  hostName: string;
  root: JsonObject;
  lines: TextLine[];
  remainingLookups: number;
  remainingEntries: number;
  remainingCharacters: number;
  /** Where each shared definition's fields were listed, by its reference. */
  listedDefinitions: Map<string, DefinitionListing>;
  /** How often the depth limit has cut a listing or type short. */
  depthCutoffs: number;
  /** The first field that refers to each definition, by its reference. */
  typedFields: Map<string, string>;
  /** What schemas inherit, by `allOf` list. */
  inheritances: WeakMap<unknown[], Inheritance>;
  /** Names already taken from references, as a definition shared by many fields repeats one. */
  referenceNames: Map<string, string>;
  targets: Map<string, ReturnType<typeof referenceTarget>>;
}

interface DefinitionListing {
  path: string;
  depth: number;
  /** Whether the depth limit cut this listing short, so a shallower use must list it again. */
  cut: boolean;
}

function shortened(text: string, maximumLength: number): string {
  return text.length > maximumLength
    ? `${text.slice(0, maximumLength - 1)}…`
    : text;
}

/** Keeps a line within the line length, ending a cut line with "…". */
function fittedLine(line: TextLine): TextLine {
  let remaining = maximumLineLength;
  const fitted: TextLine = [];
  for (const segment of line) {
    if (segment.text.length < remaining) {
      fitted.push(segment);
      remaining -= segment.text.length;
      continue;
    }
    fitted.push({ ...segment, text: shortened(segment.text, remaining) });
    break;
  }
  return fitted;
}

function write(rendering: Rendering, line: TextLine): void {
  if (rendering.lines.length >= maximumLines) {
    throw new SchemaTooLarge();
  }
  const fitted = fittedLine(line);
  rendering.remainingCharacters -= fitted.reduce(
    (length, segment) => length + segment.text.length,
    0,
  );
  if (rendering.remainingCharacters < 0) {
    throw new SchemaTooLarge();
  }
  rendering.lines.push(fitted);
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Keeps what `work` finds for each part of a schema, so a large part that many references lead to
 * is gone through once.
 */
function remembered<Part extends object, Found>(
  work: (part: Part) => Found,
): (part: Part) => Found {
  const known = new WeakMap<Part, { found: Found }>();
  return (part) => {
    let entry = known.get(part);
    if (entry === undefined) {
      entry = { found: work(part) };
      known.set(part, entry);
    }
    return entry.found;
  };
}

const isEmpty = remembered(
  (object: JsonObject) => Object.keys(object).length === 0,
);

const objectText = remembered((value: object) =>
  shortened(JSON.stringify(value), maximumTypeLength),
);

/** A value as JSON, shortened; large strings are cut before encoding and objects encoded once. */
function literal(value: unknown): string {
  if (typeof value === "string") {
    const encoded = JSON.stringify(value.slice(0, maximumTypeLength));
    return value.length > maximumTypeLength ? `${encoded}…` : encoded;
  }
  if (typeof value !== "object" || value === null) {
    const json = JSON.stringify(value) as string | undefined;
    return shortened(json ?? String(value), maximumTypeLength);
  }
  return objectText(value);
}

/** Names the first few values, leaving out repeated names, then counts the rest. */
function namedValues(
  values: readonly unknown[],
  name: (value: unknown) => string,
  separator: string,
  { distinct = false } = {},
): string {
  const names: string[] = [];
  let length = 0;
  let named = 0;
  while (
    named < values.length &&
    names.length < maximumNamedValues &&
    length < maximumTypeLength / 2
  ) {
    const valueName = name(values[named]);
    named++;
    if (!distinct || !names.includes(valueName)) {
      names.push(valueName);
      length += valueName.length + separator.length;
    }
  }
  const rest = values.length - named;
  return [...names, ...(rest > 0 ? [`… ${rest} more`] : [])].join(separator);
}

function plain(text: string): TextSegment {
  return { text, tone: "plain" };
}

function muted(text: string): TextSegment {
  return { text, tone: "muted" };
}

function indentText(depth: number): string {
  return " ".repeat(depth * indentWidth);
}

function writeDescription(
  rendering: Rendering,
  description: unknown,
  depth: number,
): void {
  if (typeof description !== "string" || description.trim() === "") {
    return;
  }
  const text = shortened(description.trim(), maximumDescriptionLength);
  for (const line of text.split(/\r?\n/)) {
    write(rendering, [plain(`${indentText(depth)}${line}`)]);
  }
}

const withoutReference = remembered((node: JsonObject): JsonObject => {
  const { $ref: _reference, ...rest } = node;
  return rest;
});

function decodedPointerKey(rawKey: string): string {
  try {
    return decodeURIComponent(rawKey);
  } catch {
    return rawKey;
  }
}

/** Keys beside a `$ref` that change its target's shape, so it no longer reads as that definition. */
const shapeKeys = new Set([
  "properties",
  "required",
  "items",
  "prefixItems",
  "additionalProperties",
  "allOf",
  "anyOf",
  "oneOf",
]);

interface Resolved {
  node: JsonObject;
  visiting: ReadonlySet<string>;
  /** The shared definition this node is, unchanged, when it came from a reference. */
  definition?: string;
  /** The reference that points back into a definition being expanded, if this node is one. */
  recursiveReference?: string;
  /** The reference that names nothing in the schema, if this node has one. */
  unresolvedReference?: string;
  /** Whether resolving stopped because definitions referred onward too many times. */
  chainTooLong?: boolean;
}

/** The value a local JSON pointer such as `#/$defs/Address` names, if any. */
function pointerTarget(root: JsonObject, reference: string): unknown {
  let target: unknown = root;
  for (const rawKey of reference.slice(1).split("/").filter(Boolean)) {
    const key = decodedPointerKey(rawKey)
      .replaceAll("~1", "/")
      .replaceAll("~0", "~");
    target = isObject(target) ? target[key] : undefined;
  }
  return target;
}

const definitionSections = ["#/$defs/", "#/definitions/"];

/**
 * The schema a local reference names, and the reference as the schema spells it. Hosts with the
 * OpenCode 1 plugin API, such as Kilo 7.9, rename zod's `$defs` to `definitions` without
 * rewriting the references to them, so a miss under either name is retried under the other.
 */
function referenceTarget(
  root: JsonObject,
  reference: string,
): { schema: JsonObject; reference: string } | undefined {
  const target = pointerTarget(root, reference);
  if (isObject(target)) {
    return { schema: target, reference };
  }
  const section = definitionSections.find((prefix) =>
    reference.startsWith(prefix),
  );
  const otherSection = definitionSections.find((prefix) => prefix !== section);
  if (section === undefined || otherSection === undefined) {
    return undefined;
  }
  const alias = `${otherSection}${reference.slice(section.length)}`;
  const aliasTarget = pointerTarget(root, alias);
  return isObject(aliasTarget)
    ? { schema: aliasTarget, reference: alias }
    : undefined;
}

function knownTarget(rendering: Rendering, reference: string) {
  if (!rendering.targets.has(reference)) {
    rendering.targets.set(
      reference,
      referenceTarget(rendering.root, reference),
    );
  }
  return rendering.targets.get(reference);
}

function countLookup(rendering: Rendering): void {
  rendering.remainingLookups--;
  if (rendering.remainingLookups < 0) {
    throw new SchemaTooLarge();
  }
}

function countEntries(rendering: Rendering, entries: number): void {
  rendering.remainingEntries -= entries;
  if (rendering.remainingEntries < 0) {
    throw new SchemaTooLarge();
  }
}

/** How many definitions that only refer to another are followed before giving up. */
const maximumReferenceHops = 64;

/**
 * Resolves local `$ref`s, as zod and MCP servers emit for shared definitions, following a
 * definition that is itself a reference to another.
 */
function resolveReference(
  node: JsonObject,
  rendering: Rendering,
  visiting: ReadonlySet<string>,
): Resolved {
  countLookup(rendering);
  if (typeof node.$ref !== "string") {
    return { node, visiting };
  }
  countEntries(rendering, visiting.size);
  const chain = new Set(visiting);
  let current = node;
  let definition: string | undefined;
  let reshaped = false;
  let hops = 0;
  for (
    let reference: unknown = node.$ref;
    typeof reference === "string";
    reference = current.$ref
  ) {
    if (hops === maximumReferenceHops) {
      return { node: current, visiting: chain, chainTooLong: true };
    }
    const target = reference.startsWith("#")
      ? knownTarget(rendering, reference)
      : undefined;
    if (target === undefined) {
      return { node: current, visiting: chain, unresolvedReference: reference };
    }
    if (chain.has(target.reference)) {
      return {
        node: current,
        visiting: chain,
        recursiveReference: target.reference,
      };
    }
    hops++;
    countLookup(rendering);
    const siblings = withoutReference(current);
    const siblingKeys = Object.keys(siblings);
    reshaped ||= siblingKeys.some((key) => shapeKeys.has(key));
    if (siblingKeys.length === 0) {
      current = target.schema;
    } else {
      current = { ...target.schema, ...siblings };
      countEntries(rendering, siblingKeys.length + Object.keys(current).length);
    }
    chain.add(target.reference);
    definition = reshaped ? undefined : target.reference;
  }
  return { node: current, visiting: chain, definition };
}

function referenceName(reference: string, rendering: Rendering): string {
  let name = rendering.referenceNames.get(reference);
  if (name === undefined) {
    const last = reference.slice(reference.lastIndexOf("/") + 1);
    name =
      last === "" || last === "#"
        ? "the whole input"
        : shortened(last, maximumLineLength);
    rendering.referenceNames.set(reference, name);
  }
  return name;
}

function nonEmptyList(value: unknown): unknown[] | undefined {
  if (Array.isArray(value) && value.length > 0) {
    const items: unknown[] = value;
    return items;
  }
  return undefined;
}

function variants(node: JsonObject): unknown[] | undefined {
  return nonEmptyList(node.anyOf) ?? nonEmptyList(node.oneOf);
}

const distinctOptions = remembered((options: unknown[]) => [
  ...new Set(
    options.map((option) =>
      isObject(option) || typeof option === "boolean" ? option : undefined,
    ),
  ),
]);

/** A union's options without repeats: the same object, the same boolean, or anything that isn't a schema. */
function distinctVariants(node: JsonObject): unknown[] | undefined {
  const options = variants(node);
  return options === undefined ? undefined : distinctOptions(options);
}

/** A schema and the ones it inherits fields from through `allOf`. */
interface Inheritance {
  node: JsonObject;
  members: Inheritance[];
  /** Whether it has or inherits any fields. */
  hasFields: boolean;
  /** The definitions its members refer to, at any level. */
  definitions: ReadonlySet<string>;
  /** How many levels of `allOf` it spans. */
  levels: number;
  /** Whether members nested too deeply to follow were left out. */
  cut: boolean;
  /** Its fields and inherited ones, once they've been folded together. */
  folded?: Fields;
}

interface Fields {
  properties?: unknown;
  required?: unknown;
}

const noDefinitions: ReadonlySet<string> = new Set();

function inheritance(
  node: JsonObject,
  rendering: Rendering,
  visiting: ReadonlySet<string>,
  nesting = 0,
): Inheritance {
  const own: Inheritance = {
    node,
    members: [],
    hasFields: isObject(node.properties) && !isEmpty(node.properties),
    definitions: noDefinitions,
    levels: 0,
    cut: false,
  };
  const list = nonEmptyList(node.allOf);
  if (list === undefined) {
    return own;
  }
  if (nesting > maximumNesting) {
    return { ...own, cut: true };
  }
  // Members that refer back into a definition being expanded add nothing, so what's inherited
  // outside that definition doesn't hold inside it.
  const holdsHere = (definitions: ReadonlySet<string>) => {
    countEntries(rendering, Math.min(definitions.size, visiting.size));
    return definitions.isDisjointFrom(visiting);
  };
  const known = rendering.inheritances.get(list);
  // Keywords beside a `$ref` can replace a definition's own fields and keep its `allOf`.
  if (
    known !== undefined &&
    known.node.properties === node.properties &&
    known.node.required === node.required &&
    nesting + known.levels <= maximumNesting + 1 &&
    holdsHere(known.definitions)
  ) {
    return known;
  }
  countEntries(rendering, list.length);
  const definitions = new Set<string>();
  const whole: Inheritance = { ...own, members: [], definitions, levels: 1 };
  for (const schema of list.filter(isObject)) {
    const resolved = resolveReference(schema, rendering, visiting);
    if (resolved.visiting !== visiting) {
      for (const definition of resolved.visiting.difference(visiting)) {
        definitions.add(definition);
      }
    }
    if (resolved.recursiveReference !== undefined) {
      definitions.add(resolved.recursiveReference);
      continue;
    }
    const member = inheritance(
      resolved.node,
      rendering,
      resolved.visiting,
      nesting + 1,
    );
    countEntries(rendering, member.definitions.size);
    for (const definition of member.definitions) {
      definitions.add(definition);
    }
    whole.members.push(member);
    whole.hasFields ||= member.hasFields;
    whole.levels = Math.max(whole.levels, member.levels + 1);
    whole.cut ||= member.cut;
  }
  if (!whole.cut && holdsHere(definitions)) {
    rendering.inheritances.set(list, whole);
  }
  return whole;
}

/** A schema's `properties` and `required` with inherited ones folded in. */
function foldedFields(inherited: Inheritance, rendering: Rendering): Fields {
  if (!inherited.hasFields || inherited.members.length === 0) {
    return inherited.node;
  }
  if (inherited.folded === undefined) {
    const properties: JsonObject = {};
    const required = new Set<unknown>();
    for (const fields of [
      ...inherited.members.map((member) => foldedFields(member, rendering)),
      inherited.node,
    ]) {
      if (isObject(fields.properties)) {
        countEntries(rendering, Object.keys(fields.properties).length);
        Object.assign(properties, fields.properties);
      }
      if (Array.isArray(fields.required)) {
        const names: unknown[] = fields.required;
        countEntries(rendering, names.length);
        for (const name of names) {
          required.add(name);
        }
      }
    }
    inherited.folded = { properties, required: [...required] };
  }
  return inherited.folded;
}

/** The texts in a list, once each. */
const distinctTexts = remembered((list: unknown[]) => [
  ...new Set(list.filter((item): item is string => typeof item === "string")),
]);

/** The one JSON type a schema or all of its union's options have, if any. */
const ownType = remembered((schema: JsonObject): string | undefined => {
  if (typeof schema.type === "string") {
    return schema.type;
  }
  const types = new Set(
    (variants(schema) ?? []).map((variant) =>
      isObject(variant) && typeof variant.type === "string"
        ? variant.type
        : undefined,
    ),
  );
  const [only] = types;
  return types.size === 1 ? only : undefined;
});

/** Names a reference back into a definition being expanded. */
function recursiveTypeName(reference: string, rendering: Rendering): string {
  const name = referenceName(reference, rendering);
  // Generated names, such as zod's `__schema0` for a recursive schema, mean nothing to users.
  if (!name.startsWith("__")) {
    return name;
  }
  const target = knownTarget(rendering, reference);
  const type = target === undefined ? undefined : ownType(target.schema);
  if (type !== undefined) {
    return shortened(type, maximumLineLength);
  }
  const path =
    rendering.typedFields.get(reference) ??
    rendering.listedDefinitions.get(reference)?.path;
  return path === undefined ? "recursive value" : `same type as ${path}`;
}

function pluralType(type: string): string {
  if (type === "any") {
    return "values";
  }
  if (type === "…") {
    return type;
  }
  if (type.startsWith('"') || type.includes(" ")) {
    return `items of ${type}`;
  }
  return type.endsWith("s") ? type : `${type}s`;
}

function typeName(
  schema: unknown,
  rendering: Rendering,
  visiting: ReadonlySet<string>,
  depth: number,
): string {
  if (schema === true || (isObject(schema) && isEmpty(schema))) {
    return "any";
  }
  if (schema === false) {
    return "never";
  }
  if (!isObject(schema)) {
    return "unknown";
  }
  if (depth > maximumDepth) {
    rendering.depthCutoffs++;
    return "…";
  }
  const resolved = resolveReference(schema, rendering, visiting);
  if (resolved.recursiveReference !== undefined) {
    return recursiveTypeName(resolved.recursiveReference, rendering);
  }
  if (
    resolved.unresolvedReference !== undefined ||
    resolved.chainTooLong === true
  ) {
    const known = typeName(
      withoutReference(resolved.node),
      rendering,
      resolved.visiting,
      depth,
    );
    return known === "any"
      ? resolved.unresolvedReference === undefined
        ? "reference chain too long"
        : `unresolved reference ${referenceName(resolved.unresolvedReference, rendering)}`
      : known;
  }
  const { node } = resolved;
  const nestedName = (nested: unknown) =>
    shortened(
      typeName(nested, rendering, resolved.visiting, depth + 1),
      maximumTypeLength,
    );
  const arrayName = () => {
    // Draft 2020-12 tuples, as zod emits, list their elements in `prefixItems` and any further
    // elements in `items`; earlier drafts use an `items` list and `additionalItems`.
    const prefixItems = nonEmptyList(node.prefixItems);
    const elements = prefixItems ?? nonEmptyList(node.items);
    if (elements !== undefined) {
      const tuple = `tuple of ${namedValues(elements, nestedName, ", ")}`;
      const rest =
        prefixItems === undefined ? node.additionalItems : node.items;
      return isObject(rest) && !isEmpty(rest)
        ? `${tuple}, then ${pluralType(nestedName(rest))}`
        : tuple;
    }
    return node.items === undefined || Array.isArray(node.items)
      ? "array"
      : `array of ${pluralType(nestedName(node.items))}`;
  };
  if (Object.hasOwn(node, "const")) {
    return literal(node.const);
  }
  if (Array.isArray(node.enum) && node.enum.length > 0) {
    const values: unknown[] = node.enum;
    return namedValues(values, literal, " | ");
  }
  const alternatives = distinctVariants(node);
  if (alternatives !== undefined) {
    return namedValues(alternatives, nestedName, " | ", { distinct: true });
  }
  const type = node.type;
  if (Array.isArray(type)) {
    const typeNames = distinctTexts(type);
    let array: string | undefined;
    return typeNames.length === 0
      ? "any"
      : namedValues(
          typeNames,
          (item) =>
            item === "array"
              ? (array ??= arrayName())
              : shortened(String(item), maximumLineLength),
          " | ",
        );
  }
  if (type === "array") {
    return arrayName();
  }
  const listsFields =
    isObject(node.properties) ||
    inheritance(node, rendering, resolved.visiting).hasFields;
  if (type === "object" || listsFields) {
    if (!listsFields && isObject(node.additionalProperties)) {
      return `object with ${nestedName(node.additionalProperties)} values`;
    }
    return "object";
  }
  return typeof type === "string" ? shortened(type, maximumLineLength) : "any";
}

const unboundedLimits = new Set([
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
  Number.MAX_VALUE,
  -Number.MAX_VALUE,
]);

function constraintNotes(node: JsonObject): string[] {
  const notes: string[] = [];
  const bound = (key: string, symbol: string) => {
    const value = node[key];
    if (typeof value === "number" && !unboundedLimits.has(value)) {
      notes.push(`${symbol} ${value}`);
    }
  };
  bound("minimum", "≥");
  bound("exclusiveMinimum", ">");
  bound("maximum", "≤");
  bound("exclusiveMaximum", "<");
  const count = (key: string, label: string) => {
    const value = node[key];
    if (typeof value === "number") {
      notes.push(`${label} ${value}`);
    }
  };
  count("minLength", "min length");
  count("maxLength", "max length");
  count("minItems", "min items");
  count("maxItems", "max items");
  if (typeof node.format === "string") {
    notes.push(`format ${shortened(node.format, maximumLineLength)}`);
  }
  if (typeof node.pattern === "string") {
    const pattern = shortened(node.pattern, maximumLineLength);
    notes.push(`pattern "${pattern.replaceAll("\n", "\\n")}"`);
  }
  if (Object.hasOwn(node, "default")) {
    notes.push(`default ${literal(node.default)}`);
  }
  if (node.deprecated === true) {
    notes.push("deprecated");
  }
  return notes;
}

/** An object schema to list fields from, and the shared definition it is, if any. */
interface FieldSource {
  node: JsonObject;
  visiting: ReadonlySet<string>;
  definition?: string;
}

/** The object schema whose properties appear nested under a property, if any. */
function nestedObject(
  node: JsonObject,
  rendering: Rendering,
  visiting: ReadonlySet<string>,
  nesting = 0,
): FieldSource | undefined {
  if (nesting > maximumNesting) {
    return undefined;
  }
  const resolved = resolveReference(node, rendering, visiting);
  if (resolved.recursiveReference !== undefined) {
    return undefined;
  }
  const { properties, items } = resolved.node;
  const { hasFields, cut } = inheritance(
    resolved.node,
    rendering,
    resolved.visiting,
  );
  if (cut) {
    rendering.depthCutoffs++;
  }
  const alternatives = distinctVariants(resolved.node);
  // An empty `properties` beside a union, as some schema generators emit, defers to the union.
  if (hasFields || (isObject(properties) && alternatives === undefined)) {
    return resolved;
  }
  if (isObject(items)) {
    return nestedObject(items, rendering, resolved.visiting, nesting + 1);
  }
  if (alternatives !== undefined) {
    const objects = alternatives
      .filter(isObject)
      .map((variant) =>
        nestedObject(variant, rendering, resolved.visiting, nesting + 1),
      )
      .filter((variant) => variant !== undefined);
    return objects.length === 1 ? objects[0] : undefined;
  }
  return undefined;
}

function listedObjectVariants(
  node: JsonObject,
  rendering: Rendering,
  visiting: ReadonlySet<string>,
): number {
  return (distinctVariants(node) ?? []).filter(
    (variant) =>
      isObject(variant) &&
      nestedObject(variant, rendering, visiting) !== undefined,
  ).length;
}

/** The definition a property refers back into while it is being listed, following array items. */
function recursiveDefinition(
  node: JsonObject,
  rendering: Rendering,
  visiting: ReadonlySet<string>,
  nesting = 0,
): string | undefined {
  if (nesting > maximumNesting) {
    return undefined;
  }
  const resolved = resolveReference(node, rendering, visiting);
  if (resolved.recursiveReference !== undefined) {
    return resolved.recursiveReference;
  }
  const { items } = resolved.node;
  const present = (distinctVariants(resolved.node) ?? []).filter(
    (variant) => !(isObject(variant) && variant.type === "null"),
  );
  const inner = isObject(items)
    ? items
    : present.length === 1 && isObject(present[0])
      ? present[0]
      : undefined;
  return inner === undefined
    ? undefined
    : recursiveDefinition(inner, rendering, resolved.visiting, nesting + 1);
}

/** Whether listing a union option says more than "object". */
function informativeVariant(
  variant: unknown,
  rendering: Rendering,
  visiting: ReadonlySet<string>,
): boolean {
  const type = typeName(variant, rendering, visiting, 0);
  return (
    (type !== "object" && type !== "any") ||
    (isObject(variant) &&
      nestedObject(variant, rendering, visiting) !== undefined)
  );
}

/** The union of several object options under a property, following array items, if any. */
function objectUnion(
  node: JsonObject,
  rendering: Rendering,
  visiting: ReadonlySet<string>,
  nesting = 0,
): FieldSource | undefined {
  if (nesting > maximumNesting) {
    return undefined;
  }
  const resolved = resolveReference(node, rendering, visiting);
  if (resolved.recursiveReference !== undefined) {
    return undefined;
  }
  const { items } = resolved.node;
  if (listedObjectVariants(resolved.node, rendering, resolved.visiting) > 1) {
    return resolved;
  }
  // A nullable union wraps the union beside a null option.
  const present = (distinctVariants(resolved.node) ?? []).filter(
    (variant) => !(isObject(variant) && variant.type === "null"),
  );
  if (present.length === 1 && isObject(present[0])) {
    return objectUnion(present[0], rendering, resolved.visiting, nesting + 1);
  }
  return isObject(items)
    ? objectUnion(items, rendering, resolved.visiting, nesting + 1)
    : undefined;
}

const distinctNames = remembered((names: unknown[]) => new Set(names));

/**
 * Lists an object schema's properties, then each option of a union beside them, indented by
 * depth.
 */
function writeProperties(
  rendering: Rendering,
  objectSchema: JsonObject,
  visiting: ReadonlySet<string>,
  depth: number,
  path: string,
): void {
  if (depth > maximumDepth) {
    rendering.depthCutoffs++;
    write(rendering, [plain(`${indentText(depth)}…`)]);
    return;
  }
  /**
   * Lists a field's or option's own fields one level deeper, or, for a shared definition already
   * listed, where its fields are.
   */
  const writeListedAt = (listing: DefinitionListing | undefined): boolean => {
    if (listing === undefined) {
      return false;
    }
    write(rendering, [
      plain(indentText(depth + 1)),
      muted(`Same fields as ${listing.path}.`),
    ]);
    return true;
  };
  const listingOf = (definition: string | undefined) =>
    definition === undefined
      ? undefined
      : rendering.listedDefinitions.get(definition);
  const writeFields = (source: FieldSource, sourcePath: string) => {
    const { definition } = source;
    const earlier = listingOf(definition);
    if (
      earlier !== undefined &&
      (!earlier.cut || depth + 1 >= earlier.depth) &&
      writeListedAt(earlier)
    ) {
      return;
    }
    // Recorded before listing, so references back into it from inside say where it is.
    const listing: DefinitionListing = {
      path: sourcePath,
      depth: depth + 1,
      cut: false,
    };
    if (definition !== undefined) {
      rendering.listedDefinitions.set(definition, listing);
    }
    const linesBefore = rendering.lines.length;
    const cutoffsBefore = rendering.depthCutoffs;
    writeProperties(
      rendering,
      source.node,
      source.visiting,
      depth + 1,
      sourcePath,
    );
    listing.cut = rendering.depthCutoffs > cutoffsBefore;
    if (definition !== undefined && rendering.lines.length === linesBefore) {
      if (earlier === undefined) {
        rendering.listedDefinitions.delete(definition);
      } else {
        rendering.listedDefinitions.set(definition, earlier);
      }
    }
  };
  const alternatives = variants(objectSchema);
  // Options are listed only when at least one says more than "object".
  const listedOptions =
    alternatives?.some((variant) =>
      informativeVariant(variant, rendering, visiting),
    ) === true
      ? alternatives
      : [];
  const inherited = inheritance(objectSchema, rendering, visiting);
  const fields = foldedFields(inherited, rendering);
  const properties = isObject(fields.properties)
    ? Object.entries(fields.properties)
    : [];
  if (properties.length > 0) {
    const required = distinctNames(nonEmptyList(fields.required) ?? []);
    for (const [name, property] of properties) {
      const fieldPath = path === "" ? name : `${path}.${name}`;
      const fieldReference =
        isObject(property) && typeof property.$ref === "string"
          ? knownTarget(rendering, property.$ref)?.reference
          : undefined;
      if (
        fieldReference !== undefined &&
        !rendering.typedFields.has(fieldReference)
      ) {
        rendering.typedFields.set(fieldReference, fieldPath);
      }
      const resolved = isObject(property)
        ? resolveReference(property, rendering, visiting).node
        : {};
      const details = [
        typeName(property, rendering, visiting, depth),
        ...(required.has(name) ? ["required"] : []),
        ...constraintNotes(resolved),
      ];
      write(rendering, [
        plain(indentText(depth)),
        { text: name, tone: "name" },
        muted(`  ${details.join(", ")}`),
      ]);
      writeDescription(rendering, resolved.description, depth + 1);
      const fields = isObject(property)
        ? (nestedObject(property, rendering, visiting) ??
          objectUnion(property, rendering, visiting))
        : undefined;
      if (fields !== undefined) {
        writeFields(fields, fieldPath);
      } else if (isObject(property)) {
        writeListedAt(
          listingOf(recursiveDefinition(property, rendering, visiting)),
        );
      }
    }
  }
  if (inherited.cut) {
    write(rendering, [plain(`${indentText(depth)}…`)]);
  }
  if (properties.length > 0 && listedOptions.length > 0) {
    write(rendering, [plain(indentText(depth)), muted("And one of:")]);
  }
  listedOptions.forEach((variant, index) => {
    const heading: TextLine = [
      plain(indentText(depth)),
      { text: `Option ${index + 1}`, tone: "name" },
    ];
    write(rendering, heading);
    const linesAfterHeading = rendering.lines.length;
    const fields = isObject(variant)
      ? nestedObject(variant, rendering, visiting)
      : undefined;
    if (fields !== undefined) {
      writeFields(
        fields,
        `${path === "" ? "" : `${path} `}option ${index + 1}`,
      );
    }
    if (rendering.lines.length === linesAfterHeading) {
      rendering.lines[linesAfterHeading - 1] = fittedLine([
        ...heading,
        muted(`  ${typeName(variant, rendering, visiting, depth)}`),
      ]);
    }
  });
}

function rawSchemaLines(hostName: string, schema: JsonObject): TextLine[] {
  return [
    [muted(`${hostName} reported this input schema:`)],
    ...JSON.stringify(schema, undefined, indentWidth)
      .split("\n")
      .map((line) => fittedLine([muted(line)])),
  ];
}

function capped(lines: TextLine[]): TextLine[] {
  if (lines.length <= maximumLines) {
    return lines;
  }
  return [
    ...lines.slice(0, maximumLines),
    [muted(`… ${lines.length - maximumLines} more lines not shown.`)],
  ];
}

function rootLines(rendering: Rendering, schema: JsonObject): TextLine[] {
  const noneVisiting = new Set<string>();
  const nested = nestedObject(schema, rendering, noneVisiting);
  if (nested !== undefined) {
    writeProperties(rendering, nested.node, nested.visiting, 0, "");
    if (rendering.lines.length > 0) {
      return rendering.lines;
    }
  }
  const resolved = resolveReference(schema, rendering, noneVisiting).node;
  const alternatives = variants(resolved);
  const informative = alternatives?.some((variant) =>
    informativeVariant(variant, rendering, noneVisiting),
  );
  if (informative === true) {
    write(rendering, [muted("Takes one of these inputs:")]);
    writeProperties(rendering, resolved, noneVisiting, 0, "");
    return rendering.lines;
  }
  const type = typeName(schema, rendering, noneVisiting, 0);
  if (type === "object" || type === "any") {
    return alternatives !== undefined ||
      nonEmptyList(resolved.allOf) !== undefined
      ? capped(rawSchemaLines(rendering.hostName, schema))
      : [[muted("Takes no input.")]];
  }
  return [fittedLine([plain("Input is "), { text: type, tone: "name" }])];
}

/**
 * Renders a tool's input JSON schema as indented, readable lines. A shared definition's fields
 * are listed once, and a schema too large to show is cut short with a note. `hostName` names the
 * host in notes about what it reported.
 */
export function schemaLines(schema: unknown, hostName: string): TextLine[] {
  if (!isObject(schema)) {
    return [[muted(`${hostName} did not report an input schema.`)]];
  }
  const rendering: Rendering = {
    hostName,
    root: schema,
    lines: [],
    remainingLookups: maximumReferenceLookups,
    remainingEntries: maximumEntries,
    remainingCharacters: maximumCharacters,
    listedDefinitions: new Map(),
    depthCutoffs: 0,
    typedFields: new Map(),
    inheritances: new WeakMap(),
    referenceNames: new Map(),
    targets: new Map(),
  };
  try {
    return rootLines(rendering, schema);
  } catch (error) {
    if (error instanceof SchemaTooLarge && rendering.lines.length > 0) {
      return [
        ...rendering.lines,
        [muted("… Schema too large to show in full.")],
      ];
    }
    return capped(rawSchemaLines(rendering.hostName, schema));
  }
}

export function linesText(lines: readonly TextLine[]): string {
  return lines
    .map((line) => line.map((segment) => segment.text).join(""))
    .join("\n");
}
