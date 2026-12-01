import assert from "node:assert/strict";
import test from "node:test";
import {
	portableTextSchema,
	portableTextToProsemirror,
	prosemirrorToPortableText,
} from "@emdash-cms/admin/internal/portable-text";
import { markdownToEditorBlocks } from "../src/plugins/markdown-import/convert.ts";

const schema = portableTextSchema();

function importAndReload(markdown) {
	const doc = schema.nodeFromJSON({ type: "doc", content: markdownToEditorBlocks(markdown, true) });
	doc.check();
	const saved = prosemirrorToPortableText(doc.toJSON());
	const reloaded = schema.nodeFromJSON(portableTextToProsemirror(saved));
	reloaded.check();
	return { saved, reloaded };
}

test("Markdown round trips as native headings, formatting, lists, code and tables", () => {
	const { saved, reloaded } = importAndReload([
		"\uFEFF## 标题", "", "**粗体** *斜体* ", "[链接](<./a b?q=x&copy=y>) and `inline`.", "",
		"> 引用  ", "> 换行", "", "3. 有序", "   - 嵌套", "4. 第二项", "",
		"```js", "const value = '<tag>';", "```", "",
		"| Name | Value |", "| :--- | ---: |", "| **cell** | ![](local.png) |",
	].join("\r\n"));
	assert.equal(saved[0].style, "h2");
	assert.deepEqual(saved[1].children.filter(({ marks }) => marks?.length).map(({ text }) => text), ["粗体", "斜体", "链接", "inline"]);
	assert.equal(saved[1].markDefs[0].href, "./a%20b?q=x&copy=y");
	assert.equal(saved[2].style, "blockquote");
	assert.equal(saved[2].children.map(({ text }) => text).join(""), "引用\n换行");
	assert.deepEqual(saved.slice(3, 6).map(({ listItem, level }) => [listItem, level]), [["number", 1], ["bullet", 2], ["number", 1]]);
	assert.equal(saved[3].listStart, 3);
	assert.equal(reloaded.child(3).firstChild.child(1).type.name, "bulletList");
	assert.equal(saved[6].language, "js");
	assert.equal(saved[6].code, "const value = '<tag>';");
	assert.equal(saved[7].rows[0].cells[0].isHeader, true);
	assert.equal(saved[7].rows[1].cells[1].textAlign, "right");
	assert.equal(saved[7].rows[1].cells[1].content[0].text, "［待插入图片：local.png］");
});

test("images stay in position as text, including references and raw HTML", () => {
	const { saved } = importAndReload([
		"前 ![安装][remote] 中 [![](./local.png)](https://example.org) 后。", "",
		"<figure><img alt=\"截图 &amp; 文字\" src=\"https://example.org/p.png\"><figcaption>图注</figcaption></figure>", "",
		"[明文](javascript&colon;void%20x) \\!\\[字面](x.png)", "", "[remote]: https://example.org/a.png",
	].join("\n"));
	assert.deepEqual(saved.map(({ _type }) => _type), ["block", "block", "block"]);
	assert.equal(saved[0].children.map(({ text }) => text).join(""), "前 ［待插入图片：安装］ 中 ［待插入图片：local.png］ 后。");
	assert.ok(!saved[0].markDefs?.length);
	assert.equal(saved[1].children.map(({ text }) => text).join(""), "［待插入图片：截图 & 文字］图注");
	assert.equal(saved[2].children.map(({ text }) => text).join(""), "明文 ![字面](x.png)");
	assert.ok(!saved[2].markDefs?.length);
	assert.deepEqual(markdownToEditorBlocks(" \r\n\t\n", true), []);
});
