import { Effect, JsonSchema, Schema, SchemaRepresentation } from "effect";

class Declared {
  readonly type: string;
  readonly message: string;
  readonly data: unknown;
  constructor(type: string, message: string, data: unknown) {
    this.type = type;
    this.message = message;
    this.data = data;
  }
}

type Handler = (input: never, context: never) => Promise<unknown>;

/** One method of an RPC contract written as JSON Schema. */
export interface WireMethod {
  readonly input: JsonSchema.JsonSchema;
  readonly output: JsonSchema.JsonSchema;
  readonly errors?: Readonly<Record<string, JsonSchema.JsonSchema>>;
}

/** Checks a value against a contract schema with the codec OpenCode builds for JSON Schema. */
async function validate(
  schema: JsonSchema.JsonSchema,
  value: unknown,
): Promise<unknown> {
  const codec = Schema.make<Schema.Codec<unknown>>(
    SchemaRepresentation.fromJsonSchemaDocument(
      JsonSchema.fromSchemaDraft2020_12(schema),
    ).ast,
  );
  return Effect.runPromise(Schema.decodeUnknownEffect(codec)(value));
}

function failure(type: string, message: string, data?: unknown) {
  return data === undefined ? { type, message } : { type, message, data };
}

/** What the host sends for a failure it didn't expect, after logging the reason itself. */
const internal = failure("rpc.internal", "RPC call failed");

const reason = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

type Settled =
  | { readonly output: unknown }
  | { readonly failure: ReturnType<typeof failure> };

async function settle(
  method: WireMethod,
  handler: Handler,
  input: unknown,
): Promise<Settled> {
  const context = {
    signal: new AbortController().signal,
    error: (type: string, message: string, data?: unknown) =>
      new Declared(type, message, data),
  };
  let parsed: unknown;
  try {
    parsed = await validate(method.input, input);
  } catch (error) {
    return {
      failure: failure("rpc.invalid_input", reason(error, "Invalid RPC input")),
    };
  }
  let result: unknown;
  try {
    result = await handler(parsed as never, context as never);
  } catch (error) {
    if (!(error instanceof Declared)) {
      return { failure: internal };
    }
    result = error;
  }
  if (result instanceof Declared) {
    const { errors } = method;
    if (errors === undefined || !Object.hasOwn(errors, result.type)) {
      return { failure: internal };
    }
    try {
      const data = await validate(errors[result.type], result.data);
      return { failure: failure(result.type, result.message, data) };
    } catch {
      return { failure: internal };
    }
  }
  try {
    return { output: await validate(method.output, result) };
  } catch (error) {
    return {
      failure: failure(
        "rpc.invalid_output",
        reason(error, "Invalid RPC output"),
      ),
    };
  }
}

/**
 * Calls a registered RPC handler as OpenCode 2.4 does (`packages/core/src/rpc.ts` upstream) and
 * settles as its client does. The input and the answer are checked against the method's
 * contract, and the answer crosses as JSON. A declared error rejects with its type, message
 * and data, but only when the contract declares the type and the data fits its schema. Anything
 * else the handler fails with is replaced with `rpc.internal`.
 */
export async function callOverRpc(
  method: WireMethod,
  handler: Handler,
  input: unknown = {},
): Promise<unknown> {
  const settled = await settle(method, handler, input);
  if ("failure" in settled) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the client rejects with this plain object.
    throw settled.failure;
  }
  return JSON.parse(JSON.stringify(settled.output)) as unknown;
}
