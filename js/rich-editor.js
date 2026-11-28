import { el } from './dom.js';
import { MAX_PLAN_CHARS, planCounter, planToHtml, visibleLength } from './trip-model.js';

// Day plans are rich text written by TipTap: here (js/vendor/tiptap.js) and in the iPhone app (TenTap, the same
// TipTap version), so both read and write the same HTML. The server keeps the same subset (RichTextHtml).
// Plans are only ever shown after going through the editor's schema, which drops any tag or attribute the
// editor doesn't know, so stored HTML is never injected as it is.

const BUNDLE_URL = './vendor/tiptap.js?v=1';
const ALLOWED_SCHEMES = ['http', 'https', 'mailto'];

const TEXT_COLORS = [
  ['Default', null], ['Gray', '#6B7280'], ['Red', '#DC2626'], ['Orange', '#EA580C'],
  ['Green', '#16A34A'], ['Blue', '#2563EB'], ['Purple', '#7C3AED'],
];
const HIGHLIGHTS = [
  ['None', null], ['Yellow', '#FEF08A'], ['Green', '#BBF7D0'], ['Blue', '#BFDBFE'], ['Pink', '#FBCFE8'], ['Orange', '#FED7AA'],
];

let tiptap = null;
let loading = null;
let viewSchema = null;

export function loadRichText() {
  loading ??= import(BUNDLE_URL).then((module) => { tiptap = module; });
  return loading;
}

export function richTextReady() {
  return tiptap !== null;
}

function isAllowedUri(url, context) {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url);
  return context.defaultValidate(url) && (!scheme || ALLOWED_SCHEMES.includes(scheme[1].toLowerCase()));
}

function extensions(placeholder) {
  const { StarterKit, TextStyle, Color, Highlight, TaskList, TaskItem, Placeholder } = tiptap;
  return [
    StarterKit.configure({
      code: false,
      codeBlock: false,
      horizontalRule: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https', isAllowedUri },
    }),
    TextStyle,
    Color,
    Highlight.configure({ multicolor: true }),
    TaskList,
    TaskItem.configure({ nested: true }),
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
  ];
}

// Read-only view of a plan. Call only after loadRichText() resolved.
export function renderRichText(html) {
  viewSchema ??= tiptap.getSchema(extensions());
  const source = new DOMParser().parseFromString(planToHtml(html), 'text/html').body;
  const doc = tiptap.SchemaParser.fromSchema(viewSchema).parse(source);
  const view = el('div', { class: 'rich-text' });
  view.append(tiptap.SchemaSerializer.fromSchema(viewSchema).serializeFragment(doc.content, { document }));
  view.querySelectorAll('input').forEach((input) => { input.disabled = true; });
  view.querySelectorAll('a[href]').forEach((link) => {
    link.target = '_blank';
    link.rel = 'noopener noreferrer nofollow';
  });
  return view;
}

// The plan editor. It saves when it loses focus, on Done or Ctrl/Cmd+Enter; Esc puts the old plan back.
// onFinish(html) gets the new HTML ('' when empty), or null when nothing changed or the edit was cancelled.
// Call only after loadRichText() resolved.
export function createPlanEditor({ html, label, placeholder, onFinish }) {
  const mount = el('div', { class: 'rich-editor-body' });
  const editor = new tiptap.Editor({
    element: mount,
    extensions: extensions(placeholder),
    content: planToHtml(html),
    editorProps: {
      attributes: { class: 'inline-input rich-text', 'aria-label': label, role: 'textbox', 'aria-multiline': 'true' },
    },
  });
  const valueOf = () => (editor.isEmpty ? '' : editor.getHTML());
  const initial = valueOf();
  const counter = el('p', { class: 'small plan-counter', 'aria-live': 'polite' });
  const done = el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: 'Done' });
  let finished = false;
  let prompting = false;

  const length = () => visibleLength(editor.view.dom.textContent);
  const updateCounter = () => {
    const status = planCounter(length());
    counter.textContent = status ? status.text : '';
    counter.classList.toggle('is-over', Boolean(status && status.over));
    done.disabled = Boolean(status && status.over);
  };

  const finish = (save) => {
    if (finished) return;
    if (save && length() > MAX_PLAN_CHARS) {
      updateCounter();
      editor.commands.focus();
      return;
    }
    finished = true;
    const next = valueOf();
    editor.destroy();
    onFinish(save && next !== initial ? next : null);
  };

  const prompt = (message, value) => {
    prompting = true;
    try {
      return window.prompt(message, value);
    } finally {
      prompting = false;
    }
  };

  const toolbar = createToolbar(editor, prompt);
  const wrapper = el('div', { class: 'rich-editor' }, [
    toolbar.element,
    mount,
    el('div', { class: 'rich-editor-foot' }, [counter, done]),
  ]);

  editor.on('update', updateCounter);
  editor.on('transaction', toolbar.update);
  done.addEventListener('click', () => finish(true));
  wrapper.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!toolbar.closePopover()) finish(false);
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      finish(true);
    }
  });
  // Focus moving anywhere outside the editor (not into a link prompt or another window) saves it.
  wrapper.addEventListener('focusout', () => {
    setTimeout(() => {
      if (finished || prompting || !document.hasFocus() || wrapper.contains(document.activeElement)) return;
      finish(true);
    }, 0);
  });

  updateCounter();
  toolbar.update();
  return { element: wrapper, focus: () => editor.commands.focus('end') };
}

const FORMAT_BUTTONS = [
  { label: 'Bold', text: 'B', className: 'tb-bold', run: (chain) => chain.toggleBold(), active: ['bold'] },
  { label: 'Italic', text: 'I', className: 'tb-italic', run: (chain) => chain.toggleItalic(), active: ['italic'] },
  { label: 'Underline', text: 'U', className: 'tb-underline', run: (chain) => chain.toggleUnderline(), active: ['underline'] },
  { label: 'Strikethrough', text: 'S', className: 'tb-strike', run: (chain) => chain.toggleStrike(), active: ['strike'] },
  { label: 'Heading', text: 'H2', run: (chain) => chain.toggleHeading({ level: 2 }), active: ['heading', { level: 2 }] },
  { label: 'Subheading', text: 'H3', run: (chain) => chain.toggleHeading({ level: 3 }), active: ['heading', { level: 3 }] },
  { label: 'Bulleted list', text: '•', run: (chain) => chain.toggleBulletList(), active: ['bulletList'] },
  { label: 'Numbered list', text: '1.', run: (chain) => chain.toggleOrderedList(), active: ['orderedList'] },
  { label: 'Checklist', text: '☑', run: (chain) => chain.toggleTaskList(), active: ['taskList'] },
  { label: 'Quote', text: '❝', run: (chain) => chain.toggleBlockquote(), active: ['blockquote'] },
];

function createToolbar(editor, prompt) {
  const buttons = FORMAT_BUTTONS.map((spec) => {
    const button = toolButton(spec.label, spec.text, spec.className, () => spec.run(editor.chain().focus()).run());
    return { button, isActive: () => editor.isActive(...spec.active) };
  });

  const link = toolButton('Link', '🔗', 'tb-link', () => editLink(editor, prompt));
  buttons.push({ button: link, isActive: () => editor.isActive('link') });

  const color = swatchMenu('Text color', 'A', 'tb-color', TEXT_COLORS, (value) => {
    const chain = editor.chain().focus();
    (value ? chain.setColor(value) : chain.unsetColor()).run();
  });
  const highlight = swatchMenu('Highlight', '▮', 'tb-highlight', HIGHLIGHTS, (value) => {
    const chain = editor.chain().focus();
    (value ? chain.setHighlight({ color: value }) : chain.unsetHighlight()).run();
  });
  const menus = [color, highlight];
  menus.forEach((menu) => menu.onOpen(() => menus.filter((other) => other !== menu).forEach((other) => other.close())));

  const element = el('div', { class: 'rich-toolbar', role: 'toolbar', 'aria-label': 'Formatting' }, [
    ...buttons.map(({ button }) => button),
    color.element,
    highlight.element,
  ]);

  return {
    element,
    update: () => buttons.forEach(({ button, isActive }) => button.setAttribute('aria-pressed', String(isActive()))),
    closePopover: () => menus.some((menu) => menu.close()),
  };
}

function editLink(editor, prompt) {
  const previous = editor.getAttributes('link').href || '';
  const answer = prompt('Link address (leave empty to remove the link)', previous || 'https://');
  if (answer === null) {
    editor.commands.focus();
    return;
  }

  const href = answer.trim();
  const chain = editor.chain().focus().extendMarkRange('link');
  if (!href || href === 'https://') {
    chain.unsetLink().run();
  } else if (editor.state.selection.empty && !editor.isActive('link')) {
    chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
  } else {
    chain.setLink({ href }).run();
  }
}

// Toolbar buttons keep the focus in the text, so the selection stays and the editor doesn't save on blur.
function toolButton(label, text, className, onPress) {
  const button = el('button', { type: 'button', class: `tb ${className || ''}`.trim(), 'aria-label': label, title: label, text });
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', onPress);
  return button;
}

function swatchMenu(label, text, className, options, onPick) {
  let openHandler = () => {};
  const panel = el('div', { class: 'rich-swatches', role: 'group', 'aria-label': label, hidden: true });
  const toggle = toolButton(label, text, className, () => {
    const opening = panel.hidden;
    panel.hidden = !opening;
    toggle.setAttribute('aria-expanded', String(opening));
    if (opening) openHandler();
  });
  toggle.setAttribute('aria-expanded', 'false');

  const close = () => {
    if (panel.hidden) return false;
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    return true;
  };

  options.forEach(([name, value]) => {
    const swatch = toolButton(`${label}: ${name}`, '', value ? 'swatch' : 'swatch is-none', () => {
      onPick(value);
      close();
    });
    if (value) swatch.style.setProperty('--swatch', value);
    panel.append(swatch);
  });

  return {
    element: el('span', { class: 'rich-menu' }, [toggle, panel]),
    close,
    onOpen: (handler) => { openHandler = handler; },
  };
}
