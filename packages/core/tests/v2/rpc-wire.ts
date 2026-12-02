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

/**
 * Calls a registered RPC handler as OpenCode 2.4 does and settles as its client does: an answer
 * crosses as JSON, a declared error rejects with its type, message and data, and anything else
 * the handler fails with is logged by the host and replaced with `rpc.internal`.
 */
export async function callOverRpc(
  handler: Handler,
  input: unknown = {},
): Promise<unknown> {
  const context = {
    signal: new AbortController().signal,
    error: (type: string, message: string, data: unknown) =>
      new Declared(type, message, data),
  };
  let result: unknown;
  try {
    result = await handler(input as never, context as never);
  } catch (error) {
    if (!(error instanceof Declared)) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the client rejects with this plain object.
      throw { type: "rpc.internal", message: "RPC call failed" };
    }
    result = error;
  }
  if (result instanceof Declared) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the client rejects with this plain object.
    throw { type: result.type, message: result.message, data: result.data };
  }
  if (result === undefined) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the client rejects with this plain object.
    throw { type: "rpc.invalid_output", message: "Invalid RPC output" };
  }
  return JSON.parse(JSON.stringify(result)) as unknown;
}
