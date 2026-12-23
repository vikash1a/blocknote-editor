import React, { useState, useEffect } from 'react';
import { createReactBlockSpec } from '@blocknote/react';
import { vscode } from './vscodeApi';

function isRemoteUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:');
}

function useResolvedUrl(originalUrl: string): string {
  const [displayUrl, setDisplayUrl] = useState(originalUrl);

  useEffect(() => {
    if (!originalUrl || isRemoteUrl(originalUrl)) {
      setDisplayUrl(originalUrl);
      return;
    }

    // Local path — ask the extension to convert it to a webview-safe URI
    const handler = (event: MessageEvent) => {
      if (event.data.type === 'resolvedImagePath' && event.data.original === originalUrl) {
        window.removeEventListener('message', handler);
        setDisplayUrl(event.data.uri);
      }
    };
    window.addEventListener('message', handler);
    vscode.postMessage({ type: 'resolveImagePath', path: originalUrl });

    return () => window.removeEventListener('message', handler);
  }, [originalUrl]);

  return displayUrl;
}

export const imageBlockSpec = createReactBlockSpec(
  {
    type: 'image' as const,
    propSchema: {
      url: { default: '' },
      alt: { default: '' },
    },
    content: 'none',
  },
  {
    render: ({ block, editor }) => {
      const [editing, setEditing] = useState(!block.props.url);
      const [inputUrl, setInputUrl] = useState(block.props.url);
      const [inputAlt, setInputAlt] = useState(block.props.alt);
      const [imgError, setImgError] = useState(false);

      const displayUrl = useResolvedUrl(block.props.url);

      // Reset error when the resolved URL changes
      useEffect(() => { setImgError(false); }, [displayUrl]);

      const openEdit = () => {
        setInputUrl(block.props.url);
        setInputAlt(block.props.alt);
        setEditing(true);
      };

      const handleSave = () => {
        editor.updateBlock(block, { props: { url: inputUrl.trim(), alt: inputAlt.trim() } });
        setImgError(false);
        setEditing(false);
      };

      const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') handleSave();
        if (e.key === 'Escape') setEditing(false);
      };

      return (
        <div contentEditable={false} className="image-block-container">
          {displayUrl && !editing && !imgError && (
            <div className="image-block-wrapper">
              <img
                src={displayUrl}
                alt={block.props.alt || 'image'}
                className="image-block-img"
                onError={() => setImgError(true)}
              />
              {block.props.alt && <p className="image-block-caption">{block.props.alt}</p>}
            </div>
          )}

          {(!block.props.url || imgError) && !editing && (
            <div className="image-block-placeholder" onClick={openEdit}>
              {imgError ? '⚠️ Failed to load — click to edit path' : '🖼 Click to add image path or URL'}
            </div>
          )}

          <div className="image-block-toolbar">
            <button onClick={editing ? () => setEditing(false) : openEdit} className="image-block-toggle-btn">
              {editing ? '▲ Cancel' : '✎ Edit'}
            </button>
          </div>

          {editing && (
            <div className="image-block-edit-panel">
              <input
                type="text"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="./image.png or https://example.com/image.png"
                className="image-block-input"
                autoFocus
              />
              <input
                type="text"
                value={inputAlt}
                onChange={(e) => setInputAlt(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Alt text / caption (optional)"
                className="image-block-input"
              />
              <button
                onClick={handleSave}
                disabled={!inputUrl.trim()}
                className="image-block-save-btn"
              >
                Insert
              </button>
            </div>
          )}
        </div>
      );
    },

    parse: (el) => {
      if (el.tagName === 'IMG') {
        return {
          url: el.getAttribute('src') ?? '',
          alt: el.getAttribute('alt') ?? '',
        };
      }
      return undefined;
    },

    toExternalHTML: ({ block }) => (
      <img src={block.props.url} alt={block.props.alt} />
    ),
  }
);

