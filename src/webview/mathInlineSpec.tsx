import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createReactInlineContentSpec } from '@blocknote/react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

export interface MathTokenEntry {
  latex: string;
  display: boolean;
}

const TOKEN_PREFIX = 'BNMATHTOK';
const TOKEN_SUFFIX = 'END';
const TOKEN_SPLIT_REGEX = /(BNMATHTOK\d+END)/g;

export const mathInlineSpec = createReactInlineContentSpec(
  {
    type: 'math' as const,
    propSchema: {
      latex: { default: '' },
      display: { default: 'false' },
    },
    content: 'none',
  },
  {
    render: ({ inlineContent, updateInlineContent }) => {
      const { latex, display } = inlineContent.props;
      const isDisplay = display === 'true';
      const [isEditing, setIsEditing] = useState(false);
      const [draft, setDraft] = useState(latex);
      const inputRef = useRef<HTMLInputElement>(null);

      useEffect(() => {
        setDraft(latex);
      }, [latex]);

      useEffect(() => {
        if (isEditing) {
          inputRef.current?.focus();
          inputRef.current?.select();
        }
      }, [isEditing]);

      const renderedHtml = useMemo(() => {
        if (!latex.trim()) {
          return '';
        }
        try {
          return katex.renderToString(latex, {
            displayMode: isDisplay,
            throwOnError: false,
            strict: false,
          });
        } catch {
          return '';
        }
      }, [latex, isDisplay]);

      const commit = () => {
        setIsEditing(false);
        if (draft !== latex) {
          updateInlineContent({
            type: 'math',
            props: { latex: draft, display },
          });
        }
      };

      if (isEditing) {
        return (
          <span
            contentEditable={false}
            className={`math-inline-editor${isDisplay ? ' is-display' : ''}`}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setDraft(latex);
                  setIsEditing(false);
                }
              }}
              className="math-inline-input"
              aria-label="Edit LaTeX formula"
              size={Math.max(8, draft.length + 2)}
            />
          </span>
        );
      }

      return (
        <span
          contentEditable={false}
          className={`math-inline-node${isDisplay ? ' is-display' : ''}`}
          title="Click to edit formula"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsEditing(true);
          }}
        >
          {renderedHtml ? (
            <span dangerouslySetInnerHTML={{ __html: renderedHtml }} />
          ) : (
            <code className="math-inline-fallback">{isDisplay ? `$$${latex}$$` : `$${latex}$`}</code>
          )}
        </span>
      );
    },

    toExternalHTML: ({ inlineContent }) => {
      const { latex, display } = inlineContent.props;
      const raw = display === 'true' ? `$$\n${latex}\n$$` : `$${latex}$`;
      return <span>{raw}</span>;
    },
  }
);

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

/**
 * Replaces inline (`$...$`) and display (`$$...$$`) LaTeX math with safe
 * alphanumeric sentinel tokens before passing markdown to BlockNote's parser,
 * preventing CommonMark from stripping/escaping LaTeX backslashes or failing
 * on raw HTML inside table cells. Code fences and inline code spans are skipped.
 */
export function protectMathInMarkdown(markdown: string): {
  markdown: string;
  tokens: Map<string, MathTokenEntry>;
} {
  const tokens = new Map<string, MathTokenEntry>();
  const register = (latex: string, display: boolean): string => {
    const token = `${TOKEN_PREFIX}${tokens.size}${TOKEN_SUFFIX}`;
    tokens.set(token, { latex, display });
    return token;
  };

  let out = '';
  let i = 0;
  const len = markdown.length;
  let atLineStart = true;

  while (i < len) {
    // Skip fenced code blocks (``` or ~~~) at start of line
    if (atLineStart) {
      let lineIndentEnd = i;
      while (lineIndentEnd < len && (markdown[lineIndentEnd] === ' ' || markdown[lineIndentEnd] === '\t')) {
        lineIndentEnd++;
      }
      const indent = lineIndentEnd - i;
      const fenceChar = markdown[lineIndentEnd];
      if (indent <= 3 && (fenceChar === '`' || fenceChar === '~')) {
        let fenceEnd = lineIndentEnd;
        while (fenceEnd < len && markdown[fenceEnd] === fenceChar) {
          fenceEnd++;
        }
        const fenceLen = fenceEnd - lineIndentEnd;
        if (fenceLen >= 3) {
          const newlineAfterOpen = markdown.indexOf('\n', fenceEnd);
          if (newlineAfterOpen === -1) {
            out += markdown.slice(i);
            break;
          }
          let scan = newlineAfterOpen + 1;
          let closeEnd = len;
          while (scan < len) {
            let lineEnd = markdown.indexOf('\n', scan);
            if (lineEnd === -1) lineEnd = len;
            const line = markdown.slice(scan, lineEnd);
            const trimmed = line.replace(/^[ \t]{0,3}/, '');
            if (
              trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
              trimmed.slice(fenceLen).replace(/[ \t\r]/g, '').length === 0
            ) {
              closeEnd = lineEnd < len ? lineEnd + 1 : len;
              break;
            }
            scan = lineEnd + 1;
          }
          out += markdown.slice(i, closeEnd);
          i = closeEnd;
          atLineStart = true;
          continue;
        }
      }
    }

    const ch = markdown[i];

    // Skip inline code spans (`...`)
    if (ch === '`' && !isEscaped(markdown, i)) {
      let tickEnd = i;
      while (tickEnd < len && markdown[tickEnd] === '`') {
        tickEnd++;
      }
      const tickCount = tickEnd - i;
      const closingPattern = '`'.repeat(tickCount);
      let search = tickEnd;
      let foundClose = -1;
      while (search < len) {
        const candidate = markdown.indexOf(closingPattern, search);
        if (candidate === -1) break;
        let runEnd = candidate;
        while (runEnd < len && markdown[runEnd] === '`') {
          runEnd++;
        }
        if (runEnd - candidate === tickCount) {
          foundClose = runEnd;
          break;
        }
        search = runEnd;
      }
      if (foundClose !== -1) {
        const segment = markdown.slice(i, foundClose);
        out += segment;
        atLineStart = segment.endsWith('\n');
        i = foundClose;
        continue;
      }
    }

    // Handle display math $$...$$
    if (ch === '$' && markdown[i + 1] === '$' && !isEscaped(markdown, i)) {
      let search = i + 2;
      let closeIdx = -1;
      while (search < len) {
        const candidate = markdown.indexOf('$$', search);
        if (candidate === -1) break;
        if (!isEscaped(markdown, candidate)) {
          closeIdx = candidate;
          break;
        }
        search = candidate + 2;
      }
      if (closeIdx !== -1) {
        const inner = markdown.slice(i + 2, closeIdx).trim();
        if (inner.length > 0) {
          out += register(inner, true);
          i = closeIdx + 2;
          atLineStart = false;
          continue;
        }
      }
    }

    // Handle inline math $...$ (single line, no leading/trailing space, no trailing digit)
    if (ch === '$' && markdown[i + 1] !== '$' && !isEscaped(markdown, i)) {
      const next = markdown[i + 1];
      if (next !== undefined && next !== ' ' && next !== '\t' && next !== '\n' && next !== '\r') {
        let search = i + 1;
        let closeIdx = -1;
        while (search < len) {
          const c = markdown[search];
          if (c === '\n' || c === '\r') {
            break;
          }
          if (c === '`' && !isEscaped(markdown, search)) {
            break;
          }
          if (c === '$' && !isEscaped(markdown, search)) {
            const prev = markdown[search - 1];
            const after = markdown[search + 1];
            const validPrev = prev !== ' ' && prev !== '\t';
            const validAfter = after === undefined || !/\d/.test(after);
            if (validPrev && validAfter && search > i + 1) {
              closeIdx = search;
            }
            break;
          }
          search++;
        }
        if (closeIdx !== -1) {
          const inner = markdown.slice(i + 1, closeIdx);
          out += register(inner, false);
          i = closeIdx + 1;
          atLineStart = false;
          continue;
        }
      }
    }

    out += ch;
    atLineStart = ch === '\n';
    i++;
  }

  return { markdown: out, tokens };
}

function hydrateInlineArray(
  items: unknown[],
  tokens: Map<string, MathTokenEntry>
): unknown[] {
  const result: unknown[] = [];

  for (const item of items) {
    if (
      item &&
      typeof item === 'object' &&
      (item as { type?: unknown }).type === 'text' &&
      typeof (item as { text?: unknown }).text === 'string'
    ) {
      const textItem = item as { type: 'text'; text: string; styles?: Record<string, unknown> };
      if (!textItem.text.includes(TOKEN_PREFIX)) {
        result.push(item);
        continue;
      }

      const parts = textItem.text.split(TOKEN_SPLIT_REGEX);
      for (const part of parts) {
        if (!part) continue;
        const entry = tokens.get(part);
        if (entry) {
          result.push({
            type: 'math',
            props: {
              latex: entry.latex,
              display: entry.display ? 'true' : 'false',
            },
          });
        } else {
          result.push({
            type: 'text',
            text: part,
            styles: textItem.styles ?? {},
          });
        }
      }
    } else if (
      item &&
      typeof item === 'object' &&
      (item as { type?: unknown }).type === 'link' &&
      Array.isArray((item as { content?: unknown }).content)
    ) {
      const linkItem = item as { content: unknown[] };
      result.push({
        ...linkItem,
        content: hydrateInlineArray(linkItem.content, tokens),
      });
    } else {
      result.push(item);
    }
  }

  return result;
}

/**
 * Recursively replaces math sentinel tokens inside parsed BlockNote blocks
 * (including paragraphs, headings, lists, blockquotes, and table cells) with
 * `math` inline content nodes.
 */
export function hydrateMathInBlocks<T>(
  blocks: T[],
  tokens: Map<string, MathTokenEntry>
): T[] {
  if (tokens.size === 0) {
    return blocks;
  }

  return blocks.map((rawBlock) => {
    if (!rawBlock || typeof rawBlock !== 'object') {
      return rawBlock;
    }
    const block = rawBlock as Record<string, unknown>;
    let updated: Record<string, unknown> | null = null;

    if (Array.isArray(block.content)) {
      const nextContent = hydrateInlineArray(block.content, tokens);
      updated = { ...(updated ?? block), content: nextContent };
    } else if (
      block.content &&
      typeof block.content === 'object' &&
      (block.content as { type?: unknown }).type === 'tableContent' &&
      Array.isArray((block.content as { rows?: unknown }).rows)
    ) {
      const tableContent = block.content as {
        type: 'tableContent';
        rows: Array<{ cells: unknown[] }>;
        [key: string]: unknown;
      };
      const nextRows = tableContent.rows.map((row) => ({
        ...row,
        cells: row.cells.map((cell) => {
          if (Array.isArray(cell)) {
            return hydrateInlineArray(cell, tokens);
          }
          if (
            cell &&
            typeof cell === 'object' &&
            Array.isArray((cell as { content?: unknown }).content)
          ) {
            const cellObj = cell as { content: unknown[] };
            return {
              ...cellObj,
              content: hydrateInlineArray(cellObj.content, tokens),
            };
          }
          return cell;
        }),
      }));
      updated = {
        ...(updated ?? block),
        content: { ...tableContent, rows: nextRows },
      };
    }

    if (Array.isArray(block.children) && block.children.length > 0) {
      const nextChildren = hydrateMathInBlocks(block.children, tokens);
      updated = { ...(updated ?? block), children: nextChildren };
    }

    return (updated ?? block) as T;
  });
}
