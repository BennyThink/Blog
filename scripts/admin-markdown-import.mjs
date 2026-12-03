const editorBinding = `const rendersWidget = React$1.useCallback((field) => resolvePluginFieldWidget(field.widget, pluginAdmins, manifest) !== null, [manifest, pluginAdmins]);`;

const bodyRenderer = `const fieldEl = room ? /* @__PURE__ */ jsx(RoomFieldRenderer, {`;
const bodyRendererEnd = `}, fieldKey);
																const showFieldComments =`;

// EmDash has no extension slot beside the body editor. Use its existing
// editor instance so the import participates in undo, autosave, and co-editing.
export const adminMarkdownImport = {
	name: "dmesg-admin-markdown-import",
	enforce: "pre",
	transform(code, id) {
		if (!/\/@emdash-cms\/admin\/dist\/App-[\w-]+\.js$/.test(id)) return;
		const edits = [
			[editorBinding, `${editorBinding}
	const MarkdownImport = pluginAdmins["dmesg-theme"]?.MarkdownImport;
	const pasteTarget = React$1.useRef(null);
	const rememberMarkdownPosition = () => {
		const editor = portableTextEditor;
		pasteTarget.current = editor && !editor.isDestroyed && editor.isEditable
			? { editor, doc: editor.state.doc, selection: editor.state.selection.getBookmark() } : null;
	};
	const pasteMarkdown = (blocks) => {
		const editor = portableTextEditor;
		if (!pasteTarget.current || pasteTarget.current.editor !== editor || editor.isDestroyed || !editor.isEditable || editor.state.doc !== pasteTarget.current.doc) return false;
		const { state } = editor;
		const nodes = blocks.map((block) => state.schema.nodeFromJSON(block));
		for (const node of nodes) node.check();
		prosemirrorToPortableText({ type: "doc", content: nodes.map((node) => node.toJSON()) });
		const tr = state.tr.setSelection(pasteTarget.current.selection.resolve(state.doc)).replaceSelection(new Slice(Fragment$1.fromArray(nodes), 0, 0));
		editor.view.dispatch(closeHistoryGroup(state, tr.scrollIntoView()));
		editor.view.dispatch(closeHistoryGroup(editor.state, editor.state.tr));
		pasteTarget.current = null;
		editor.view.focus();
		return true;
	};
	const createMarkdownDraft = async (title, blocks) => {
		const editor = portableTextEditor;
		if (!editor || editor.isDestroyed || !editor.isEditable) throw new Error("EDITOR_CHANGED");
		const nodes = blocks.map((block) => editor.state.schema.nodeFromJSON(block));
		for (const node of nodes) node.check();
		const content = prosemirrorToPortableText({ type: "doc", content: nodes.map((node) => node.toJSON()) });
		const draft = await createContent(collection, {
			data: { [titleField ?? "title"]: title, content },
			status: "draft",
			locale: entryLocale ?? undefined
		});
		return draft.id;
	};
	const appendMarkdown = (blocks) => {
		const editor = portableTextEditor;
		if (!editor || editor.isDestroyed || !editor.isEditable) return false;
		const { state } = editor;
		const { doc, schema } = state;
		const nodes = blocks.map((block) => schema.nodeFromJSON(block));
		for (const node of nodes) node.check();
		// Validate with the host serializer before changing the document.
		prosemirrorToPortableText({ type: "doc", content: nodes.map((node) => node.toJSON()) });
		const empty = doc.childCount === 1 && isEmptyParagraph(doc.firstChild) && !doc.firstChild.attrs[PORTABLE_TEXT_KEY_ATTR];
		const from = empty ? 0 : withoutTrailingEmptyParagraph(doc).content.size;
		const tr = state.tr.replaceWith(from, doc.content.size, nodes);
		tr.setSelection(Selection.near(tr.doc.resolve(from), 1));
		editor.view.dispatch(closeHistoryGroup(state, tr.scrollIntoView()));
		editor.view.dispatch(closeHistoryGroup(editor.state, editor.state.tr));
		editor.view.focus();
		return true;
	};`],
			[bodyRenderer, bodyRenderer.replace("const fieldEl", "let fieldEl")],
			[bodyRendererEnd, `}, fieldKey);
																if (collection === "posts" && isDocumentBody && MarkdownImport && !rendersWidget(field)) {
															const showImport = !readOnly && !isViewing && manifest?.plugins?.["dmesg-theme"]?.enabled;
															fieldEl = jsxs(Fragment, { children: [showImport && jsx(MarkdownImport, {
																locale: uiLocale,
																disabled: !portableTextEditor,
																onImport: appendMarkdown, onPasteOpen: rememberMarkdownPosition, onPaste: pasteMarkdown, onCreateDraft: createMarkdownDraft
															}), fieldEl] }, fieldKey);
																}
																const showFieldComments =`],
		];
		for (const [before, after] of edits) {
			if (code.split(before).length !== 2) this.error("The EmDash body editor changed. Review the Markdown import integration.");
			code = code.replace(before, () => after);
		}
		return { code, map: null };
	},
};
