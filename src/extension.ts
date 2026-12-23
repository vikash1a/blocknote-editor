import * as vscode from 'vscode';
import * as path from 'path';

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      'blocknote-editor.markdownEditor',
      new MarkdownEditorProvider(context),
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );
}

class MarkdownEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly context: vscode.ExtensionContext) {}

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    const docDir = vscode.Uri.file(path.dirname(document.uri.fsPath));
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview'),
        docDir,
        ...(vscode.workspace.workspaceFolders?.map((f) => f.uri) ?? []),
      ],
    };

    webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);

    // Track whether a change originated from the webview to prevent echo loop
    let isWebviewSaving = false;

    const sendTheme = () => {
      const isDark = vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Dark;
      webviewPanel.webview.postMessage({
        type: 'themeChange',
        theme: isDark ? 'dark' : 'light',
      });
    };

    const sendSettings = () => {
      const config = vscode.workspace.getConfiguration('blocknote-editor');
      webviewPanel.webview.postMessage({
        type: 'settingsChange',
        settings: {
          maxWidth: config.get<string>('maxWidth', '860px'),
          fontSize: config.get<string>('fontSize', '16px'),
          lineHeight: config.get<number>('lineHeight', 1.625),
          fontFamily: config.get<string>('fontFamily', ''),
        },
      });
    };

    const sendContent = () => {
      webviewPanel.webview.postMessage({
        type: 'update',
        content: document.getText(),
      });
    };

    webviewPanel.webview.onDidReceiveMessage(async (message) => {
      if (message.type === 'ready') {
        // Webview signals it's mounted and listening — safe to send content now
        sendTheme();
        sendSettings();
        sendContent();
      } else if (message.type === 'resolveImagePath') {
        const rawPath: string = message.path;
        let fileUri: vscode.Uri;
        if (path.isAbsolute(rawPath)) {
          fileUri = vscode.Uri.file(rawPath);
        } else {
          fileUri = vscode.Uri.file(path.join(path.dirname(document.uri.fsPath), rawPath));
        }
        const webviewUri = webviewPanel.webview.asWebviewUri(fileUri).toString();
        webviewPanel.webview.postMessage({ type: 'resolvedImagePath', original: rawPath, uri: webviewUri });
      } else if (message.type === 'save') {
        isWebviewSaving = true;
        try {
          const edit = new vscode.WorkspaceEdit();
          const fullRange = new vscode.Range(
            new vscode.Position(0, 0),
            new vscode.Position(document.lineCount, 0)
          );
          edit.replace(document.uri, fullRange, message.content);
          await vscode.workspace.applyEdit(edit);
        } finally {
          isWebviewSaving = false;
        }
      }
    });

    // Only forward external changes — not ones we just applied from the webview
    const changeSubscription = vscode.workspace.onDidChangeTextDocument((e) => {
      if (
        e.document.uri.toString() === document.uri.toString() &&
        !isWebviewSaving
      ) {
        sendContent();
      }
    });

    // Re-send content when panel regains focus (e.g. after tab switch)
    const viewStateSubscription = webviewPanel.onDidChangeViewState(() => {
      if (webviewPanel.visible) {
        sendContent();
      }
    });

    // Listen for theme changes
    const themeChangeSubscription = vscode.window.onDidChangeActiveColorTheme(() => {
      sendTheme();
    });

    // Listen for settings changes
    const configChangeSubscription = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('blocknote-editor')) {
        sendSettings();
      }
    });

    webviewPanel.onDidDispose(() => {
      changeSubscription.dispose();
      viewStateSubscription.dispose();
      themeChangeSubscription.dispose();
      configChangeSubscription.dispose();
    });
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'webview.js')
    );
    const nonce = getNonce();
    const isDark = vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Dark;
    const theme = isDark ? 'dark' : 'light';

    const publicPathUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview')
    ).toString() + '/';

    return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource} 'unsafe-eval'; font-src ${webview.cspSource} data:; img-src ${webview.cspSource} data: blob: https:;">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>BlockNote Editor</title>
  <style>
    * { box-sizing: border-box; }
    body { background: var(--vscode-editor-background); color: var(--vscode-editor-foreground); }
    #root { height: 100vh; overflow-y: auto; }
  </style>
  <script nonce="${nonce}">
    window.__webpack_public_path__ = "${publicPathUri}";
  </script>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 32 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

export function deactivate() {}
