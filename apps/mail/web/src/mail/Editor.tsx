import Image from '@tiptap/extension-image';
import { Placeholder } from '@tiptap/extensions';
import {
  EditorContent,
  Node,
  type Editor as TextEditor,
  useEditor,
  useEditorState,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  type ReactNode,
  type RefObject,
  type SubmitEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Bold,
  Broom,
  Code,
  ImageIcon,
  Italic,
  Link,
  ListOrdered,
  ListUnordered,
  Quote,
  Strikethrough,
  Underline,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { SIGNATURE_CLASS } from './answer';
import { IconAction } from './bits';

/** The signature is a part of its own, so another address can bring another one. */
const Signature = Node.create({
  name: 'signature',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML: () => [{ tag: `div.${SIGNATURE_CLASS}` }],
  renderHTML: () => ['div', { class: SIGNATURE_CLASS }, 0],
});

/** What the composer does to the text from outside. */
export interface TextHandle {
  focus: () => void;
  replace: (html: string) => void;
  addPicture: (url: string, alt: string) => void;
}

/**
 * The text of a letter. It knows a small set of things, so what is pasted into it comes in clean and
 * looks the same in every mail program.
 */
export function Editor({
  html,
  label,
  handle,
  hasFocus,
  hasPictures = true,
  tools,
  onChange,
  onFiles,
}: {
  /** What it begins with. Later changes come through `handle`. */
  html: string;
  label: string;
  handle: RefObject<TextHandle | null>;
  hasFocus: boolean;
  /** A signature has none: there is no letter yet to keep them in. */
  hasPictures?: boolean;
  /** Stands at the end of the bar. */
  tools?: ReactNode;
  onChange: (html: string) => void;
  /** Files that were pasted or dropped. Pasted pictures go into the text. */
  onFiles: (files: File[], isInText: boolean) => void;
}) {
  const now = useRef({ onChange, onFiles });
  useEffect(() => {
    now.current = { onChange, onFiles };
  });
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        trailingNode: { notAfter: ['paragraph', 'signature'] },
        link: {
          openOnClick: false,
          defaultProtocol: 'https',
          protocols: ['http', 'https', 'mailto'],
        },
      }),
      Image.configure({ inline: true }),
      Placeholder.configure({ placeholder: 'Write something' }),
      Signature,
    ],
    content: html,
    autofocus: hasFocus ? 'start' : false,
    editorProps: {
      attributes: {
        class: 'letter-text min-h-full px-4 py-3 outline-none',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
      },
      // Ctrl+Enter sends the letter, and would begin a new line in it here.
      handleKeyDown: (_, event) => event.key === 'Enter' && (event.ctrlKey || event.metaKey),
      handlePaste: (_, event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        // Office programs paste a picture of the text next to the text.
        if (files.length === 0 || event.clipboardData?.types.includes('text/html')) return false;
        now.current.onFiles(
          files,
          files.every((file) => file.type.startsWith('image/')),
        );
        return true;
      },
      handleDrop: (_, event) => {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (files.length === 0) return false;
        // The composer around it takes them, as it does everywhere else on it.
        return true;
      },
    },
    onUpdate: ({ editor: changed }) => now.current.onChange(changed.getHTML()),
  });

  useEffect(() => {
    handle.current = {
      focus: () => editor.commands.focus(),
      replace: (next) => editor.commands.setContent(next, { emitUpdate: false }),
      addPicture: (src, alt) => editor.chain().focus().setImage({ src, alt }).run(),
    };
  }, [editor, handle]);

  return (
    <>
      <EditorContent editor={editor} className="min-h-24 flex-1 [&>div]:h-full" />
      <Bar
        editor={editor}
        tools={tools}
        onPictures={hasPictures ? (files) => onFiles(files, true) : undefined}
      />
    </>
  );
}

function Bar({
  editor,
  tools,
  onPictures,
}: {
  editor: TextEditor;
  tools: ReactNode;
  onPictures?: (files: File[]) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const is = useEditorState({
    editor,
    selector: ({ editor: one }) => ({
      bold: one.isActive('bold'),
      italic: one.isActive('italic'),
      underline: one.isActive('underline'),
      strike: one.isActive('strike'),
      bullets: one.isActive('bulletList'),
      numbers: one.isActive('orderedList'),
      quote: one.isActive('blockquote'),
      code: one.isActive('codeBlock'),
      link: one.isActive('link'),
    }),
  });
  const all: [string, string | undefined, boolean, ReactNode, () => void][] = [
    ['Bold', 'Ctrl+B', is.bold, <Bold key="i" />, () => editor.chain().focus().toggleBold().run()],
    [
      'Italic',
      'Ctrl+I',
      is.italic,
      <Italic key="i" />,
      () => editor.chain().focus().toggleItalic().run(),
    ],
    [
      'Underline',
      'Ctrl+U',
      is.underline,
      <Underline key="i" />,
      () => editor.chain().focus().toggleUnderline().run(),
    ],
    [
      'Strike through',
      undefined,
      is.strike,
      <Strikethrough key="i" />,
      () => editor.chain().focus().toggleStrike().run(),
    ],
    [
      'Bullets',
      undefined,
      is.bullets,
      <ListUnordered key="i" />,
      () => editor.chain().focus().toggleBulletList().run(),
    ],
    [
      'Numbers',
      undefined,
      is.numbers,
      <ListOrdered key="i" />,
      () => editor.chain().focus().toggleOrderedList().run(),
    ],
    [
      'Quote',
      undefined,
      is.quote,
      <Quote key="i" />,
      () => editor.chain().focus().toggleBlockquote().run(),
    ],
    [
      'Code',
      undefined,
      is.code,
      <Code key="i" />,
      () => editor.chain().focus().toggleCodeBlock().run(),
    ],
  ];
  return (
    <div
      role="toolbar"
      aria-label="Text"
      className="sticky bottom-0 flex shrink-0 items-center gap-0.5 overflow-x-auto bg-popover/90 px-2 py-1 backdrop-blur-xl [scrollbar-width:none]"
    >
      {all.map(([label, hint, isOn, icon, run]) => (
        <IconAction
          key={label}
          label={label}
          hint={hint}
          size="icon-sm"
          aria-pressed={isOn}
          className={cn('shrink-0', isOn && 'bg-primary/12 text-primary')}
          // The text keeps its focus and what is selected in it.
          onMouseDown={(event) => event.preventDefault()}
          onClick={run}
        >
          {icon}
        </IconAction>
      ))}
      <LinkButton editor={editor} isOn={is.link} />
      {onPictures ? (
        <>
          <IconAction
            label="Picture"
            size="icon-sm"
            className="shrink-0"
            onClick={() => picker.current?.click()}
          >
            <ImageIcon />
          </IconAction>
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            hidden
            aria-label="Choose pictures"
            onChange={(event) => {
              onPictures([...(event.target.files ?? [])]);
              event.target.value = '';
            }}
          />
        </>
      ) : null}
      <IconAction
        label="Remove the formatting"
        size="icon-sm"
        className="shrink-0"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
      >
        <Broom />
      </IconAction>
      {tools}
    </div>
  );
}

function LinkButton({ editor, isOn }: { editor: TextEditor; isOn: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const [url, setUrl] = useState('');

  function submit(event: SubmitEvent) {
    event.preventDefault();
    event.stopPropagation();
    const text = url.trim();
    const href = /^(https?:|mailto:)/i.test(text)
      ? text
      : text.includes('@') && !text.includes('/')
        ? `mailto:${text}`
        : `https://${text}`;
    const chain = editor.chain().focus().extendMarkRange('link');
    if (!text) chain.unsetLink().run();
    else if (editor.state.selection.empty && !isOn)
      chain.insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }).run();
    else chain.setLink({ href }).run();
    setIsOpen(false);
  }

  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => {
        if (next) setUrl(String(editor.getAttributes('link').href ?? ''));
        setIsOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <IconAction
          label="Link"
          size="icon-sm"
          aria-pressed={isOn}
          className={cn('shrink-0', isOn && 'bg-primary/12 text-primary')}
        >
          <Link />
        </IconAction>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-80 max-w-[calc(100vw-1rem)]">
        <form aria-label="Link" onSubmit={submit} className="flex items-center gap-2">
          <Input
            aria-label="Address of the link"
            autoFocus
            value={url}
            placeholder="https://"
            onChange={(event) => setUrl(event.target.value)}
          />
          <Button type="submit">{isOn && !url.trim() ? 'Remove' : 'Set'}</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
