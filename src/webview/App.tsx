import React, { useEffect, useRef, useCallback, useState } from 'react';
import {
  useCreateBlockNote,
  getDefaultReactSlashMenuItems,
  SuggestionMenuController,
} from '@blocknote/react';
import { BlockNoteView } from '@blocknote/mantine';
import {
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
} from '@blocknote/core';
import { createHighlighter, createJavaScriptRegexEngine } from 'shiki';
import { mermaidBlockSpec } from './MermaidBlock';
import { imageBlockSpec } from './ImageBlock';
import {
  createCopyableCodeBlockSpec,
  handleCodeBlockClipboardEvent,
} from './codeBlockSpec';
import {
  mathInlineSpec,
  protectMathInMarkdown,
  hydrateMathInBlocks,
} from './mathInlineSpec';
import { vscode } from './vscodeApi';
import '@blocknote/mantine/style.css';
import './styles.css';

const { image: _defaultImage, ...defaultBlockSpecsWithoutImage } = defaultBlockSpecs;

const schema = BlockNoteSchema.create({
  blockSpecs: {
    mermaid: mermaidBlockSpec(),
    ...defaultBlockSpecsWithoutImage,
    image: imageBlockSpec(),
    codeBlock: createCopyableCodeBlockSpec({
      defaultLanguage: 'text',
      supportedLanguages: {
        text: { name: 'Plain Text', aliases: ['txt', 'plaintext'] },
        javascript: { name: 'JavaScript', aliases: ['js'] },
        typescript: { name: 'TypeScript', aliases: ['ts'] },
        python: { name: 'Python', aliases: ['py'] },
        bash: { name: 'Bash', aliases: ['sh', 'shell'] },
        html: { name: 'HTML' },
        css: { name: 'CSS' },
        json: { name: 'JSON' },
        go: { name: 'Go', aliases: ['golang'] },
        rust: { name: 'Rust', aliases: ['rs'] },
        cpp: { name: 'C++', aliases: ['c++', 'cc', 'cxx'] },
        java: { name: 'Java' },
        sql: { name: 'SQL' },
        yaml: { name: 'YAML', aliases: ['yml'] },
      },
      createHighlighter: () =>
        createHighlighter({
          themes: ['github-light', 'github-dark'],
          langs: [
            'javascript', 'typescript', 'python', 'bash',
            'html', 'css', 'json', 'go', 'rust', 'cpp', 'java', 'sql', 'yaml',
          ],
          engine: createJavaScriptRegexEngine(),
        }),
    }),
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    math: mathInlineSpec,
  },
});

const formatDate = (date: Date): string =>
  `📅 ${date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`;

export default function App() {
  const editor = useCreateBlockNote({ schema });
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const isInternalUpdate = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [pickedDate, setPickedDate] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      const message = event.data;
      if (message.type === 'themeChange') {
        setTheme(message.theme);
        document.documentElement.setAttribute('data-theme', message.theme);
        return;
      }
      if (message.type === 'settingsChange') {
        const rootEl = document.documentElement;
        rootEl.style.setProperty('--editor-max-width', message.settings.maxWidth);
        rootEl.style.setProperty('--editor-font-size', message.settings.fontSize);
        rootEl.style.setProperty('--editor-line-height', String(message.settings.lineHeight));
        if (message.settings.fontFamily) {
          rootEl.style.setProperty('--editor-font-family', message.settings.fontFamily);
        } else {
          rootEl.style.removeProperty('--editor-font-family');
        }
        return;
      }
      if (message.type !== 'update') {
        return;
      }
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      isInternalUpdate.current = true;
      try {
        const { markdown: protectedMarkdown, tokens } = protectMathInMarkdown(
          message.content as string
        );
        const parsedBlocks = await editor.tryParseMarkdownToBlocks(protectedMarkdown);
        const blocks = tokens.size > 0
          ? hydrateMathInBlocks(parsedBlocks, tokens)
          : parsedBlocks;
        editor.replaceBlocks(editor.document, blocks);
      } finally {
        setTimeout(() => { isInternalUpdate.current = false; }, 150);
      }
    };

    window.addEventListener('message', handleMessage);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', handleMessage);
  }, [editor]);

  useEffect(() => {
    const container = editorContainerRef.current;
    if (!container) {
      return;
    }

    const onCopy = (event: ClipboardEvent) => {
      handleCodeBlockClipboardEvent(event, editor, false);
    };
    const onCut = (event: ClipboardEvent) => {
      handleCodeBlockClipboardEvent(event, editor, true);
    };

    container.addEventListener('copy', onCopy, true);
    container.addEventListener('cut', onCut, true);
    return () => {
      container.removeEventListener('copy', onCopy, true);
      container.removeEventListener('cut', onCut, true);
    };
  }, [editor]);

  const handleChange = useCallback(async () => {
    if (isInternalUpdate.current) {
      return;
    }
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
    }
    saveTimer.current = setTimeout(async () => {
      const markdown = await editor.blocksToMarkdownLossy(editor.document);
      vscode.postMessage({ type: 'save', content: markdown });
    }, 300);
  }, [editor]);

  // Ref to remember which block was active when "Pick a Date" was opened
  const savedBlock = useRef<ReturnType<typeof editor.getTextCursorPosition>['block'] | null>(null);

  const insertDateInline = useCallback((dateStr: string) => {
    editor.insertInlineContent([{ type: 'text', text: dateStr, styles: {} }]);
  }, [editor]);

  const insertDateIntoBlock = useCallback((block: NonNullable<typeof savedBlock.current>, dateStr: string) => {
    editor.updateBlock(block, {
      content: [{ type: 'text', text: dateStr, styles: {} }],
    });
  }, [editor]);

  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);

  const mermaidSlashItem = {
    title: 'Mermaid Diagram',
    onItemClick: () => {
      const current = editor.getTextCursorPosition().block;
      editor.insertBlocks([{ type: 'mermaid' as const }], current, 'after');
    },
    group: 'Diagram',
    icon: <span style={{ fontSize: 16 }}>📊</span>,
    subtext: 'Insert a Mermaid diagram',
  };

  const imageSlashItem = {
    title: 'Image',
    onItemClick: () => {
      const current = editor.getTextCursorPosition().block;
      editor.insertBlocks([{ type: 'image' as const, props: { url: '', alt: '' } }], current, 'after');
    },
    group: 'Media',
    icon: <span style={{ fontSize: 16 }}>🖼</span>,
    subtext: 'Insert an image from URL',
  };

  const dateSlashItems = [
    {
      title: 'Today',
      onItemClick: () => insertDateInline(formatDate(today)),
      group: 'Date',
      icon: <span style={{ fontSize: 16 }}>📅</span>,
      subtext: formatDate(today),
    },
    {
      title: 'Tomorrow',
      onItemClick: () => insertDateInline(formatDate(tomorrow)),
      group: 'Date',
      icon: <span style={{ fontSize: 16 }}>📅</span>,
      subtext: formatDate(tomorrow),
    },
    {
      title: 'Pick a Date',
      onItemClick: () => {
        // Save block reference before the modal steals focus
        savedBlock.current = editor.getTextCursorPosition().block;
        setShowDatePicker(true);
      },
      group: 'Date',
      icon: <span style={{ fontSize: 16 }}>🗓️</span>,
      subtext: 'Choose a specific date',
    },
  ];

  const handleInsertPickedDate = () => {
    if (pickedDate && savedBlock.current) {
      const [y, m, d] = pickedDate.split('-').map(Number);
      insertDateIntoBlock(savedBlock.current, formatDate(new Date(y, m - 1, d)));
      savedBlock.current = null;
    }
    setShowDatePicker(false);
    setPickedDate('');
  };

  return (
    <>
      <div ref={editorContainerRef}>
        <BlockNoteView editor={editor} onChange={handleChange} theme={theme}>
          <SuggestionMenuController
            triggerCharacter="/"
            getItems={async (query) => [
              ...getDefaultReactSlashMenuItems(editor),
              mermaidSlashItem,
              imageSlashItem,
              ...dateSlashItems,
            ].filter((item) =>
              item.title.toLowerCase().includes(query.toLowerCase())
            )}
          />
        </BlockNoteView>
      </div>

      {showDatePicker && (
        <div className="date-picker-overlay">
          <div className="date-picker-modal">
            <p className="date-picker-title">Pick a Date</p>
            <input
              type="date"
              value={pickedDate}
              onChange={(e) => setPickedDate(e.target.value)}
              autoFocus
              className="date-picker-input"
            />
            <div className="date-picker-button-group">
              <button
                onClick={() => { setShowDatePicker(false); setPickedDate(''); }}
                className="date-picker-btn-cancel"
              >
                Cancel
              </button>
              <button
                onClick={handleInsertPickedDate}
                disabled={!pickedDate}
                className="date-picker-btn-insert"
              >
                Insert
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

