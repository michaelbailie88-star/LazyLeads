import test from "node:test";
import assert from "node:assert/strict";
import { normHex, hexOk, textOn, contrast } from "../public/js/util.js";
import { SWATCHES } from "../public/js/profile.js";

test("normHex accepts 6 digits, 3 digits, with or without #, any case", () => {
  assert.equal(normHex("#0F766E"), "#0f766e"); assert.equal(normHex("0f766e"), "#0f766e"); assert.equal(normHex(" #0fe "), "#00ffee");
  for (const bad of ["", null, undefined, "#12", "#12345", "#1234567", "#gggggg", "red"]) assert.equal(normHex(bad), null, String(bad));
});
test("every swatch is a valid colour, unique, and has readable text on it", () => {
  assert.ok(SWATCHES.length >= 12);
  assert.equal(new Set(SWATCHES.map((s) => s[0])).size, SWATCHES.length);
  for (const [c, name] of SWATCHES) { assert.ok(hexOk(c), c); assert.ok(name); assert.ok(contrast(c, textOn(c)) >= 4.5, `${name} ${c} needs readable text`); }
  assert.equal(SWATCHES[0][0], "#0b1020", "the default stays first");
});
