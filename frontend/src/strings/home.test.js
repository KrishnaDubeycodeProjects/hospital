import test from "node:test";
import assert from "node:assert/strict";
import { HOME_STRINGS, getHomeStrings } from "./home.js";

function leafPaths(value, prefix = "") {
  if (Array.isArray(value)) {
    return value.flatMap((child, index) => leafPaths(child, `${prefix}[${index}]`));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return leafPaths(child, path);
    });
  }
  return [[prefix, value]];
}

test("English and Hindi home copy expose the same string keys", () => {
  const englishPaths = leafPaths(HOME_STRINGS.en).map(([path]) => path).sort();
  const hindiPaths = leafPaths(HOME_STRINGS.hi).map(([path]) => path).sort();
  assert.deepEqual(hindiPaths, englishPaths);
});

test("all home copy values are non-empty strings", () => {
  for (const [language, copy] of Object.entries(HOME_STRINGS)) {
    for (const [path, value] of leafPaths(copy)) {
      assert.equal(typeof value, "string", `${language}.${path} must be a string`);
      assert.ok(value.trim().length > 0, `${language}.${path} must not be empty`);
    }
  }
});

test("unsupported languages fall back to English", () => {
  assert.equal(getHomeStrings("mr"), HOME_STRINGS.en);
  assert.equal(getHomeStrings("unknown"), HOME_STRINGS.en);
});

test("both languages include the three core actions and three steps", () => {
  for (const copy of Object.values(HOME_STRINGS)) {
    assert.ok(copy.actions.book);
    assert.ok(copy.actions.track);
    assert.ok(copy.actions.whatsapp);
    assert.equal(copy.steps.length, 3);
  }
});
