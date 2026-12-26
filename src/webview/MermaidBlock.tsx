import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createReactBlockSpec } from '@blocknote/react';
import mermaid from 'mermaid';
import elkLayouts from '@mermaid-js/layout-elk';
import { writeTextToClipboard } from './codeBlockSpec';

// Register ELK layout loaders once so `layout: elk` frontmatter and toolbar toggling work.
mermaid.registerLayoutLoaders(elkLayouts);

type ThemeKind = 'light' | 'dark';
type MermaidLayout = 'dagre' | 'elk';

const RENDER_DEBOUNCE_MS = 275;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.25;
const DEFAULT_FONT_FAMILY =
  '"Inter", "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const LIGHT_THEME_VARIABLES = {
  background: '#fafbfc',
  fontSize: '14px',
  strokeWidth: '1.5px',
  mainBkg: '#f8fafc',
  primaryColor: '#eef2ff',
  primaryTextColor: '#0f172a',
  primaryBorderColor: '#6366f1',
  secondaryColor: '#f1f5f9',
  secondaryTextColor: '#0f172a',
  secondaryBorderColor: '#94a3b8',
  tertiaryColor: '#f8fafc',
  tertiaryTextColor: '#1e293b',
  tertiaryBorderColor: '#cbd5e1',
  lineColor: '#475569',
  arrowheadColor: '#334155',
  textColor: '#0f172a',
  nodeBorder: '#6366f1',
  nodeTextColor: '#0f172a',
  edgeLabelBackground: '#ffffff',
  clusterBkg: '#f1f5f9',
  clusterBorder: '#94a3b8',
  titleColor: '#0f172a',
  actorBkg: '#ffffff',
  actorBorder: '#475569',
  actorTextColor: '#0f172a',
  actorLineColor: '#94a3b8',
  signalColor: '#334155',
  signalTextColor: '#0f172a',
  labelBoxBkgColor: '#f1f5f9',
  labelBoxBorderColor: '#94a3b8',
  labelTextColor: '#0f172a',
  loopTextColor: '#334155',
  noteBkgColor: '#fef9c3',
  noteBorderColor: '#ca8a04',
  noteTextColor: '#1e293b',
  attributeBackgroundColorOdd: '#ffffff',
  attributeBackgroundColorEven: '#f8fafc',
};

const DARK_THEME_VARIABLES = {
  background: '#161b22',
  fontSize: '14px',
  strokeWidth: '1.5px',
  primaryColor: '#21262d',
  primaryTextColor: '#e6edf3',
  primaryBorderColor: '#6e7681',
  lineColor: '#9ca3af',
  arrowheadColor: '#9ca3af',
  secondaryColor: '#2d333b',
  secondaryTextColor: '#e6edf3',
  tertiaryColor: '#0d1117',
  edgeLabelBackground: '#161b22',
  clusterBkg: '#1c2128',
  clusterBorder: '#444c56',
  nodeBorder: '#6e7681',
  nodeTextColor: '#e6edf3',
  mainBkg: '#21262d',
  actorBkg: '#21262d',
  actorBorder: '#6e7681',
  actorTextColor: '#e6edf3',
  actorLineColor: '#484f58',
  signalColor: '#9ca3af',
  signalTextColor: '#e6edf3',
};

let lastInitKey = '';
let renderSequence = 0;

function readTheme(): ThemeKind {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function readProseFont(): string {
  if (typeof window === 'undefined' || !document.body) {
    return DEFAULT_FONT_FAMILY;
  }
  const computedBodyFont = window.getComputedStyle(document.body).fontFamily.trim();
  if (computedBodyFont) {
    return computedBodyFont;
  }
  const rootVar = window.getComputedStyle(document.documentElement).getPropertyValue('--prose-font').trim();
  return rootVar || DEFAULT_FONT_FAMILY;
}

function ensureMermaidInitialized(theme: ThemeKind, fontFamily: string): void {
  const initKey = `${theme}::${fontFamily}`;
  if (lastInitKey === initKey) {
    return;
  }
  lastInitKey = initKey;

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    suppressErrorRendering: true,
    theme: theme === 'dark' ? 'dark' : 'base',
    fontFamily,
    fontSize: 14,
    themeVariables: {
      fontFamily,
      ...(theme === 'dark' ? DARK_THEME_VARIABLES : LIGHT_THEME_VARIABLES),
    },
    flowchart: {
      curve: 'basis',
      nodeSpacing: 40,
      rankSpacing: 50,
      padding: 14,
      subGraphTitleMargin: { top: 8, bottom: 12 },
    },
    sequence: {
      actorMargin: 50,
      messageMargin: 36,
      diagramMarginY: 16,
      boxMargin: 10,
    },
  });
}

function useDocumentEnvironment(): { theme: ThemeKind; fontFamily: string } {
  const [env, setEnv] = useState<{ theme: ThemeKind; fontFamily: string }>(() => ({
    theme: typeof document !== 'undefined' ? readTheme() : 'light',
    fontFamily: typeof document !== 'undefined' ? readProseFont() : DEFAULT_FONT_FAMILY,
  }));

  useEffect(() => {
    const syncEnv = () => {
      const nextTheme = readTheme();
      const nextFont = readProseFont();
      setEnv((prev) =>
        prev.theme === nextTheme && prev.fontFamily === nextFont
          ? prev
          : { theme: nextTheme, fontFamily: nextFont }
      );
    };

    syncEnv();

    const observer = new MutationObserver(syncEnv);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style'],
    });

    return () => observer.disconnect();
  }, []);

  return env;
}

const FRONTMATTER_REGEX = /^(\s*---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/;

function detectFrontmatterLayout(source: string): MermaidLayout | null {
  const match = source.match(FRONTMATTER_REGEX);
  if (!match) {
    return null;
  }
  const fmBody = match[2];
  const layoutMatch = fmBody.match(/^[ \t]*layout[ \t]*:[ \t]*['"]?([^'"\s#]+)['"]?/m);
  if (!layoutMatch) {
    return null;
  }
  const value = layoutMatch[1].toLowerCase();
  if (value === 'elk' || value.startsWith('elk.')) {
    return 'elk';
  }
  if (value === 'dagre') {
    return 'dagre';
  }
  return null;
}

function applyLayoutOverride(source: string, layout: MermaidLayout): string {
  const match = source.match(FRONTMATTER_REGEX);
  if (!match) {
    return `---\nconfig:\n  layout: ${layout}\n---\n${source}`;
  }

  const [fullMatch, open, fmBody, close] = match;
  const rest = source.slice(fullMatch.length);

  if (/^[ \t]*layout[ \t]*:/m.test(fmBody)) {
    const updatedBody = fmBody.replace(
      /^([ \t]*layout[ \t]*:[ \t]*).*$/m,
      `$1${layout}`
    );
    return `${open}${updatedBody}${close}${rest}`;
  }

  if (/^[ \t]*config[ \t]*:[ \t]*$/m.test(fmBody)) {
    const updatedBody = fmBody.replace(
      /^([ \t]*config[ \t]*:[ \t]*)$/m,
      `$1\n  layout: ${layout}`
    );
    return `${open}${updatedBody}${close}${rest}`;
  }

  return `${open}${fmBody}\nconfig:\n  layout: ${layout}${close}${rest}`;
}

function parseSvgDimensions(svgMarkup: string): { width: number; height: number } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl) {
    return { width: 1200, height: 800 };
  }

  const viewBox = svgEl.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      return { width: Math.ceil(parts[2]), height: Math.ceil(parts[3]) };
    }
  }

  const attrWidth = parseFloat(svgEl.getAttribute('width') || '');
  const attrHeight = parseFloat(svgEl.getAttribute('height') || '');
  if (attrWidth > 0 && attrHeight > 0) {
    return { width: Math.ceil(attrWidth), height: Math.ceil(attrHeight) };
  }

  return { width: 1200, height: 800 };
}

function normalizeSvgForExport(svgMarkup: string, width: number, height: number): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl) {
    return svgMarkup;
  }
  if (!svgEl.getAttribute('xmlns')) {
    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  svgEl.setAttribute('width', String(width));
  svgEl.setAttribute('height', String(height));
  return new XMLSerializer().serializeToString(svgEl);
}

function triggerDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

async function exportSvgAsPng(
  svgMarkup: string,
  theme: ThemeKind,
  filenameBase: string
): Promise<'png' | 'svg-fallback'> {
  const { width, height } = parseSvgDimensions(svgMarkup);
  const serialized = normalizeSvgForExport(svgMarkup, width, height);
  const scale = 2;
  const padding = 24;

  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load SVG into image'));
    img.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = (width + padding * 2) * scale;
  canvas.height = (height + padding * 2) * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  ctx.fillStyle = theme === 'dark' ? '#161b22' : '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, padding * scale, padding * scale, width * scale, height * scale);

  try {
    const pngUrl = canvas.toDataURL('image/png');
    triggerDownload(pngUrl, `${filenameBase}.png`);
    return 'png';
  } catch {
    // Chromium taints the canvas when Mermaid renders HTML labels via <foreignObject>.
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    try {
      triggerDownload(blobUrl, `${filenameBase}.svg`);
    } finally {
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    }
    return 'svg-fallback';
  }
}

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

type FeedbackState = 'idle' | 'copied' | 'downloaded' | 'svg-fallback' | 'failed';

function useActionFeedback() {
  const [status, setStatus] = useState<FeedbackState>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback((next: FeedbackState, durationMs = 2000) => {
    setStatus(next);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      setStatus('idle');
      timerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  return [status, flash] as const;
}

interface ExpandModalProps {
  svg: string;
  theme: ThemeKind;
  onClose: () => void;
  onCopySvg: () => void;
  onDownloadPng: () => void;
  copySvgStatus: FeedbackState;
  downloadStatus: FeedbackState;
}

function MermaidExpandModal({
  svg,
  theme,
  onClose,
  onCopySvg,
  onDownloadPng,
  copySvgStatus,
  downloadStatus,
}: ExpandModalProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const naturalSize = parseSvgDimensions(svg);

  const fitToViewport = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const availableW = Math.max(100, viewport.clientWidth - 48);
    const availableH = Math.max(100, viewport.clientHeight - 48);
    const fitZoom = clampZoom(Math.min(availableW / naturalSize.width, availableH / naturalSize.height, 2));
    setZoom(fitZoom);
    setPan({ x: 0, y: 0 });
  }, [naturalSize.width, naturalSize.height]);

  useEffect(() => {
    fitToViewport();
  }, [fitToViewport]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        event.stopPropagation();
        setZoom((z) => clampZoom(z + ZOOM_STEP));
      } else if (event.key === '-') {
        event.preventDefault();
        event.stopPropagation();
        setZoom((z) => clampZoom(z - ZOOM_STEP));
      } else if (event.key === '0') {
        event.preventDefault();
        event.stopPropagation();
        fitToViewport();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, fitToViewport]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      setZoom((z) => clampZoom(z * factor));
    };
    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleWheel);
  }, []);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) {
      return;
    }
    setPan({
      x: start.panX + (event.clientX - start.x),
      y: start.panY + (event.clientY - start.y),
    });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartRef.current) {
      dragStartRef.current = null;
      setIsDragging(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  };

  return (
    <div
      className="mermaid-modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Expanded Mermaid diagram"
    >
      <div
        className="mermaid-modal-content"
        data-theme={theme}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mermaid-modal-header">
          <div className="mermaid-modal-group">
            <button
              type="button"
              className="mermaid-toggle-btn"
              onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
              title="Zoom out (-)"
              aria-label="Zoom out"
            >
              −
            </button>
            <button
              type="button"
              className="mermaid-toggle-btn mermaid-zoom-readout"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title="Reset zoom to 100%"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="mermaid-toggle-btn"
              onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
              title="Zoom in (+)"
              aria-label="Zoom in"
            >
              +
            </button>
            <button
              type="button"
              className="mermaid-toggle-btn"
              onClick={fitToViewport}
              title="Fit diagram to viewport (0)"
            >
              Fit
            </button>
          </div>
          <div className="mermaid-modal-group">
            <button
              type="button"
              className="mermaid-toggle-btn"
              onClick={onCopySvg}
              data-feedback={copySvgStatus}
            >
              {copySvgStatus === 'copied'
                ? 'Copied SVG!'
                : copySvgStatus === 'failed'
                  ? 'Copy failed'
                  : 'Copy SVG'}
            </button>
            <button
              type="button"
              className="mermaid-toggle-btn"
              onClick={onDownloadPng}
              data-feedback={downloadStatus}
              title={
                downloadStatus === 'svg-fallback'
                  ? 'Canvas blocked HTML labels; downloaded SVG instead'
                  : 'Download diagram as PNG'
              }
            >
              {downloadStatus === 'downloaded'
                ? 'Saved PNG!'
                : downloadStatus === 'svg-fallback'
                  ? 'Saved SVG'
                  : downloadStatus === 'failed'
                    ? 'Export failed'
                    : 'PNG'}
            </button>
            <button
              type="button"
              className="mermaid-toggle-btn mermaid-modal-close"
              onClick={onClose}
              title="Close (Esc)"
              aria-label="Close expanded diagram"
            >
              ✕
            </button>
          </div>
        </div>
        <div
          ref={viewportRef}
          className={`mermaid-modal-viewport${isDragging ? ' is-dragging' : ''}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <div
            className="mermaid-modal-stage"
            style={{
              width: `${Math.round(naturalSize.width * zoom)}px`,
              height: `${Math.round(naturalSize.height * zoom)}px`,
              transform: `translate(${pan.x}px, ${pan.y}px)`,
            }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      </div>
    </div>
  );
}

export const mermaidBlockSpec = createReactBlockSpec(
  {
    type: 'mermaid' as const,
    propSchema: {
      source: { default: 'graph LR\n  A --> B' },
    },
    content: 'none',
  },
  {
    render: ({ block, editor }) => {
      const { theme, fontFamily } = useDocumentEnvironment();
      const [svg, setSvg] = useState('');
      const [error, setError] = useState('');
      const [localSource, setLocalSource] = useState(block.props.source);
      const [showSource, setShowSource] = useState(false);
      const [isExpanded, setIsExpanded] = useState(false);
      const [layoutOverride, setLayoutOverride] = useState<MermaidLayout | null>(null);

      const [copySourceStatus, flashCopySource] = useActionFeedback();
      const [copySvgStatus, flashCopySvg] = useActionFeedback();
      const [downloadStatus, flashDownload] = useActionFeedback();

      const diagramRef = useRef<HTMLDivElement>(null);
      const bindFunctionsRef = useRef<((element: Element) => void) | undefined>(undefined);
      const isEditingRef = useRef(false);

      useEffect(() => {
        setLocalSource(block.props.source);
        isEditingRef.current = false;
      }, [block.props.source]);

      const detectedLayout = detectFrontmatterLayout(localSource);
      const activeLayout: MermaidLayout = layoutOverride ?? detectedLayout ?? 'dagre';

      useEffect(() => {
        const trimmed = localSource.trim();
        if (!trimmed) {
          setSvg('');
          setError('');
          bindFunctionsRef.current = undefined;
          return;
        }

        let cancelled = false;
        const shouldDebounce = isEditingRef.current;

        const runRender = () => {
          if (cancelled) {
            return;
          }
          ensureMermaidInitialized(theme, fontFamily);
          const renderSource = layoutOverride
            ? applyLayoutOverride(localSource, layoutOverride)
            : localSource;
          const safeBlockId = block.id.replace(/[^a-zA-Z0-9]/g, '');
          const renderId = `mn-${safeBlockId}-${++renderSequence}`;

          mermaid
            .render(renderId, renderSource)
            .then(({ svg: renderedSvg, bindFunctions }) => {
              if (cancelled) {
                return;
              }
              bindFunctionsRef.current = bindFunctions;
              setSvg(renderedSvg);
              setError('');
            })
            .catch((e: unknown) => {
              if (cancelled) {
                return;
              }
              // Keep the last valid SVG visible so editing doesn't flash blank.
              setError(e instanceof Error ? e.message : String(e));
            });
        };

        if (shouldDebounce) {
          const timer = setTimeout(runRender, RENDER_DEBOUNCE_MS);
          return () => {
            cancelled = true;
            clearTimeout(timer);
          };
        }

        runRender();
        return () => {
          cancelled = true;
        };
      }, [localSource, block.id, theme, fontFamily, layoutOverride]);

      useEffect(() => {
        if (svg && diagramRef.current && bindFunctionsRef.current) {
          bindFunctionsRef.current(diagramRef.current);
        }
      }, [svg]);

      const handleSourceChange = (next: string) => {
        isEditingRef.current = true;
        setLocalSource(next);
      };

      const handleBlur = () => {
        if (localSource !== block.props.source) {
          editor.updateBlock(block, { props: { source: localSource } });
        }
      };

      const handleToggleLayout = () => {
        const nextLayout: MermaidLayout = activeLayout === 'elk' ? 'dagre' : 'elk';
        isEditingRef.current = false;
        setLayoutOverride(nextLayout);
      };

      const handleCopySource = async () => {
        try {
          await writeTextToClipboard(localSource);
          flashCopySource('copied');
        } catch {
          flashCopySource('failed');
        }
      };

      const handleCopySvg = async () => {
        if (!svg) {
          return;
        }
        try {
          await writeTextToClipboard(svg);
          flashCopySvg('copied');
        } catch {
          flashCopySvg('failed');
        }
      };

      const handleDownloadPng = async () => {
        if (!svg) {
          return;
        }
        try {
          const safeId = block.id.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12) || 'diagram';
          const result = await exportSvgAsPng(svg, theme, `mermaid-${safeId}`);
          flashDownload(result === 'png' ? 'downloaded' : 'svg-fallback');
        } catch {
          flashDownload('failed');
        }
      };

      return (
        <div contentEditable={false} className="mermaid-block-container">
          {svg && (
            <div
              ref={diagramRef}
              dangerouslySetInnerHTML={{ __html: svg }}
              className="mermaid-diagram-area"
              onDoubleClick={() => setIsExpanded(true)}
              title="Double-click to expand"
            />
          )}
          {error && <div className="mermaid-error-area">{error}</div>}

          <div className="mermaid-toolbar">
            <div className="mermaid-toolbar-group">
              <button
                type="button"
                onClick={handleToggleLayout}
                className="mermaid-toggle-btn"
                title={`Switch layout engine (currently ${activeLayout})`}
              >
                Layout: {activeLayout === 'elk' ? 'ELK' : 'Dagre'}
              </button>
              <button
                type="button"
                onClick={handleCopySource}
                className="mermaid-toggle-btn"
                data-feedback={copySourceStatus}
                title="Copy Mermaid source"
              >
                {copySourceStatus === 'copied'
                  ? 'Copied!'
                  : copySourceStatus === 'failed'
                    ? 'Failed'
                    : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleCopySvg}
                className="mermaid-toggle-btn"
                data-feedback={copySvgStatus}
                disabled={!svg}
                title="Copy rendered SVG"
              >
                {copySvgStatus === 'copied'
                  ? 'Copied SVG!'
                  : copySvgStatus === 'failed'
                    ? 'Failed'
                    : 'Copy SVG'}
              </button>
              <button
                type="button"
                onClick={handleDownloadPng}
                className="mermaid-toggle-btn"
                data-feedback={downloadStatus}
                disabled={!svg}
                title={
                  downloadStatus === 'svg-fallback'
                    ? 'Canvas blocked HTML labels; downloaded SVG instead'
                    : 'Download diagram as PNG'
                }
              >
                {downloadStatus === 'downloaded'
                  ? 'Saved!'
                  : downloadStatus === 'svg-fallback'
                    ? 'Saved SVG'
                    : downloadStatus === 'failed'
                      ? 'Failed'
                      : 'PNG'}
              </button>
            </div>
            <div className="mermaid-toolbar-group">
              <button
                type="button"
                onClick={() => setIsExpanded(true)}
                className="mermaid-toggle-btn"
                disabled={!svg}
                title="Expand diagram with zoom & pan"
              >
                ⤢ Expand
              </button>
              <button
                type="button"
                onClick={() => setShowSource((v) => !v)}
                className="mermaid-toggle-btn"
              >
                {showSource ? '▲ Hide source' : '✎ Edit source'}
              </button>
            </div>
          </div>

          {showSource && (
            <textarea
              value={localSource}
              onChange={(e) => handleSourceChange(e.target.value)}
              onBlur={handleBlur}
              className="mermaid-textarea"
              spellCheck={false}
              rows={Math.max(3, localSource.split('\n').length)}
              autoFocus
            />
          )}

          {isExpanded && svg && (
            <MermaidExpandModal
              svg={svg}
              theme={theme}
              onClose={() => setIsExpanded(false)}
              onCopySvg={handleCopySvg}
              onDownloadPng={handleDownloadPng}
              copySvgStatus={copySvgStatus}
              downloadStatus={downloadStatus}
            />
          )}
        </div>
      );
    },

    parse: (el) => {
      if (el.tagName !== 'PRE') return undefined;
      const code = el.firstElementChild;
      if (!code || code.tagName !== 'CODE') return undefined;
      const lang =
        code.getAttribute('data-language') ||
        Array.from(code.classList).find((c) => c.startsWith('language-'))?.replace('language-', '');
      if (lang !== 'mermaid') return undefined;
      return { source: code.textContent ?? '' };
    },

    toExternalHTML: ({ block }) => (
      <pre>
        <code className="language-mermaid" data-language="mermaid">
          {block.props.source}
        </code>
      </pre>
    ),
  }
);
