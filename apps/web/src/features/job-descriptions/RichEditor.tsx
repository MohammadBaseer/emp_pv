"use client";

import { Markdown } from "@tiptap/markdown";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect } from "react";
import { LuBold, LuHeading2, LuHeading3, LuItalic, LuList, LuListOrdered, LuRedo2, LuUndo2 } from "react-icons/lu";

/** The selected text as Markdown, with where it is, so that a suggestion can replace exactly that. */
export interface Selection { text: string; replace: (suggestion: string) => void }

/**
 * Editing text as it will look; what is saved is Markdown. Only what the preview can show is offered: headings,
 * bold, italic, lists, quotes and inline code.
 */
export function RichEditor({ value, onChange, onReady }: { value: string; onChange: (markdown: string) => void; onReady: (selection: () => Selection | undefined) => void }) {
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: { levels: [1, 2, 3] }, codeBlock: false, strike: false, underline: false, horizontalRule: false, link: false }), Markdown],
    content: value,
    contentType: "markdown",
    // The page is first drawn on the server, which has no editor.
    immediatelyRender: false,
    editorProps: { attributes: { class: "md rich-area", role: "textbox", "aria-multiline": "true", "aria-label": "Job description text" } },
    onUpdate: ({ editor: changed }) => onChange(changed.getMarkdown()),
  });

  useEffect(() => {
    if (editor) onReady(() => selectionOf(editor));
  }, [editor, onReady]);

  const button = (label: string, icon: React.ReactNode, run: (e: Editor) => void) => (
    <button type="button" className="tb" aria-label={label} title={label} onMouseDown={(ev) => ev.preventDefault()} onClick={() => editor && run(editor)}>{icon}</button>
  );
  return (
    <>
      <div className="editor-toolbar">
        {button("Bold", <LuBold />, (e) => e.chain().focus().toggleBold().run())}
        {button("Italic", <LuItalic />, (e) => e.chain().focus().toggleItalic().run())}
        {button("Heading", <LuHeading2 />, (e) => e.chain().focus().toggleHeading({ level: 2 }).run())}
        {button("Small heading", <LuHeading3 />, (e) => e.chain().focus().toggleHeading({ level: 3 }).run())}
        {button("Bulleted list", <LuList />, (e) => e.chain().focus().toggleBulletList().run())}
        {button("Numbered list", <LuListOrdered />, (e) => e.chain().focus().toggleOrderedList().run())}
        {button("Undo", <LuUndo2 />, (e) => e.chain().focus().undo().run())}
        {button("Redo", <LuRedo2 />, (e) => e.chain().focus().redo().run())}
      </div>
      <EditorContent editor={editor} />
    </>
  );
}

function selectionOf(editor: Editor): Selection | undefined {
  const { from, to, empty } = editor.state.selection;
  if (empty || !editor.markdown) return undefined;
  const content = editor.state.doc.slice(from, to).content.toJSON() as { type: string }[];
  // A few words inside a line come without their paragraph.
  const inline = content[0]?.type === "text";
  const text = editor.markdown.serialize({ type: "doc", content: inline ? [{ type: "paragraph", content }] : content }).trim();
  if (!text) return undefined;
  return {
    text,
    replace(suggestion) {
      const parsed = editor.markdown!.parse(suggestion);
      const blocks = parsed.content ?? [];
      // One line stays inside its line; anything longer replaces whole blocks.
      const insert = inline && blocks.length === 1 && blocks[0].type === "paragraph" ? blocks[0].content ?? [] : blocks;
      editor.chain().focus().insertContentAt({ from, to }, insert).run();
    },
  };
}
