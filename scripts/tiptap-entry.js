// Entry point of js/vendor/tiptap.js. Only what js/rich-editor.js needs; the configuration lives there.
export { Editor, getSchema } from '@tiptap/core';
export { DOMParser as SchemaParser, DOMSerializer as SchemaSerializer } from '@tiptap/pm/model';
export { StarterKit } from '@tiptap/starter-kit';
export { TextStyle } from '@tiptap/extension-text-style';
export { Color } from '@tiptap/extension-color';
export { Highlight } from '@tiptap/extension-highlight';
export { TaskList, TaskItem } from '@tiptap/extension-list';
export { Placeholder } from '@tiptap/extensions';
