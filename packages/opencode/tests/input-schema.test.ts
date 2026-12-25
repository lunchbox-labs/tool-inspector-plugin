import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import {
  type EffectSchemas,
  type SchemaLoaders,
  type ZodConverter,
  inputJsonSchema,
} from "../src/input-schema.ts";

const unneeded = (name: string) => () =>
  Promise.reject(new Error(`${name} should not be needed`));
const loaders = (given: Partial<SchemaLoaders> = {}): SchemaLoaders => ({
  effect: unneeded("Effect"),
  zod: unneeded("Zod"),
  ...given,
});
const none = loaders();
const effect = loaders({ effect: () => Promise.resolve(Schema) });
const fakeEffect = (schema: unknown, definitions: object = {}) =>
  loaders({
    effect: () =>
      Promise.resolve<EffectSchemas>({
        isSchema: () => true,
        toJsonSchemaDocument: () => ({ schema, definitions }),
      }),
  });

test("a tool without input takes an empty object, and a boolean schema stays as it is", async () => {
  assert.deepEqual(await inputJsonSchema(undefined, none), { schema: {} });
  assert.deepEqual(await inputJsonSchema(null, none), { schema: {} });
  assert.deepEqual(await inputJsonSchema(true, none), { schema: true });
  assert.deepEqual(await inputJsonSchema("text", none), {
    error: "its input isn't a schema",
  });
});

test("plain JSON Schema passes through with anything that isn't JSON dropped", async () => {
  const schema = {
    type: "object",
    properties: { path: { type: "string", format: undefined } },
    required: ["path"],
  };
  assert.deepEqual(await inputJsonSchema(schema, none), {
    schema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  });
});

test("an object that is neither a Standard nor an Effect schema is taken as JSON Schema, as the host takes it", async () => {
  class Described {
    readonly type = "object";
    readonly properties = { query: { type: "string" } };
  }
  assert.deepEqual(await inputJsonSchema(new Described(), effect), {
    schema: { type: "object", properties: { query: { type: "string" } } },
  });
});

test("an Effect schema converts through the host's Effect, as the host simplifies it", async () => {
  const input = Schema.Struct({
    path: Schema.String,
    limit: Schema.optionalKey(Schema.Int),
  });
  assert.deepEqual(await inputJsonSchema(input, effect), {
    schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        // The host drops an integer's safe-integer bounds before the model sees it.
        limit: { type: "integer" },
      },
      required: ["path"],
      additionalProperties: false,
    },
  });
});

test("an Effect struct without fields is an empty object, keeping its annotations", async () => {
  assert.deepEqual(await inputJsonSchema(Schema.Struct({}), effect), {
    schema: { type: "object", properties: {}, additionalProperties: false },
  });
  assert.deepEqual(
    await inputJsonSchema(
      new Map(),
      fakeEffect({ not: { type: "null" }, description: "Takes nothing." }),
    ),
    {
      schema: {
        description: "Takes nothing.",
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  );
  // Any other keyword leaves the schema as Effect emitted it.
  assert.deepEqual(
    await inputJsonSchema(
      new Map(),
      fakeEffect({ not: { type: "null" }, minProperties: 1 }),
    ),
    { schema: { not: { type: "null" }, minProperties: 1 } },
  );
});

test("the simplification merges allOf members that overwrite nothing", async () => {
  assert.deepEqual(
    await inputJsonSchema(
      new Map(),
      fakeEffect({
        type: "object",
        properties: {
          name: {
            type: "string",
            allOf: [{ minLength: 1 }, { maxLength: 9 }],
          },
          kept: { type: "string", allOf: [{ type: "number" }] },
          mixed: { allOf: [{ minLength: 1 }, true] },
        },
      }),
    ),
    {
      schema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 9 },
          kept: { type: "string", allOf: [{ type: "number" }] },
          mixed: { allOf: [{ minLength: 1 }, true] },
        },
      },
    },
  );
});

test("references to named schemas are inlined, and only a definition that contains itself keeps its reference", async () => {
  assert.deepEqual(
    await inputJsonSchema(
      new Map(),
      fakeEffect(
        {
          type: "object",
          properties: {
            node: { $ref: "#/$defs/Node" },
            titled: { $ref: "#/$defs/Node", description: "The root." },
            clash: { $ref: "#/$defs/Node", type: "number" },
            path: { $ref: "#/$defs/a~1b" },
            missing: { $ref: "#/$defs/Missing" },
          },
        },
        { Node: { type: "integer", minimum: 0 }, "a/b": { type: "string" } },
      ),
    ),
    {
      schema: {
        type: "object",
        properties: {
          node: { type: "integer", minimum: 0 },
          titled: { type: "integer", minimum: 0, description: "The root." },
          clash: {
            allOf: [{ type: "integer", minimum: 0 }, { type: "number" }],
          },
          path: { type: "string" },
          missing: { $ref: "#/$defs/Missing" },
        },
        // A reference that couldn't be inlined keeps the definitions.
        $defs: {
          Node: { type: "integer", minimum: 0 },
          "a/b": { type: "string" },
        },
      },
    },
  );
  assert.deepEqual(
    await inputJsonSchema(
      new Map(),
      fakeEffect(
        { type: "object", properties: { size: { $ref: "#/$defs/Size" } } },
        { Size: { type: "integer" } },
      ),
    ),
    {
      schema: { type: "object", properties: { size: { type: "integer" } } },
    },
  );
  const tree = {
    type: "object",
    properties: {
      children: { type: "array", items: { $ref: "#/$defs/Tree" } },
    },
  };
  assert.deepEqual(
    await inputJsonSchema(
      new Map(),
      fakeEffect({ $ref: "#/$defs/Tree" }, { Tree: tree }),
    ),
    {
      schema: {
        ...tree,
        // As the host leaves it: the definition itself is inlined one level too.
        $defs: {
          Tree: {
            type: "object",
            properties: { children: { type: "array", items: tree } },
          },
        },
      },
    },
  );
});

test("a Standard Schema converts itself, for the input side", async () => {
  const targets: unknown[] = [];
  const standard = {
    "~standard": {
      vendor: "valibot",
      jsonSchema: {
        input(options: unknown) {
          targets.push(options);
          return { type: "object", properties: { query: { type: "string" } } };
        },
      },
    },
  };
  assert.deepEqual(await inputJsonSchema(standard, none), {
    schema: { type: "object", properties: { query: { type: "string" } } },
  });
  assert.deepEqual(targets, [{ target: "draft-2020-12" }]);
});

test("a Zod schema converts itself where it can, and otherwise through a Zod installed beside the plugin", async () => {
  // Classic Zod schemas have the method; a function schema is still a schema.
  const classic = Object.assign(() => undefined, {
    "~standard": { vendor: "zod" },
    toJSONSchema: (options: unknown) => ({ type: "string", options }),
  });
  assert.deepEqual(await inputJsonSchema(classic, none), {
    schema: {
      type: "string",
      options: { target: "draft-2020-12", io: "input" },
    },
  });

  // zod/mini schemas don't, so only Zod's converter reads them.
  const zodMini = () => ({ "~standard": { vendor: "zod" }, _zod: { def: {} } });
  const mini = zodMini();
  const calls: unknown[][] = [];
  const zod: ZodConverter = {
    toJSONSchema(...call) {
      calls.push(call);
      return { type: "object", properties: { query: { type: "string" } } };
    },
  };
  assert.deepEqual(
    await inputJsonSchema(mini, loaders({ zod: () => Promise.resolve(zod) })),
    { schema: { type: "object", properties: { query: { type: "string" } } } },
  );
  assert.deepEqual(calls, [[mini, { target: "draft-2020-12", io: "input" }]]);

  // The host has that converter and plugins don't, so this is the plugin's limit.
  for (const schema of [zodMini(), { "~standard": {}, _zod: {} }]) {
    assert.deepEqual(
      await inputJsonSchema(
        schema,
        loaders({
          zod: () => Promise.reject(new Error("Cannot find package")),
        }),
      ),
      {
        error:
          "it is a Zod schema that can't convert itself, and Zod's converter isn't available to this plugin",
      },
    );
  }
});

test("an input this plugin can't describe says why instead of failing the list", async () => {
  // The host refuses to register these, so they only say what happened if one appears anyway.
  assert.deepEqual(
    await inputJsonSchema({ "~standard": { vendor: "arktype" } }, none),
    { error: "its arktype schema doesn't convert to JSON Schema" },
  );
  assert.deepEqual(await inputJsonSchema({ "~standard": 1 }, none), {
    error: "its Standard Schema schema doesn't convert to JSON Schema",
  });
  assert.deepEqual(
    await inputJsonSchema(
      {
        "~standard": {
          jsonSchema: {
            input() {
              throw new Error("recursive type");
            },
          },
        },
      },
      none,
    ),
    { error: "recursive type" },
  );
  // Neither plain JSON nor a Standard Schema, so only Effect can say what it is.
  assert.deepEqual(
    await inputJsonSchema(
      new Map(),
      loaders({ effect: () => Promise.reject(new Error("no module")) }),
    ),
    { error: "this plugin couldn't load Effect to check it (no module)" },
  );
  assert.deepEqual(
    await inputJsonSchema(
      new Map(),
      fakeEffect(() => undefined),
    ),
    { error: "its schema isn't JSON" },
  );
  const circular: Record<string, unknown> = { type: "object" };
  circular.self = circular;
  const refused = await inputJsonSchema(circular, none);
  assert.ok("error" in refused && /circular/i.test(refused.error));
});

test("an Effect or Standard schema converts once, and each answer is a copy of its own", async () => {
  let conversions = 0;
  const convert = () => {
    conversions++;
    return { type: "object", properties: { path: { type: "string" } } };
  };
  const counting = loaders({
    effect: () =>
      Promise.resolve<EffectSchemas>({
        isSchema: () => true,
        toJsonSchemaDocument: () => ({ schema: convert(), definitions: {} }),
      }),
  });
  for (const schema of [
    new Map(),
    { "~standard": { jsonSchema: { input: convert } } },
  ]) {
    const first = await inputJsonSchema(schema, counting);
    const afterFirst = conversions;
    assert.ok("schema" in first);
    // Another plugin can call the RPC in the same process and change what it got.
    Object.assign(first.schema as object, { properties: {} });
    assert.deepEqual(await inputJsonSchema(schema, counting), {
      schema: { type: "object", properties: { path: { type: "string" } } },
    });
    assert.equal(conversions, afterFirst);
  }
});

test("a failed conversion is tried again, and a changed plain JSON Schema is read again", async () => {
  let ready = false;
  const lazy = {
    "~standard": {
      jsonSchema: {
        input() {
          if (!ready) {
            throw new Error("not ready");
          }
          return { type: "object" };
        },
      },
    },
  };
  assert.deepEqual(await inputJsonSchema(lazy, none), { error: "not ready" });
  ready = true;
  assert.deepEqual(await inputJsonSchema(lazy, none), {
    schema: { type: "object" },
  });

  class Described {
    title = "Before";
  }
  for (const schema of [{ title: "Before" }, new Described()]) {
    await inputJsonSchema(schema, effect);
    schema.title = "After";
    assert.deepEqual(await inputJsonSchema(schema, effect), {
      schema: { title: "After" },
    });
  }
});
