import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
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

test("resolved images survive the editor round trip in order with each reference's alt text", async () => {
	const { liftImages } = await import("../src/plugins/markdown-import/images.ts");
	const references = [];
	const blocks = markdownToEditorBlocks(
		"前 ![截图一](pics/图.png) 中 ![缺失](lost.png) ![截图二](pics/图.png) 后\n\n" +
		"> ![引用](pics/图.png)\n\n- 包含 ![列表](pics/图.png) 的项目\n\n" +
		"| 表格 | 第二列 |\n| --- | --- |\n| 前 ![表格](pics/图.png) 后 | 内容 |",
		true, references,
	);
	const images = references.map(({ source, alt }) => source === "lost.png" ? undefined : {
		type: "image", attrs: { mediaId: "local-image", src: "/_emdash/api/media/file/local.png", alt },
	});
	const doc = schema.nodeFromJSON({ type: "doc", content: blocks.flatMap((block) => liftImages(block, images)) });
	doc.check();
	const saved = prosemirrorToPortableText(doc.toJSON());
	const reloaded = schema.nodeFromJSON(portableTextToProsemirror(saved));
	reloaded.check();
	assert.deepEqual(saved.slice(0, 5).map((block) => block.alt ?? block.children?.map(({ text }) => text).join("")), [
		"前 ", "截图一", " 中 ［待插入图片：缺失］ ", "截图二", " 后",
	]);
	const savedImages = saved.filter(({ _type }) => _type === "image");
	assert.deepEqual(savedImages.map(({ alt }) => alt), ["截图一", "截图二", "引用", "列表", "表格"]);
	assert.ok(savedImages.every(({ asset }) => asset._ref === "local-image"));
});

test("Notion ZIP indexes ordinary pages and resolves encoded assets relative to each page", async () => {
	const { BlobWriter, TextReader, ZipWriter } = await import("@zip.js/zip.js");
	const { openNotionZip, pageTitle, relativeImagePath } = await import("../src/plugins/markdown-import/notion-zip.ts");
	const zip = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
	const page = "父目录/中文页面 abcdef1234567890abcdef1234567890.md";
	await zip.add(page, new TextReader("![截图](../图片/%E5%9B%BE.png)"));
	await zip.add("图片/图.png", new TextReader("blob"));
	await zip.add("父目录/数据库_all.csv", new TextReader("name\nrow"));
	await zip.add("父目录/数据库/行.md", new TextReader("database row"));
	const archive = await openNotionZip(await zip.close());
	try {
		assert.deepEqual(archive.pages, [page]);
		assert.equal(pageTitle(page), "中文页面");
		assert.match(await archive.markdown(page), /截图/);
		assert.equal(relativeImagePath(page, "../图片/%E5%9B%BE.png"), "图片/图.png");
		assert.equal(relativeImagePath(page, "../../图.png"), undefined);
		assert.equal((await archive.image("图片/图.png")).type, "image/png");
		await assert.rejects(archive.image("图片/缺失.png"), { message: "IMAGE_MISSING" });
	} finally {
		await archive.close();
	}
});

test("remote image download refuses non-public targets and nonstandard ports", async () => {
	const { downloadImage, publicAddress } = await import("../src/plugins/markdown-import/remote.ts");
	for (const address of ["127.0.0.1", "169.254.169.254", "100.64.0.1", "::1", "::ffff:10.0.0.1", "fc00::1", "2002:a00:1::", "64:ff9b::a00:1"]) {
		assert.equal(publicAddress(address), false, address);
	}
	assert.equal(publicAddress("1.1.1.1"), true);
	assert.equal(publicAddress("2606:4700:4700::1111"), true);
	await assert.rejects(downloadImage("http://127.0.0.1/a.png"), { message: "BLOCKED_TARGET" });
	await assert.rejects(downloadImage("https://example.com:8443/a.png"), { message: "BLOCKED_TARGET" });
});

test("DOCX conversion feeds paragraphs, lists, tables and embedded images into the native pipeline", async () => {
	const { docxToMarkdown } = await import("../src/plugins/markdown-import/docx.ts");
	const fixture = async (name) => {
		const bytes = await readFile(new URL(`../node_modules/mammoth/test/test-data/${name}.docx`, import.meta.url));
		return docxToMarkdown(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
	};

	assert.match((await fixture("single-paragraph")).markdown, /Walking on imported air/);
	const list = markdownToEditorBlocks((await fixture("simple-list")).markdown, false);
	assert.equal(list[0].type, "bulletList");
	const table = markdownToEditorBlocks((await fixture("tables")).markdown, false);
	assert.equal(table.find(({ type }) => type === "table")?.content?.[1].content?.[1].content?.[0].content?.[0].text, "Bottom right");
	const images = [];
	const picture = await fixture("tiny-picture");
	markdownToEditorBlocks(picture.markdown, false, images);
	assert.equal(images[0].source, "docx-image:0");
	assert.equal(picture.images.get("docx-image:0").type, "image/png");
	assert.ok(picture.images.get("docx-image:0").size > 0);
	await assert.rejects(docxToMarkdown(new ArrayBuffer(20)), { message: "DOCX_INVALID" });
});
