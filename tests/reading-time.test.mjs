import assert from "node:assert/strict";
import test from "node:test";
import { getContentWordCount } from "../src/utils/reading-time.ts";

test("article word count treats CJK characters and English words as units", () => {
	const blocks = [{ _type: "block", children: [{ _type: "span", text: "你好 world" }] }];
	assert.equal(getContentWordCount(blocks), 3);
	assert.equal(getContentWordCount([{ _type: "block", children: [{ _type: "span", text: "good" }] }]), 1);
	assert.equal(getContentWordCount([{ _type: "block", children: [
		{ _type: "span", text: "go" }, { _type: "span", text: "od" },
	] }]), 1);
});
