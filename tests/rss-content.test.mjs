import assert from "node:assert/strict";
import test from "node:test";
import { renderRssContent } from "../src/utils/rss-content.ts";

test("RSS content keeps article structure, links, images and safe escaping", () => {
	const html = renderRssContent([
		{ _type: "block", style: "h2", children: [{ _type: "span", text: "标题" }] },
		{ _type: "block", children: [
			{ _type: "span", text: "前文 " },
			{ _type: "span", text: "链接", marks: ["link-1"] },
		], markDefs: [{ _type: "link", _key: "link-1", href: "/article?a=1&b=2" }] },
		{ _type: "image", asset: { url: "/media/test.png" }, alt: '截图 "A"' },
		{ _type: "code", code: "a < b" },
		{ _type: "v_tips", content: "提示内容" },
	], new URL("https://dmesg.app"));
	assert.match(html, /<h2>标题<\/h2>/);
	assert.match(html, /<p>前文 <a href="https:\/\/dmesg\.app\/article\?a=1&amp;b=2">链接<\/a><\/p>/);
	assert.match(html, /<img src="https:\/\/dmesg\.app\/media\/test\.png" alt="截图 &quot;A&quot;">/);
	assert.match(html, /<pre><code>a &lt; b<\/code><\/pre>/);
	assert.match(html, /<p>提示内容<\/p>/);
});
