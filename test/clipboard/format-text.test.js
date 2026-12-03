const test = require("node:test");
const assert = require("node:assert/strict");

const { formatText } = require("../../src/boxes/clipboard/format-text");

test("preserves symbols that were previously removed by sanitization", () => {
  assert.equal(formatText(" ◯歳 △歳 ♥ "), "◯歳 △歳 ♥");
});

test("continues converting ASCII digits to full-width digits", () => {
  assert.equal(formatText(" 12ヶ月 "), "１２ヶ月");
});
