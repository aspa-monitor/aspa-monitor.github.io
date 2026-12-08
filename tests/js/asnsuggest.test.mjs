import { test } from "node:test";
import assert from "node:assert/strict";
import { insertAsn, suggest, tokenAt } from "../../site/assets/asnsuggest.js";

const LIST = [[98, "Ninety Eight"], [9829, "National Internet Backbone"], [9885, "NKN Internet Gateway"], [98765, "Long One"],
  [13335, "Cloudflare, Inc."], [1989, "Nineteen"]];

test("tokenAt: the AS being typed in a list", () => {
  assert.deepEqual(tokenAt("9885, 148"), { start: 6, end: 9, text: "148" });
  assert.deepEqual(tokenAt("AS98"), { start: 0, end: 4, text: "AS98" });
  assert.deepEqual(tokenAt("98, 13", 2), { start: 0, end: 2, text: "98" });
});

test("suggest: two digits at least, numbers starting with them, shortest first", () => {
  assert.deepEqual(suggest(LIST, "9"), []);
  assert.deepEqual(suggest(LIST, "98").map(([a]) => a), [98, 9829, 9885, 98765]);
  assert.deepEqual(suggest(LIST, "AS988").map(([a]) => a), [9885]);
  assert.deepEqual(suggest(LIST, "as 98", 2).map(([a]) => a), [98, 9829]);
  assert.deepEqual(suggest(LIST, "98", 10, new Set([9885, 98])).map(([a]) => a), [9829, 98765]);
});

test("suggest: two letters or more match names", () => {
  assert.deepEqual(suggest(LIST, "c"), []);
  assert.deepEqual(suggest(LIST, "cloud").map(([a]) => a), [13335]);
  assert.deepEqual(suggest(LIST, "nin").map(([a]) => a), [98, 1989]);
});

test("insertAsn: replaces the token, adds a comma at the end", () => {
  assert.deepEqual(insertAsn("9885, 98", tokenAt("9885, 98"), 9829), { value: "9885, AS9829, ", cursor: 14 });
  assert.deepEqual(insertAsn("98, 13335", tokenAt("98, 13335", 2), 9829), { value: "AS9829, 13335", cursor: 6 });
});

test("suggest: a higher letter minimum (the Look Up box: 4)", () => {
  assert.deepEqual(suggest(LIST, "clo", 10, new Set(), 4), []);
  assert.deepEqual(suggest(LIST, "clou", 10, new Set(), 4).map(([a]) => a), [13335]);
  assert.deepEqual(suggest(LIST, "98", 10, new Set(), 4).map(([a]) => a), [98, 9829, 9885, 98765]);
});
