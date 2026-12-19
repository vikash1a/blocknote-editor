import { createCodeBlockSpec } from '@blocknote/core';

type CodeBlockOptions = Parameters<typeof createCodeBlockSpec>[0];

export type CodeBlockClipboardEditor = {
  prosemirrorView?: {
    state: {
      selection: {
        empty: boolean;
        from: number;
        to: number;
        $from: {
          parent: { type: { spec: { code?: boolean } } };
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          sameParent: (other: any) => boolean;
        };
        $to: unknown;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        content: () => any;
      };
      doc: {
        textBetween: (
          from: number,
          to: number,
          blockSeparator?: string,
          leafText?: string,
        ) => string;
      };
      tr: {
        deleteSelection: () => unknown;
      };
    };
    dom: Node;
    editable: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    dispatch: (tr: any) => void;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    serializeForClipboard?: (slice: any) => { dom: HTMLElement };
  };
};

export async function writeTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to execCommand when the Clipboard API is unavailable/blocked.
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);

  const selection = document.getSelection();
  const savedRange =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;

  try {
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    if (!copied) {
      throw new Error('Copy command was unsuccessful');
    }
  } finally {
    document.body.removeChild(textarea);
    if (selection) {
      selection.removeAllRanges();
      if (savedRange) {
        selection.addRange(savedRange);
      }
    }
  }
}

/**
 * Intercepts copy/cut events whose selection lies strictly within a single
 * code block. BlockNote's default copy handler exports inline content without
 * the code block type, turning newlines into <br> elements that remark-stringify
 * serializes with a trailing backslash ("\\\n").
 */
export function handleCodeBlockClipboardEvent(
  event: ClipboardEvent,
  editor: CodeBlockClipboardEditor,
  isCut: boolean,
): boolean {
  const view = editor.prosemirrorView;
  if (!view || !event.clipboardData) {
    return false;
  }

  const target = event.target;
  if (!(target instanceof Node) || !view.dom.contains(target)) {
    return false;
  }
  if (target instanceof Element && target.closest('[contenteditable="false"]')) {
    return false;
  }

  const { selection, doc } = view.state;
  if (selection.empty) {
    return false;
  }

  if (
    !selection.$from.sameParent(selection.$to) ||
    !selection.$from.parent.type.spec.code
  ) {
    return false;
  }

  const rawText = doc.textBetween(selection.from, selection.to, '\n', '');
  event.preventDefault();
  event.stopPropagation();
  event.clipboardData.clearData();
  event.clipboardData.setData('text/plain', rawText);

  if (typeof view.serializeForClipboard === 'function') {
    const clipboardHTML = view.serializeForClipboard(selection.content()).dom
      .innerHTML;
    event.clipboardData.setData('blocknote/html', clipboardHTML);
  }

  if (isCut && view.editable) {
    view.dispatch(view.state.tr.deleteSelection());
  }

  return true;
}

export function createCopyableCodeBlockSpec(options: CodeBlockOptions) {
  const spec = createCodeBlockSpec(options);
  const originalRender = spec.implementation.render;

  return {
    ...spec,
    implementation: {
      ...spec.implementation,
      render(
        this: ThisParameterType<typeof originalRender>,
        block: Parameters<typeof originalRender>[0],
        editor: Parameters<typeof originalRender>[1],
      ) {
        const result = originalRender.call(this, block, editor);
        const dom = result.dom as DocumentFragment | HTMLElement;

        let toolbar = dom.querySelector<HTMLElement>(
          'div[contenteditable="false"]',
        );
        if (!toolbar) {
          toolbar = document.createElement('div');
          toolbar.contentEditable = 'false';
          dom.insertBefore(toolbar, dom.firstChild);
        }

        const copyButton = document.createElement('button');
        copyButton.type = 'button';
        copyButton.className = 'code-block-copy-btn';
        copyButton.setAttribute('aria-label', 'Copy code');
        copyButton.textContent = 'Copy';

        let resetTimer: ReturnType<typeof setTimeout> | null = null;
        let isDestroyed = false;

        const handleMouseDown = (event: MouseEvent) => {
          event.preventDefault();
          event.stopPropagation();
        };

        const handleClick = async (event: MouseEvent) => {
          event.preventDefault();
          event.stopPropagation();

          const codeText = result.contentDOM?.textContent ?? '';
          try {
            await writeTextToClipboard(codeText);
            if (isDestroyed) {
              return;
            }
            copyButton.textContent = 'Copied!';
            copyButton.dataset.copied = 'true';
            copyButton.setAttribute('aria-label', 'Copied');
            if (resetTimer) {
              clearTimeout(resetTimer);
            }
            resetTimer = setTimeout(() => {
              copyButton.textContent = 'Copy';
              delete copyButton.dataset.copied;
              copyButton.setAttribute('aria-label', 'Copy code');
              resetTimer = null;
            }, 2000);
          } catch {
            if (isDestroyed) {
              return;
            }
            copyButton.textContent = 'Failed';
            if (resetTimer) {
              clearTimeout(resetTimer);
            }
            resetTimer = setTimeout(() => {
              copyButton.textContent = 'Copy';
              copyButton.setAttribute('aria-label', 'Copy code');
              resetTimer = null;
            }, 2000);
          }
        };

        copyButton.addEventListener('mousedown', handleMouseDown);
        copyButton.addEventListener('click', handleClick);
        toolbar.appendChild(copyButton);

        const originalDestroy = result.destroy;
        return {
          ...result,
          destroy: () => {
            isDestroyed = true;
            if (resetTimer) {
              clearTimeout(resetTimer);
              resetTimer = null;
            }
            copyButton.removeEventListener('mousedown', handleMouseDown);
            copyButton.removeEventListener('click', handleClick);
            originalDestroy?.();
          },
        };
      },
    },
  };
}
