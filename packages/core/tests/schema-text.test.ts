import assert from "node:assert/strict";
import { test } from "node:test";
import {
  schemaLines as hostSchemaLines,
  linesText,
} from "../src/schema-text.ts";

// The host's name only appears in notes about what the host reported.
const schemaLines = (schema: unknown) => hostSchemaLines(schema, "OpenCode");
const render = (schema: unknown) => linesText(schemaLines(schema));

test("properties show their type, whether they're required, constraints and description", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        url: { type: "string", format: "uri", description: "Where to fetch" },
        format: {
          type: "string",
          enum: ["text", "markdown"],
          default: "markdown",
        },
        timeout: { type: "number", exclusiveMinimum: 0, maximum: 120 },
        offset: {
          type: "integer",
          minimum: 0,
          maximum: Number.MAX_SAFE_INTEGER,
        },
      },
      required: ["url"],
    }),
    [
      "url  string, required, format uri",
      "  Where to fetch",
      'format  "text" | "markdown", default "markdown"',
      "timeout  number, > 0, ≤ 120",
      "offset  integer, ≥ 0",
    ].join("\n"),
  );
});

test("objects inside arrays are listed under their property", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        todos: {
          type: "array",
          description: "The updated todo list",
          items: {
            type: "object",
            properties: {
              content: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
            },
            required: ["content"],
          },
        },
      },
      required: ["todos"],
    }),
    [
      "todos  array of objects, required",
      "  The updated todo list",
      "  content  string, required",
      "  tags  array of strings",
    ].join("\n"),
  );
});

test("unions, nullable types and maps read as their alternatives", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        path: { anyOf: [{ type: "string" }, { type: "null" }] },
        mode: { type: ["string", "null"] },
        env: { type: "object", additionalProperties: { type: "string" } },
        kind: { const: "file" },
        value: {},
      },
    }),
    [
      "path  string | null",
      "mode  string | null",
      "env  object with string values",
      'kind  "file"',
      "value  any",
    ].join("\n"),
  );
});

test("tuples list their element types, then the type of any further elements", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        point: {
          type: "array",
          prefixItems: [{ type: "number" }, { type: "string" }],
        },
        rest: {
          type: "array",
          prefixItems: [{ type: "string" }],
          items: { type: "number" },
        },
        legacy: {
          type: "array",
          items: [{ type: "boolean" }],
          additionalItems: { type: "string" },
        },
        empty: { type: "array", items: [] },
      },
    }),
    [
      "point  tuple of number, string",
      "rest  tuple of string, then numbers",
      "legacy  tuple of boolean, then strings",
      "empty  array",
    ].join("\n"),
  );
});

test("local references are followed and recursive ones are named instead of expanded", () => {
  assert.equal(
    render({
      type: "object",
      $defs: {
        Node: {
          type: "object",
          description: "A tree node",
          properties: {
            name: { type: "string" },
            children: { type: "array", items: { $ref: "#/$defs/Node" } },
          },
        },
      },
      properties: { root: { $ref: "#/$defs/Node" } },
      required: ["root"],
    }),
    [
      "root  object, required",
      "  A tree node",
      "  name  string",
      "  children  array of Nodes",
      "    Same fields as root.",
    ].join("\n"),
  );
});

test("references into $defs resolve under definitions, as Kilo serves zod tools", () => {
  assert.equal(
    render({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        home: { $ref: "#/$defs/Address" },
        work: { $ref: "#/$defs/Address" },
      },
      required: ["home"],
      definitions: {
        Address: {
          id: "Address",
          type: "object",
          properties: { street: { type: "string" }, city: { type: "string" } },
          required: ["street", "city"],
        },
      },
    }),
    [
      "home  object, required",
      "  street  string, required",
      "  city  string, required",
      "work  object",
      "  Same fields as home.",
    ].join("\n"),
  );
  assert.equal(
    render({
      type: "object",
      properties: { point: { $ref: "#/definitions/Point" } },
      $defs: {
        Point: { type: "object", properties: { x: { type: "number" } } },
      },
    }),
    ["point  object", "  x  number"].join("\n"),
  );
});

test("a definition that only refers to another is followed, and a loop of them ends", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        location: { $ref: "#/$defs/Location", description: "Where to look" },
        loop: { $ref: "#/$defs/A" },
      },
      $defs: {
        Location: { $ref: "#/$defs/Place" },
        Place: { type: "object", properties: { name: { type: "string" } } },
        A: { $ref: "#/$defs/B" },
        B: { $ref: "#/$defs/A" },
      },
    }),
    ["location  object", "  Where to look", "  name  string", "loop  A"].join(
      "\n",
    ),
  );
});

test("recursive zod schemas with generated names say what they are, not always object", () => {
  const recursive = (field: string, definition: unknown) => ({
    type: "object",
    properties: { [field]: { $ref: "#/$defs/__schema0" } },
    required: [field],
    definitions: { __schema0: definition },
  });
  const self = { $ref: "#/$defs/__schema0" };
  assert.equal(
    render(
      recursive("value", {
        anyOf: [
          { type: "string" },
          { type: "number" },
          { type: "null" },
          { type: "array", items: self },
          {
            type: "object",
            propertyNames: { type: "string" },
            additionalProperties: self,
          },
        ],
      }),
    ),
    "value  string | number | null | array of items of same type as value | object with same type as value values, required",
  );
  assert.equal(
    render(recursive("list", { type: "array", items: self })),
    "list  array of arrays, required",
  );
  assert.equal(
    render(
      recursive("expr", {
        anyOf: [
          {
            type: "object",
            properties: { args: { type: "array", items: self } },
          },
          { type: "object", properties: { value: { type: "number" } } },
        ],
      }),
    ),
    [
      "expr  object, required",
      "  Option 1",
      "    args  array of objects",
      "      Same fields as expr.",
      "  Option 2",
      "    value  number",
    ].join("\n"),
  );
});

test("long chains of definitions that only refer to another say the chain is too long", () => {
  const length = 20_000;
  const definitions: Record<string, unknown> = {
    [`D${length}`]: { type: "string" },
  };
  for (let index = 0; index < length; index++) {
    definitions[`D${index}`] = { $ref: `#/definitions/D${index + 1}` };
  }
  const started = performance.now();
  const text = render({
    type: "object",
    properties: { x: { $ref: "#/definitions/D0" } },
    definitions,
  });
  assert.ok(performance.now() - started < 2_000);
  assert.equal(text, "x  reference chain too long");
});

test("a definition reached as both $defs and definitions is listed once", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        home: { $ref: "#/$defs/Address" },
        work: { $ref: "#/definitions/Address" },
      },
      definitions: {
        Address: { type: "object", properties: { city: { type: "string" } } },
      },
    }),
    [
      "home  object",
      "  city  string",
      "work  object",
      "  Same fields as home.",
    ].join("\n"),
  );
});

test("references that name nothing say so instead of showing any", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        missing: { $ref: "#/$defs/Missing" },
        remote: {
          type: "array",
          items: { $ref: "https://example.com/tag.json" },
        },
        typed: { $ref: "#/$defs/Missing", type: "string" },
      },
    }),
    [
      "missing  unresolved reference Missing",
      "remote  array of items of unresolved reference tag.json",
      "typed  string",
    ].join("\n"),
  );
});

test("schemas without properties say so instead of rendering nothing", () => {
  assert.equal(render({ type: "object", properties: {} }), "Takes no input.");
  assert.equal(render({ type: "object" }), "Takes no input.");
  assert.equal(render({ type: "string" }), "Input is string");
  assert.equal(render(undefined), "OpenCode did not report an input schema.");
});

test("names and types are toned separately for the viewer", () => {
  assert.deepEqual(
    schemaLines({ type: "object", properties: { id: { type: "string" } } }),
    [
      [
        { text: "", tone: "plain" },
        { text: "id", tone: "name" },
        { text: "  string", tone: "muted" },
      ],
    ],
  );
});

test("a root union lists each input shape instead of claiming no input", () => {
  assert.equal(
    render({
      anyOf: [
        {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
        },
        { type: "object", properties: { url: { type: "string" } } },
        { type: "string" },
      ],
    }),
    [
      "Takes one of these inputs:",
      "Option 1",
      "  path  string, required",
      "Option 2",
      "  url  string",
      "Option 3  string",
    ].join("\n"),
  );
});

test("allOf members are merged into one property list", () => {
  assert.equal(
    render({
      $defs: { Paging: { properties: { limit: { type: "integer" } } } },
      allOf: [
        {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
        { $ref: "#/$defs/Paging" },
      ],
    }),
    ["query  string, required", "limit  integer"].join("\n"),
  );
});

test("a combinator root that can't be listed falls back to the raw schema", () => {
  const schema = { type: "object", oneOf: [{ required: ["a"] }] };
  assert.equal(
    render(schema),
    [
      "OpenCode reported this input schema:",
      JSON.stringify(schema, undefined, 2),
    ].join("\n"),
  );
});

test("malformed or odd schema parts render instead of throwing", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        broken: { $ref: "#/$defs/%E0%A4%A" },
        nothing: false,
        untyped: { type: [] },
        code: { type: "string", pattern: "^\\d+\nb$" },
      },
    }),
    [
      "broken  unresolved reference %E0%A4%A",
      "nothing  never",
      "untyped  any",
      'code  string, pattern "^\\d+\\nb$"',
    ].join("\n"),
  );
});

test("schemas that no value matches read never, or add nothing to an object or tuple", () => {
  // The target of OpenCode's automation_create, where each option forbids the other's fields.
  assert.equal(
    render({
      type: "object",
      properties: {
        to: {
          anyOf: [
            {
              type: "object",
              properties: {
                session: { type: "string" },
                subagent: { not: {} },
              },
              required: ["session"],
            },
            {
              type: "object",
              properties: {
                subagent: { type: "string" },
                session: { $ref: "#/$defs/Absent" },
              },
              required: ["subagent"],
            },
          ],
        },
        excluded: { not: { type: "string" } },
        empty: { type: "object", additionalProperties: { not: {} } },
        pair: {
          type: "array",
          prefixItems: [{ type: "string" }, { type: "number" }],
          items: { not: {} },
        },
      },
      $defs: { Absent: { not: {} } },
    }),
    [
      "to  object",
      "  Option 1",
      "    session  string, required",
      "    subagent  never",
      "  Option 2",
      "    subagent  string, required",
      "    session  never",
      "excluded  any",
      "empty  object",
      "pair  tuple of string, number",
    ].join("\n"),
  );
});

test("a union leaves out options no value can match", () => {
  // zod-to-json-schema writes an optional value inside a union as `{"not": {}}` beside it.
  assert.equal(
    render({
      type: "object",
      properties: {
        name: { anyOf: [{ not: {} }, { type: "string" }, { type: "null" }] },
        address: {
          anyOf: [
            { not: {} },
            { type: "object", properties: { city: { type: "string" } } },
          ],
        },
        nothing: { anyOf: [{ not: {} }, false] },
      },
    }),
    [
      "name  string | null",
      "address  object",
      "  city  string",
      "nothing  never",
    ].join("\n"),
  );
});

test("very long schemas are cut short with a note", () => {
  const properties = Object.fromEntries(
    Array.from({ length: 450 }, (_, index) => [
      `field${index}`,
      { type: "string" },
    ]),
  );
  const lines = schemaLines({ type: "object", properties });
  assert.equal(lines.length, 401);
  assert.equal(
    linesText(lines.slice(-1)),
    "… Schema too large to show in full.",
  );
});

test("a shared definition's fields are listed once, and later uses say where", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        home: { $ref: "#/$defs/Address" },
        work: { $ref: "#/$defs/Address", description: "Office address" },
        stops: {
          type: "array",
          items: {
            oneOf: [
              { $ref: "#/$defs/Address" },
              { type: "object", properties: { lat: { type: "number" } } },
            ],
          },
        },
        billing: {
          $ref: "#/$defs/Address",
          properties: { vat: { type: "string" } },
        },
      },
      $defs: {
        Address: {
          type: "object",
          properties: { street: { type: "string" }, city: { type: "string" } },
          required: ["street"],
        },
      },
    }),
    [
      "home  object",
      "  street  string, required",
      "  city  string",
      "work  object",
      "  Office address",
      "  Same fields as home.",
      "stops  array of objects",
      "  Option 1",
      "    Same fields as home.",
      "  Option 2",
      "    lat  number",
      "billing  object",
      "  vat  string",
    ].join("\n"),
  );
});

/** Definitions D0 to D(levels - 1), each with `breadth` fields that all refer to the next. */
function fannedOutDefinitions(breadth: number, levels: number) {
  return Object.fromEntries(
    Array.from({ length: levels }, (_, level) => [
      `D${level}`,
      {
        type: "object",
        properties: Object.fromEntries(
          Array.from({ length: breadth }, (_, field) => [
            `f${field}`,
            level === levels - 1
              ? { type: "string" }
              : { $ref: `#/definitions/D${level + 1}` },
          ]),
        ),
      },
    ]),
  );
}

test("references that fan out list each level once instead of every path", () => {
  const lines = schemaLines({
    type: "object",
    properties: { query: { $ref: "#/definitions/D0" } },
    definitions: fannedOutDefinitions(8, 10),
  });
  const text = linesText(lines);
  assert.ok(lines.length < 200, `${lines.length} lines`);
  assert.match(text, /^ {4}f1 {2}object\n {6}Same fields as query\.f0\.f0\.$/m);
  assert.doesNotMatch(text, /Schema too large/);
});

test("zod-style references that fan out stay bounded once they resolve", () => {
  const definitions: unknown = JSON.parse(
    JSON.stringify(fannedOutDefinitions(8, 10)).replaceAll(
      "#/definitions/",
      "#/$defs/",
    ),
  );
  const lines = schemaLines({
    type: "object",
    properties: { query: { $ref: "#/$defs/D0" } },
    definitions,
  });
  assert.ok(lines.length < 200, `${lines.length} lines`);
  assert.match(linesText(lines), /Same fields as query\.f0\./);
});

test("a shared definition first listed past the depth limit is listed in full where there's room", () => {
  let nested: Record<string, unknown> = {
    type: "object",
    properties: { addr: { $ref: "#/$defs/Address" } },
  };
  for (const name of ["g", "f", "e", "d", "c", "b"]) {
    nested = { type: "object", properties: { [name]: nested } };
  }
  const text = render({
    type: "object",
    properties: { a: nested, billing: { $ref: "#/$defs/Address" } },
    $defs: {
      Address: {
        type: "object",
        properties: {
          street: { type: "string" },
          geo: { type: "object", properties: { lat: { type: "number" } } },
        },
      },
    },
  });
  assert.match(
    text,
    /^billing {2}object\n {2}street {2}string\n {2}geo {2}object\n {4}lat {2}number$/m,
  );
});

test("long enums, tuples, unions and text are shortened to fit a line", () => {
  const values = Array.from({ length: 2000 }, (_, index) => `value-${index}`);
  const properties = Object.fromEntries(
    Array.from({ length: 400 }, (_, index) => [
      `p${index}`,
      { $ref: "#/definitions/Values" },
    ]),
  );
  const schema = {
    type: "object",
    properties: {
      tuple: {
        type: "array",
        items: Array.from({ length: 1000 }, () => ({ type: "string" })),
      },
      union: {
        anyOf: Array.from({ length: 30 }, (_, index) => ({ const: index })),
      },
      described: { type: "string", description: "x".repeat(100_000) },
      ...properties,
    },
    definitions: { Values: { enum: values } },
  };
  const started = performance.now();
  const lines = linesText(schemaLines(schema)).split("\n");
  assert.ok(performance.now() - started < 2_000);
  assert.equal(
    lines[0],
    "tuple  tuple of string, string, string, string, string, string, string, string, string, string, … 990 more",
  );
  assert.equal(
    lines[1],
    "union  0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | … 20 more",
  );
  assert.match(lines.at(-2) ?? "", /^p\d+ {2}"value-0" \| .* \| … \d+ more$/);
  assert.ok(lines.every((line) => line.length <= 400));
});

test("long chains of array items and allOf members are followed only so far", () => {
  const length = 5_000;
  const chain = (link: (next: string) => Record<string, unknown>) => ({
    type: "object",
    properties: { x: { $ref: "#/definitions/D0" } },
    definitions: {
      ...Object.fromEntries(
        Array.from({ length }, (_, index) => [
          `D${index}`,
          link(`#/definitions/D${index + 1}`),
        ]),
      ),
      [`D${length}`]: {
        type: "object",
        properties: { leaf: { type: "string" } },
      },
    },
  });
  const started = performance.now();
  const items = render(
    chain((next) => ({ type: "array", items: { $ref: next } })),
  );
  const allOf = render(
    chain((next) => ({ allOf: [{ $ref: next }], properties: {} })),
  );
  assert.ok(performance.now() - started < 2_000);
  assert.match(items, /^x {2}array of items of array of .*…$/);
  assert.match(allOf, /^x {2}object$/m);
});

test("long type lists are named once each and stay listable", () => {
  let schema: Record<string, unknown> = { type: "string" };
  for (let level = 0; level < 3; level++) {
    schema = {
      type: [...Array<string>(2999).fill("array"), "null"],
      items: schema,
    };
  }
  assert.equal(
    render({
      type: "object",
      properties: { a: schema, b: { type: ["string", "null", "string"] } },
    }),
    [
      "a  array of items of array of items of array of strings | null | null | null",
      "b  string | null",
    ].join("\n"),
  );
});

test("a huge const or default shared by many fields is shortened without stalling", () => {
  const huge = "x".repeat(10_000_000);
  const properties = Object.fromEntries(
    Array.from({ length: 100 }, (_, index) => [
      `p${index}`,
      { $ref: "#/definitions/Huge" },
    ]),
  );
  const started = performance.now();
  const lines = schemaLines({
    type: "object",
    properties,
    definitions: { Huge: { const: huge, default: { text: huge } } },
  });
  assert.ok(performance.now() - started < 2_000);
  assert.equal(lines.length, 100);
  assert.match(
    linesText(lines.slice(0, 1)),
    /^p0 {2}"x+"…, default \{"text":"x+…$/,
  );
});

test("allOf members nested too deeply to follow are marked as left out", () => {
  const length = 5_000;
  const definitions: Record<string, unknown> = {
    [`D${length}`]: {
      type: "object",
      properties: { leaf: { type: "string" } },
    },
  };
  for (let index = 0; index < length; index++) {
    definitions[`D${index}`] = {
      allOf: [{ $ref: `#/definitions/D${index + 1}` }],
      properties: { [`p${index}`]: { type: "string" } },
    };
  }
  const lines = render({
    type: "object",
    properties: { x: { $ref: "#/definitions/D0" } },
    definitions,
  }).split("\n");
  assert.equal(lines[0], "x  object");
  assert.equal(lines.at(-2), "  p0  string");
  assert.equal(lines.at(-1), "  …");
});

test("unions whose references fan out are cut short instead of stalling", () => {
  const levels = 9;
  const definitions = Object.fromEntries(
    Array.from({ length: levels }, (_, level) => [
      `U${level}`,
      level === levels - 1
        ? { type: "object", properties: { leaf: { type: "string" } } }
        : {
            anyOf: Array.from({ length: 6 }, () => ({
              $ref: `#/definitions/U${level + 1}`,
            })),
          },
    ]),
  );
  const schema = {
    type: "object",
    properties: { value: { $ref: "#/definitions/U0" } },
    definitions,
  };
  const started = performance.now();
  const lines = schemaLines(schema);
  assert.ok(performance.now() - started < 2_000);
  assert.equal(
    linesText(lines.slice(0, 1)),
    "OpenCode reported this input schema:",
  );
  assert.ok(lines.length <= 401);
});

/** Definitions that each name the next four times under `keyword`, ending in `last`. */
function fannedOut(
  levels: number,
  keyword: "allOf" | "anyOf",
  last: object,
  besideReference: object = {},
) {
  return Object.fromEntries(
    Array.from({ length: levels }, (_, level) => [
      `D${level}`,
      level === levels - 1
        ? last
        : {
            [keyword]: Array.from({ length: 4 }, () => ({
              $ref: `#/definitions/D${level + 1}`,
              ...besideReference,
            })),
          },
    ]),
  );
}

/** Levels of definitions that each inherit three neighbors of the next level. */
function inheritanceGraph(levels: number) {
  const definitions: Record<string, unknown> = {
    D0: { $ref: "#/definitions/Level0_0" },
  };
  for (let level = 0; level < levels; level++) {
    for (let index = 0; index <= level * 2; index++) {
      definitions[`Level${level}_${index}`] =
        level === levels - 1
          ? { type: "object", properties: { id: {} } }
          : {
              allOf: [0, 1, 2].map((offset) => ({
                $ref: `#/definitions/Level${level + 1}_${index + offset}`,
              })),
            };
    }
  }
  return definitions;
}

/** `D0`, a chain of definitions that only refer onward or, every 60th, hold the next, to `last`. */
function chained(
  length: number,
  keyword: "allOf" | "anyOf",
  last: object,
  name = "D",
) {
  const definitions: Record<string, unknown> = {};
  for (let index = 0; index < length; index++) {
    const next = { $ref: `#/definitions/${name}${index + 1}` };
    definitions[`${name}${index}`] =
      index % 60 === 59 ? { [keyword]: [next] } : next;
  }
  return { ...definitions, [`${name}${length}`]: last };
}

test("schemas that go through large definitions over and over are cut short", () => {
  const names = Array.from({ length: 1_000 }, (_, index) => `name${index}`);
  const byName = Object.fromEntries(names.map((name) => [name, {}]));
  // Referring back to the first definition keeps what's inherited from being reused.
  const back = { $ref: "#/definitions/D0" };
  const largeDefinitions = {
    fields: fannedOut(7, "allOf", { allOf: [back], properties: byName }),
    "required names": fannedOut(7, "allOf", {
      allOf: [back],
      properties: { id: {} },
      required: names,
    }),
    members: fannedOut(7, "allOf", { allOf: [back, ...names] }),
    "inherited definitions": inheritanceGraph(60),
    "keywords beside references": fannedOut(7, "anyOf", {}, byName),
    "references being followed": chained(3_000, "allOf", {
      allOf: names.map(() => ({ $ref: "#/definitions/Text" })),
    }),
    "references checked for reuse": {
      ...chained(480, "anyOf", {
        anyOf: names.slice(0, 30).map(() => ({ $ref: "#/definitions/Kinds" })),
      }),
      ...chained(1_800, "allOf", {}, "Parent"),
      Kinds: {
        anyOf: names
          .slice(0, 60)
          .map(() => ({ allOf: [{ $ref: "#/definitions/Kind" }] })),
      },
      Kind: { allOf: [{ $ref: "#/definitions/Parent0" }] },
    },
  };
  for (const [part, definitions] of Object.entries(largeDefinitions)) {
    const lines = render({
      type: "object",
      properties: {
        first: { type: "string" },
        value: { $ref: "#/definitions/D0" },
        last: { type: "string" },
      },
      definitions: { ...definitions, Text: { type: "string" } },
    }).split("\n");
    assert.equal(lines[0], "first  string");
    assert.equal(lines.at(-1), "… Schema too large to show in full.", part);
    assert.ok(lines.length <= 3, part);
  }
});

test("tens of thousands of fields inherited over many levels are still listed", () => {
  const definitions: Record<string, unknown> = {};
  for (let level = 0; level < 60; level++) {
    const names = Array.from(
      { length: 450 },
      (_, index) => `f${level}_${index}`,
    );
    definitions[`Level${level}`] = {
      allOf: level === 0 ? [] : [{ $ref: `#/definitions/Level${level - 1}` }],
      properties: Object.fromEntries(names.map((name) => [name, {}])),
      required: names,
    };
  }
  const lines = render({ $ref: "#/definitions/Level59", definitions }).split(
    "\n",
  );
  assert.equal(lines.length, 401);
  assert.equal(lines[399], "f0_399  any, required");
});

test("a large part of a schema is gone through once, not for each reference to it", () => {
  const width = 1_000;
  const names = Array.from({ length: width }, (_, index) => `name${index}`);
  const byName = Object.fromEntries(names.map((name) => [name, {}]));
  let reads = 0;
  const counted = <Part extends object>(part: Part): Part =>
    new Proxy(part, {
      get(target, key, receiver) {
        reads++;
        return Reflect.get(target, key, receiver) as unknown;
      },
      ownKeys(target) {
        const keys = Reflect.ownKeys(target);
        reads += keys.length;
        return keys;
      },
    });
  const start = { $ref: "#/definitions/D0" };
  const largeParts = {
    "keywords beside a reference that names nothing": fannedOut(6, "anyOf", {
      anyOf: [counted({ $ref: "#/definitions/Missing", ...byName })],
    }),
    "fields beside a union": fannedOut(6, "anyOf", {
      properties: counted(byName),
      anyOf: [{ type: "null" }, { type: "string" }],
    }),
    "type names": fannedOut(6, "anyOf", { type: counted(names) }),
    "options that aren't schemas": fannedOut(6, "anyOf", {
      anyOf: counted(names),
    }),
    "options of a recursive definition": {
      ...fannedOut(6, "anyOf", { $ref: "#/definitions/__schema0" }),
      __schema0: { anyOf: counted([start, ...names]) },
    },
    "a reference many keys deep": {
      ...fannedOut(6, "anyOf", {
        anyOf: [{ $ref: `#/definitions/deep${"/deep".repeat(width)}` }],
      }),
      deep: names.reduce((deep) => counted({ deep }), {}),
    },
    "required names": {
      D0: {
        properties: Object.fromEntries(
          names
            .slice(0, 100)
            .map((name) => [
              name,
              { $ref: "#/definitions/Record", properties: { id: {} } },
            ]),
        ),
      },
      Record: { required: counted(names) },
    },
  };
  for (const [name, definitions] of Object.entries(largeParts)) {
    reads = 0;
    render({
      type: "object",
      properties: { value: { $ref: "#/definitions/__schema0" } },
      definitions: { __schema0: start, ...definitions },
    });
    assert.ok(reads < 200 * width, `${name} read ${reads} times`);
  }
});

test("definitions inherited many times over are listed in full", () => {
  assert.equal(
    render({
      type: "object",
      properties: { value: { $ref: "#/definitions/D0" } },
      definitions: fannedOut(12, "allOf", {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      }),
    }),
    ["value  object", "  id  string, required"].join("\n"),
  );

  const definitions: Record<string, unknown> = {};
  for (let level = 0; level < 5; level++) {
    definitions[`Level${level}`] = {
      allOf: level === 0 ? [] : [{ $ref: `#/definitions/Level${level - 1}` }],
      properties: Object.fromEntries(
        Array.from({ length: 100 }, (_, index) => [`f${level}_${index}`, {}]),
      ),
    };
  }
  const kinds = Array.from({ length: 400 }, (_, index) => `Kind${index}`);
  for (const kind of kinds) {
    definitions[kind] = {
      allOf: [{ $ref: "#/definitions/Level4" }],
      properties: { kind: { const: kind } },
    };
  }
  const lines = render({
    type: "object",
    properties: {
      resource: {
        oneOf: kinds.map((kind) => ({ $ref: `#/definitions/${kind}` })),
      },
    },
    definitions,
  }).split("\n");
  assert.equal(lines.length, 401);
  assert.equal(lines[1], "  Option 1");
  assert.equal(lines[2], "    f0_0  any");
});

test("a definition inherited while it is being listed adds nothing there", () => {
  const definitions = {
    Event: {
      type: "object",
      properties: {
        name: { type: "string" },
        cause: { allOf: [{ $ref: "#/definitions/Failure" }] },
      },
    },
    Failure: {
      allOf: [{ $ref: "#/definitions/Event" }],
      properties: { code: { type: "integer" } },
    },
  };
  const event = { $ref: "#/definitions/Event" };
  const failure = { $ref: "#/definitions/Failure" };
  const eventLines = (name: string) => [
    `${name}  object`,
    "  name  string",
    "  cause  object",
    "    code  integer",
  ];
  const failureLines = (name: string) => [
    `${name}  object`,
    "  name  string",
    "  cause  any",
    "  code  integer",
  ];
  assert.equal(
    render({ properties: { a: failure, b: event }, definitions }),
    [...failureLines("a"), ...eventLines("b")].join("\n"),
  );
  assert.equal(
    render({ properties: { a: event, b: failure }, definitions }),
    [...eventLines("a"), ...failureLines("b")].join("\n"),
  );
});

test("fields beside a reference replace the definition's own but not its inherited ones", () => {
  const required = ["id"];
  assert.equal(
    render({
      type: "object",
      properties: {
        a: { $ref: "#/definitions/User" },
        b: { $ref: "#/definitions/User", required },
        c: {
          $ref: "#/definitions/User",
          required,
          properties: { team: { type: "string" } },
        },
      },
      definitions: {
        Record: { type: "object", properties: { id: { type: "string" } } },
        User: {
          allOf: [{ $ref: "#/definitions/Record" }],
          properties: { email: { type: "string" } },
        },
      },
    }),
    [
      "a  object",
      "  id  string",
      "  email  string",
      "b  object",
      "  id  string, required",
      "  email  string",
      "c  object",
      "  id  string, required",
      "  team  string",
    ].join("\n"),
  );
});

test("inheritance is cut only where it is nested too deeply", () => {
  const definitions: Record<string, unknown> = {
    D0: { type: "object", properties: { p0: {} } },
  };
  for (let level = 1; level <= 70; level++) {
    definitions[`D${level}`] = {
      allOf: [{ $ref: `#/definitions/D${level - 1}` }],
      properties: { [`p${level}`]: {} },
    };
  }
  const listing = (name: string, first: number, last: number) => [
    `${name}  object`,
    ...Array.from(
      { length: last - first + 1 },
      (_, index) => `  p${first + index}  any`,
    ),
  ];
  assert.equal(
    render({
      type: "object",
      properties: {
        deep: { $ref: "#/definitions/D70" },
        shallow: { $ref: "#/definitions/D60" },
        deepAgain: { $ref: "#/definitions/D69" },
      },
      definitions,
    }),
    [
      ...listing("deep", 5, 70),
      "  …",
      ...listing("shallow", 0, 60),
      ...listing("deepAgain", 4, 69),
      "  …",
    ].join("\n"),
  );
});

test("self-referencing allOf members render instead of overflowing the stack", () => {
  assert.match(
    render({ allOf: [{ $ref: "#" }] }),
    /^OpenCode reported this input schema:/,
  );
  assert.equal(
    render({
      type: "object",
      properties: { a: { $ref: "#/$defs/B" } },
      $defs: { B: { allOf: [{ $ref: "#/$defs/B" }] } },
    }),
    "a  any",
  );
});

test("a property that is a union of objects lists each option's fields", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        target: {
          oneOf: [
            {
              type: "object",
              properties: { kind: { const: "file" }, path: { type: "string" } },
            },
            { type: "object", properties: { kind: { const: "url" } } },
          ],
        },
      },
    }),
    [
      "target  object",
      "  Option 1",
      '    kind  "file"',
      "    path  string",
      "  Option 2",
      '    kind  "url"',
    ].join("\n"),
  );
});

test("a root object with empty properties beside a union lists each option's fields", () => {
  const variant = (kind: string, field: string) => ({
    type: "object",
    properties: {
      kind: { type: "string", const: kind },
      [field]: { type: "string" },
    },
    required: ["kind", field],
    additionalProperties: false,
  });
  for (const key of ["anyOf", "oneOf"]) {
    assert.equal(
      render({
        type: "object",
        properties: {},
        [key]: [variant("file", "path"), variant("url", "url")],
      }),
      [
        "Takes one of these inputs:",
        "Option 1",
        '  kind  "file", required',
        "  path  string, required",
        "Option 2",
        '  kind  "url", required',
        "  url  string, required",
      ].join("\n"),
    );
  }
});

test("unions inside array items list each option's fields under the array", () => {
  assert.equal(
    render({
      type: "object",
      properties: {
        edits: {
          type: "array",
          description: "Edits to apply",
          items: {
            anyOf: [
              {
                type: "object",
                properties: { oldString: { type: "string" } },
                required: ["oldString"],
              },
              { $ref: "#/$defs/Insert" },
            ],
          },
        },
        groups: {
          type: "array",
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {},
              oneOf: [
                { type: "object", properties: { a: { type: "number" } } },
                { type: "object", properties: { b: { type: "number" } } },
              ],
            },
          },
        },
      },
      $defs: {
        Insert: { type: "object", properties: { line: { type: "integer" } } },
      },
    }),
    [
      "edits  array of objects",
      "  Edits to apply",
      "  Option 1",
      "    oldString  string, required",
      "  Option 2",
      "    line  integer",
      "groups  array of items of array of objects",
      "  Option 1",
      "    a  number",
      "  Option 2",
      "    b  number",
    ].join("\n"),
  );
});

test("properties shared by every option are listed before the options", () => {
  assert.equal(
    render({
      type: "object",
      properties: { mode: { type: "string" } },
      required: ["mode"],
      oneOf: [
        { type: "object", properties: { path: { type: "string" } } },
        { type: "object", properties: { url: { type: "string" } } },
        { required: ["mode"] },
      ],
    }),
    [
      "mode  string, required",
      "And one of:",
      "Option 1",
      "  path  string",
      "Option 2",
      "  url  string",
      "Option 3  any",
    ].join("\n"),
  );
});

test("nullable unions list each option's fields, directly and inside array items", () => {
  const union = {
    anyOf: [
      { type: "object", properties: { path: { type: "string" } } },
      { type: "object", properties: { url: { type: "string" } } },
    ],
  };
  assert.equal(
    render({
      type: "object",
      properties: {
        target: { anyOf: [union, { type: "null" }] },
        targets: {
          anyOf: [{ type: "array", items: union }, { type: "null" }],
        },
      },
    }),
    [
      "target  object | null",
      "  Option 1",
      "    path  string",
      "  Option 2",
      "    url  string",
      "targets  array of objects | null",
      "  Option 1",
      "    path  string",
      "  Option 2",
      "    url  string",
    ].join("\n"),
  );
});

test("every schema keyword with a huge value renders quickly and within the line length", () => {
  // JSON Schema 2020-12 and draft-07 keywords, and the OpenAPI ones some tools send.
  const keywords = [
    ...["$id", "$schema", "$ref", "$anchor", "$dynamicRef", "$dynamicAnchor"],
    ...["$vocabulary", "$comment", "$defs", "definitions", "$recursiveRef"],
    ...["$recursiveAnchor", "prefixItems", "items", "additionalItems"],
    ...["contains", "properties", "additionalProperties", "patternProperties"],
    ...["dependentSchemas", "dependencies", "propertyNames", "if", "then"],
    ...["else", "allOf", "anyOf", "oneOf", "not", "unevaluatedItems"],
    ...["unevaluatedProperties", "type", "enum", "const", "multipleOf"],
    ...["maximum", "exclusiveMaximum", "minimum", "exclusiveMinimum"],
    ...["maxLength", "minLength", "pattern", "maxItems", "minItems"],
    ...["uniqueItems", "maxContains", "minContains", "maxProperties"],
    ...["minProperties", "required", "dependentRequired", "title"],
    ...["description", "default", "deprecated", "readOnly", "writeOnly"],
    ...["examples", "example", "format", "contentEncoding", "contentMediaType"],
    ...["contentSchema", "nullable", "discriminator"],
  ];
  const huge = "x".repeat(50_000_000);
  const values: Record<string, unknown> = {
    "a long string": huge,
    "a long string in a list": [huge, "null"],
    "many values": Array.from({ length: 10_000 }, (_, index) => `v${index}`),
    "many keys": Object.fromEntries(
      Array.from({ length: 10_000 }, (_, index) => [`k${index}`, index]),
    ),
    "long strings": Array.from({ length: 1_000 }, (_, index) =>
      `${index}`.padEnd(10_000, "x"),
    ),
  };
  // A definition shared by as many fields as a view shows multiplies any work done per use.
  const sharedBy = Object.fromEntries(
    Array.from({ length: 400 }, (_, index) => [
      `p${index}`,
      { $ref: "#/definitions/Shared" },
    ]),
  );
  const positions: Record<string, (schema: unknown) => unknown> = {
    root: (schema) => schema,
    "shared definition": (schema) => ({
      type: "object",
      properties: sharedBy,
      definitions: { Shared: schema },
    }),
    // A zod-style recursive definition names its own type wherever it refers to itself.
    "recursive definition": (schema) => ({
      type: "object",
      properties: { p: { $ref: "#/definitions/__schema0" } },
      definitions: {
        __schema0: {
          ...(schema as object),
          properties: Object.fromEntries(
            Array.from({ length: 400 }, (_, index) => [
              `n${index}`,
              { $ref: "#/definitions/__schema0" },
            ]),
          ),
        },
      },
    }),
    "union option": (schema) => ({
      type: "object",
      properties: {
        p: {
          anyOf: [
            { type: "object", properties: { a: { type: "string" } } },
            { type: "object", properties: { b: { type: "string" } } },
            schema,
          ],
        },
      },
    }),
  };
  for (const [position, place] of Object.entries(positions)) {
    for (const [kind, value] of Object.entries(values)) {
      for (const keyword of keywords) {
        const started = performance.now();
        const lines = schemaLines(place({ [keyword]: value }));
        const elapsed = performance.now() - started;
        const where = `${keyword} with ${kind} in a ${position}`;
        assert.ok(elapsed < 2_000, `${where} took ${Math.round(elapsed)} ms`);
        const longest = Math.max(
          ...linesText(lines)
            .split("\n")
            .map((line) => line.length),
        );
        assert.ok(longest <= 400, `${where} has a line of ${longest}`);
      }
    }
  }
});
