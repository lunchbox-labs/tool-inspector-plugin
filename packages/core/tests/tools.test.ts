import assert from "node:assert/strict";
import { test } from "node:test";
import { descriptionSummary, inputCount } from "../src/tools.ts";

test("inputs are counted unless the input is a union beside empty properties", () => {
  assert.equal(inputCount({ type: "object", properties: { a: {}, b: {} } }), 2);
  assert.equal(
    inputCount({ type: "object", properties: {}, anyOf: [{}, {}] }),
    undefined,
  );
  assert.equal(inputCount({ oneOf: [{}, {}] }), undefined);
  assert.equal(
    inputCount({
      type: "object",
      properties: { a: {}, b: {} },
      oneOf: [{ required: ["a"] }, { required: ["b"] }],
    }),
    2,
  );
});

test("a description is summarized by its first line with text, shortened to 100 characters", () => {
  assert.equal(descriptionSummary(undefined), "");
  assert.equal(descriptionSummary(" \r\n\n"), "");
  assert.equal(
    descriptionSummary("\r\n  \n  - Runs a command. \r\nMore detail."),
    "Runs a command.",
  );
  assert.equal(descriptionSummary("* Reads a file."), "Reads a file.");
  assert.equal(descriptionSummary("• Reads a file."), "Reads a file.");
  assert.equal(descriptionSummary("a".repeat(100)), "a".repeat(100));
  assert.equal(descriptionSummary("a".repeat(101)), `${"a".repeat(99)}…`);
});
