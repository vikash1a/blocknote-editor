import React, { useEffect, useRef, useState } from 'react';
import { createReactBlockSpec } from '@blocknote/react';
import mermaid from 'mermaid';

mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'loose',
  theme: 'base',
  themeVariables: {
    primaryColor: '#e0e7ff',
    primaryTextColor: '#1e1b4b',
    primaryBorderColor: '#818cf8',
    lineColor: '#6366f1',
    secondaryColor: '#fce7f3',
    tertiaryColor: '#f0fdf4',
    tertiaryBorderColor: '#86efac',
    edgeLabelBackground: '#ffffff',
    clusterBkg: '#f8fafc',
    clusterBorder: '#cbd5e1',
    titleColor: '#0f172a',
    nodeBorder: '#818cf8',
    mainBkg: '#e0e7ff',
  },
});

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
      const [svg, setSvg] = useState('');
      const [error, setError] = useState('');
      const [localSource, setLocalSource] = useState(block.props.source);
      const [showSource, setShowSource] = useState(false);
      const diagramRef = useRef<HTMLDivElement>(null);

      useEffect(() => {
        setLocalSource(block.props.source);
      }, [block.props.source]);

      useEffect(() => {
        if (!localSource.trim()) { setSvg(''); setError(''); return; }

        // Determine VS Code theme kind and dynamically configure mermaid layout variables
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'loose',
          theme: isDark ? 'dark' : 'base',
          themeVariables: isDark ? {
            background: '#161b22',
            primaryColor: '#21262d',
            primaryTextColor: '#c9d1d9',
            primaryBorderColor: '#30363d',
            lineColor: '#8b949e',
            secondaryColor: '#30363d',
            tertiaryColor: '#0d1117',
            edgeLabelBackground: '#161b22',
            clusterBkg: '#21262d',
            clusterBorder: '#30363d',
            nodeBorder: '#30363d',
            mainBkg: '#21262d',
            actorBkg: '#21262d',
            actorBorder: '#30363d',
            actorTextColor: '#c9d1d9',
            signalColor: '#8b949e',
            signalTextColor: '#c9d1d9',
          } : {
            primaryColor: '#e0e7ff',
            primaryTextColor: '#1e1b4b',
            primaryBorderColor: '#818cf8',
            lineColor: '#6366f1',
            secondaryColor: '#fce7f3',
            tertiaryColor: '#f0fdf4',
            tertiaryBorderColor: '#86efac',
            edgeLabelBackground: '#ffffff',
            clusterBkg: '#f8fafc',
            clusterBorder: '#cbd5e1',
            titleColor: '#0f172a',
            nodeBorder: '#818cf8',
            mainBkg: '#e0e7ff',
          }
        });

        const id = `mn${block.id.replace(/-/g, '')}`;
        mermaid.render(id, localSource)
          .then(({ svg: s, bindFunctions }) => {
            setSvg(s);
            setError('');
            if (bindFunctions && diagramRef.current) bindFunctions(diagramRef.current);
          })
          .catch((e: unknown) => {
            setError(e instanceof Error ? e.message : String(e));
            setSvg('');
          });
      }, [localSource, block.id]);

      const handleBlur = () => {
        if (localSource !== block.props.source) {
          editor.updateBlock(block, { props: { source: localSource } });
        }
      };

      return (
        <div contentEditable={false} className="mermaid-block-container">
          {svg && (
            <div
              ref={diagramRef}
              dangerouslySetInnerHTML={{ __html: svg }}
              className="mermaid-diagram-area"
            />
          )}
          {error && <div className="mermaid-error-area">{error}</div>}

          <div className="mermaid-toolbar">
            <button
              onClick={() => setShowSource((v) => !v)}
              className="mermaid-toggle-btn"
            >
              {showSource ? '▲ Hide source' : '✎ Edit source'}
            </button>
          </div>

          {showSource && (
            <textarea
              value={localSource}
              onChange={(e) => setLocalSource(e.target.value)}
              onBlur={handleBlur}
              className="mermaid-textarea"
              spellCheck={false}
              rows={Math.max(3, localSource.split('\n').length)}
              autoFocus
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

