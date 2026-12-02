import { useRef, useState, type ChangeEvent } from "react";
import { Button } from "@cloudflare/kumo";
import type { MarkdownNode } from "./convert.ts";

const maxFileBytes = 1024 * 1024;

export function MarkdownImport({ locale, disabled, onImport, onPasteOpen, onPaste }: {
	locale: string;
	disabled: boolean;
	onImport: (blocks: MarkdownNode[]) => boolean;
	onPasteOpen: () => void;
	onPaste: (blocks: MarkdownNode[]) => boolean;
}) {
	const input = useRef<HTMLInputElement>(null);
	const importing = useRef(false);
	const [pasteOpen, setPasteOpen] = useState(false);
	const [pasteText, setPasteText] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [status, setStatus] = useState("");
	const zh = locale.startsWith("zh");
	const label = zh ? "导入 Markdown" : "Import Markdown";

	async function importFile(event: ChangeEvent<HTMLInputElement>) {
		const fileInput = event.currentTarget;
		const file = fileInput.files?.[0];
		fileInput.value = "";
		if (!file || disabled || importing.current) return;
		setError("");
		setStatus("");
		if (!/\.md$/i.test(file.name)) {
			setError(zh ? "请选择 .md 文件。" : "Choose a .md file.");
			return;
		}
		if (file.size > maxFileBytes) {
			setError(zh ? "请选择不超过 1 MiB 的 Markdown 文件。" : "Choose a Markdown file of 1 MiB or less.");
			return;
		}

		importing.current = true;
		setBusy(true);
		try {
			const bytes = await file.arrayBuffer();
			let markdown: string;
			try {
				markdown = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
			} catch {
				if (input.current === fileInput) setError(zh ? "请将 Markdown 文件保存为 UTF-8 编码后再试。" : "Save the Markdown file as UTF-8 and try again.");
				return;
			}
			const { markdownToEditorBlocks } = await import("./convert.ts");
			if (input.current !== fileInput) return;
			const blocks = markdownToEditorBlocks(markdown, zh);
			if (!blocks.length) {
				setError(zh ? "文件里没有可导入的正文。" : "The file has no content to import.");
				return;
			}
			if (!onImport(blocks)) {
				setError(zh ? "当前正文不可编辑，请返回编辑状态后重试。" : "Return to an editable draft and try again.");
				return;
			}
			setStatus(zh ? "Markdown 已导入正文。" : "Markdown imported into the body.");
		} catch {
			if (input.current === fileInput) setError(zh ? "无法导入此文件。" : "Could not import this file.");
		} finally {
			importing.current = false;
			if (input.current === fileInput) setBusy(false);
		}
	}

	async function submitPaste() {
		setError("");
		setStatus("");
		try {
			const { markdownToEditorBlocks } = await import("./convert.ts");
			const blocks = markdownToEditorBlocks(pasteText, zh);
			if (!blocks.length) { setError(zh ? "请输入 Markdown 内容。" : "Enter Markdown content."); return; }
			if (!onPaste(blocks)) { setError(zh ? "正文已改变或不可编辑，请取消后重新打开。" : "The body changed or is no longer editable. Cancel and reopen."); return; }
			setPasteText("");
			setPasteOpen(false);
			setStatus(zh ? "Markdown 已插入正文。" : "Markdown inserted into the body.");
		} catch { setError(zh ? "无法转换 Markdown，请检查输入后重试。" : "Could not convert Markdown. Check your input and try again."); }
	}

	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
			<input ref={input} type="file" accept=".md" aria-label={label} hidden onChange={importFile} />
			<Button type="button" size="sm" variant="secondary" disabled={disabled || busy} onClick={() => input.current?.click()}>
				{busy ? (zh ? "正在导入…" : "Importing…") : label}
			</Button>
			<Button type="button" size="sm" variant="secondary" disabled={disabled || busy || pasteOpen} onClick={() => { onPasteOpen(); setError(""); setStatus(""); setPasteOpen(true); }}>
				{zh ? "粘贴为 Markdown" : "Paste as Markdown"}
			</Button>
			{pasteOpen && <div className="w-full flex flex-col gap-2">
				<label htmlFor="markdown-paste">{zh ? "Markdown 内容" : "Markdown content"}</label>
				<textarea id="markdown-paste" className="w-full min-h-40 border rounded p-2" value={pasteText} onChange={(event) => setPasteText(event.target.value)} />
				<div className="flex gap-2"><Button type="button" size="sm" onClick={submitPaste}>{zh ? "插入" : "Insert"}</Button><Button type="button" size="sm" variant="secondary" onClick={() => { setPasteOpen(false); setError(""); }}>{zh ? "取消" : "Cancel"}</Button></div>
			</div>}
			<span role="status" className="text-sm text-kumo-subtle">{status}</span>
			{error && <span role="alert" className="text-sm text-kumo-danger">{error}</span>}
		</div>
	);
}
