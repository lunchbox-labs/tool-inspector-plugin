import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import {
  type EffectLoader,
  inputJsonSchema,
} from "../../src/v2/input-schema.ts";

const effect: EffectLoader = () => Promise.resolve(Schema);
const noEffect: EffectLoader = () => {
  throw new Error("Effect should not be needed");
};

test("a tool without input takes an empty object, and a boolean schema stays as it is", async () => {
  assert.deepEqual(await inputJsonSchema(undefined, noEffect), { schema: {} });
  assert.deepEqual(await inputJsonSchema(null, noEffect), { schema: {} });
  assert.deepEqual(await inputJsonSchema(true, noEffect), { schema: true });
  assert.deepEqual(await inputJsonSchema("text", noEffect), {
    error: "its input isn't a schema",
  });
});

test("plain JSON Schema passes through with anything that isn't JSON dropped", async () => {
  const schema = {
    type: "object",
    properties: { path: { type: "string", format: undefined } },
    required: ["path"],
  };
  assert.deepEqual(await inputJsonSchema(schema, noEffect), {
    schema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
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

test("the simplification merges allOf members that overwrite nothing, and keeps definitions", async () => {
  const converted = await inputJsonSchema(new Map(), () =>
    Promise.resolve({
      isSchema: () => true,
      toJsonSchemaDocument: () => ({
        schema: {
          type: "object",
          properties: {
            name: {
              type: "string",
              allOf: [{ minLength: 1 }, { maxLength: 9 }],
            },
            kept: { type: "string", allOf: [{ type: "number" }] },
            mixed: { allOf: [{ minLength: 1 }, true] },
            node: { $ref: "#/$defs/Node" },
          },
        },
        definitions: { Node: { type: "integer", minimum: 0 } },
      }),
    }),
  );
  assert.deepEqual(converted, {
    schema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: 9 },
        kept: { type: "string", allOf: [{ type: "number" }] },
        mixed: { allOf: [{ minLength: 1 }, true] },
        node: { $ref: "#/$defs/Node" },
      },
      $defs: { Node: { type: "integer", minimum: 0 } },
    },
  });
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
  assert.deepEqual(await inputJsonSchema(standard, noEffect), {
    schema: { type: "object", properties: { query: { type: "string" } } },
  });
  assert.deepEqual(targets, [{ target: "draft-2020-12" }]);

  // Zod 4 has its own method; a function schema is still a schema.
  const zod = Object.assign(() => undefined, {
    "~standard": { vendor: "zod" },
    toJSONSchema: (options: unknown) => ({ type: "string", options }),
  });
  assert.deepEqual(await inputJsonSchema(zod, noEffect), {
    schema: {
      type: "string",
      options: { target: "draft-2020-12", io: "input" },
    },
  });
});

test("an input that can't be described says why instead of failing the list", async () => {
  assert.deepEqual(
    await inputJsonSchema({ "~standard": { vendor: "arktype" } }, noEffect),
    { error: "its arktype schema doesn't convert to JSON Schema" },
  );
  assert.deepEqual(await inputJsonSchema({ "~standard": 1 }, noEffect), {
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
      noEffect,
    ),
    { error: "recursive type" },
  );
  // Neither plain JSON nor a schema.
  const instance = new Map();
  assert.deepEqual(
    await inputJsonSchema(instance, () =>
      Promise.reject(new Error("no module")),
    ),
    { error: "Effect, which describes it, couldn't be loaded (no module)" },
  );
  assert.deepEqual(await inputJsonSchema(instance, effect), {
    error: "its input isn't a schema this plugin can read",
  });
  assert.deepEqual(
    await inputJsonSchema(instance, () =>
      Promise.resolve({
        isSchema: () => true,
        toJsonSchemaDocument: () => ({
          schema: () => undefined,
          definitions: {},
        }),
      }),
    ),
    { error: "its schema isn't JSON" },
  );
  const circular: Record<string, unknown> = { type: "object" };
  circular.self = circular;
  const refused = await inputJsonSchema(circular, noEffect);
  assert.ok("error" in refused && /circular/i.test(refused.error));
});
