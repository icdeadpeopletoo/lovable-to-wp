import { test } from "node:test";
import assert from "node:assert/strict";
import { compareBoxes, qaReport } from "../src/qa.ts";

const box = (key: string, tag: string, x: number, y: number, w = 200, h = 40) => ({ key, tag, x, y, w, h });

test("qa: identical layout scores full marks", () => {
  const s = [box("text|hello", "h1", 0, 100), box("text|body copy", "p", 0, 160)];
  const r = compareBoxes(s, s.map((b) => ({ ...b })));
  assert.equal(r.content, 1);
  assert.equal(r.layout, 1);
  assert.deepEqual(r.missing, []);
});

test("qa: vertical shift above a heading is forgiven, width change is not", () => {
  const s = [box("text|intro", "h1", 0, 0), box("text|title", "h2", 0, 100), box("text|para", "p", 0, 150), box("text|wide", "p", 0, 200)];
  const t = [box("text|intro", "h1", 0, 0), box("text|title", "h2", 0, 400), box("text|para", "p", 0, 450), box("text|wide", "p", 0, 500, 320)];
  const r = compareBoxes(s, t);
  // the shifted h2 itself fails, the paragraph after it passes, the wider box fails
  assert.equal(r.layout, 2 / 4);
});

test("qa: missing text lowers content and is listed", () => {
  const s = [box("text|kept", "p", 0, 0), box("text|lost line", "p", 0, 50), box("img|logo.png", "img", 0, 0)];
  const r = compareBoxes(s, [box("text|kept", "p", 0, 0)]);
  assert.equal(r.content, 0.5);
  assert.deepEqual(r.missing, ["lost line"]);
});

test("qa: report counts pages below threshold", () => {
  const md = qaReport([
    { path: "/a", viewport: "desktop", content: 1, layout: 0.5, visual: 0.9, score: 0.78, heightSource: 1, heightTarget: 1, missing: [] },
    { path: "/b", viewport: "mobile", content: 1, layout: 1, visual: 1, score: 1, heightSource: 1, heightTarget: 1, missing: [] },
  ]);
  assert.match(md, /1 below the 90% threshold/);
});
