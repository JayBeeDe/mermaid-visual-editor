const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const allPanels = new Set();
let currentPanel = null;
const panelSource = new WeakMap();
const pendingCodeRequests = new Map();
let nextRequestId = 1;

// ---------------------------------------------------------------------------
// Mermaid bundle + HTML generation
// ---------------------------------------------------------------------------

function readEditorHtml(context) {
  const htmlPath = path.join(context.extensionPath, 'media', 'mermaid-editor.html');
  return fs.readFileSync(htmlPath, 'utf8');
}

// `initialCode` null keeps the bundled starter diagram; `hasSource` tells the
// page whether Save overwrites a file or asks for one.
function buildEditorHtml(context, initialCode, hasSource) {
  let html = readEditorHtml(context);

  // The bundled Mermaid build uses Function() in places, so 'unsafe-eval' is required.
  const csp =
    '<meta http-equiv="Content-Security-Policy" content="' +
    "default-src 'none'; " +
    "script-src 'unsafe-inline' 'unsafe-eval'; " +
    "style-src 'unsafe-inline'; " +
    "img-src data: blob:; " +
    "font-src data:; " +
    "connect-src 'none';" +
    '">';
  html = html.replace(/<head>/i, '<head>\n' + csp);

  const initialCodeJson = JSON.stringify(initialCode || null);
  const hasSourceJson = JSON.stringify(!!hasSource);
  // Downloads via `<a href=blob: download>` are blocked inside VSCode
  // webviews, so the bridge intercepts the SVG/PNG buttons and ships the
  // bytes to the extension host, which then opens a native Save dialog.
  const bridge =
    '<script>\n' +
    '(function () {\n' +
    '  if (typeof acquireVsCodeApi === "undefined") return;\n' +
    '  var vscode = acquireVsCodeApi();\n' +
    '  var initialCode = ' + initialCodeJson + ';\n' +
    '  var HAS_SOURCE = ' + hasSourceJson + ';\n' +
    '\n' +
    '  function getCodeEl() { return document.getElementById("code"); }\n' +
    '  function getOutputEl() { return document.getElementById("output"); }\n' +
    '  function fire(el) { el.dispatchEvent(new Event("input", { bubbles: true })); }\n' +
    '\n' +
    '  // Skip the initial-load snapshot so undo doesn\'t step back to the\n' +
    '  // bundled HTML\'s default starter the user never asked for.\n' +
    '  function applyInitial() {\n' +
    '    var el = getCodeEl();\n' +
    '    if (!initialCode || !el) return;\n' +
    '    if (typeof window.__vsxSuppressNextInput === "function") window.__vsxSuppressNextInput();\n' +
    '    el.value = initialCode;\n' +
    '    if (typeof window.__vsxRequestRefit === "function") window.__vsxRequestRefit();\n' +
    '    if (typeof window.__vsxSyncTypeFromCode === "function") window.__vsxSyncTypeFromCode();\n' +
    '    fire(el);\n' +
    '    if (typeof window.__vsxClearUndo === "function") window.__vsxClearUndo();\n' +
    '  }\n' +
    '\n' +
    '  // Replace a node with a clone to drop any pre-existing listeners,\n' +
    '  // then return the clone so we can attach our host-bridged handler.\n' +
    '  function rebindBtn(id, handler) {\n' +
    '    var btn = document.getElementById(id);\n' +
    '    if (!btn) return null;\n' +
    '    var clone = btn.cloneNode(true);\n' +
    '    btn.parentNode.replaceChild(clone, btn);\n' +
    '    clone.addEventListener("click", handler);\n' +
    '    return clone;\n' +
    '  }\n' +
    '\n' +
    '  // Pull a human-readable title out of the diagram code, if one exists.\n' +
    '  // Mermaid supports `--- title: ... ---` YAML frontmatter and a bare\n' +
    '  // `title Foo` line in gantt / sequence / journey diagrams.\n' +
    '  function findDiagramTitle(code) {\n' +
    '    if (!code) return "";\n' +
    '    var fm = /^\\s*---\\s*\\n([\\s\\S]*?)\\n---\\s*(?:\\n|$)/.exec(code);\n' +
    '    if (fm) {\n' +
    '      var tm = /(^|\\n)\\s*title\\s*:\\s*(.+?)\\s*(?=\\n|$)/.exec(fm[1]);\n' +
    '      if (tm) return tm[2].replace(/^[\\\'"]|[\\\'"]$/g, "").trim();\n' +
    '    }\n' +
    '    var lines = code.split("\\n");\n' +
    '    for (var i = 0; i < lines.length && i < 25; i++) {\n' +
    '      var m = /^\\s*title\\s+(.+?)\\s*$/i.exec(lines[i]);\n' +
    '      if (m) return m[1].replace(/^[\\\'"]|[\\\'"]$/g, "").trim();\n' +
    '    }\n' +
    '    return "";\n' +
    '  }\n' +
    '  function currentTitle() {\n' +
    '    var el = getCodeEl();\n' +
    '    return el ? findDiagramTitle(el.value) : "";\n' +
    '  }\n' +
    '\n' +
    '  function downloadSvg() {\n' +
    '    var out = getOutputEl();\n' +
    '    var svg = out && out.querySelector("svg");\n' +
    '    if (!svg) return;\n' +
    '    // outerHTML strips namespaces because the node lives in an HTML\n' +
    '    // document; clone + XMLSerializer produces a valid standalone SVG.\n' +
    '    var clone = svg.cloneNode(true);\n' +
    '    if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");\n' +
    '    if (!clone.getAttribute("xmlns:xlink")) clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");\n' +
    '    var bbox = svg.getBoundingClientRect();\n' +
    '    if (!clone.getAttribute("width") && bbox.width) clone.setAttribute("width", String(Math.round(bbox.width)));\n' +
    '    if (!clone.getAttribute("height") && bbox.height) clone.setAttribute("height", String(Math.round(bbox.height)));\n' +
    '    var xml = new XMLSerializer().serializeToString(clone);\n' +
    '    var doc = \'<?xml version="1.0" encoding="UTF-8" standalone="no"?>\\n\' + xml;\n' +
    '    vscode.postMessage({\n' +
    '      type: "saveFile",\n' +
    '      mimeType: "image/svg+xml",\n' +
    '      title: currentTitle(),\n' +
    '      data: doc,\n' +
    '      isBase64: false,\n' +
    '    });\n' +
    '  }\n' +
    '\n' +
    '  function downloadPng() {\n' +
    '    var out = getOutputEl();\n' +
    '    var svg = out && out.querySelector("svg");\n' +
    '    if (!svg) return;\n' +
    '    var xml = new XMLSerializer().serializeToString(svg);\n' +
    '    var svg64 = btoa(unescape(encodeURIComponent(xml)));\n' +
    '    var img = new Image();\n' +
    '    img.onload = function () {\n' +
    '      var bbox = svg.getBoundingClientRect();\n' +
    '      var scale = 2;\n' +
    '      var w = Math.max(1, Math.round((bbox.width || svg.clientWidth || 800) * scale));\n' +
    '      var h = Math.max(1, Math.round((bbox.height || svg.clientHeight || 600) * scale));\n' +
    '      var canvas = document.createElement("canvas");\n' +
    '      canvas.width = w; canvas.height = h;\n' +
    '      var ctx = canvas.getContext("2d");\n' +
    '      ctx.fillStyle = getComputedStyle(document.body).backgroundColor || "#ffffff";\n' +
    '      ctx.fillRect(0, 0, w, h);\n' +
    '      ctx.drawImage(img, 0, 0, w, h);\n' +
    '      var dataUrl;\n' +
    '      try { dataUrl = canvas.toDataURL("image/png"); }\n' +
    '      catch (e) {\n' +
    '        vscode.postMessage({ type: "saveError", message: "canvas tainted: " + e.message });\n' +
    '        return;\n' +
    '      }\n' +
    '      var b64 = (dataUrl.split(",")[1] || "");\n' +
    '      vscode.postMessage({\n' +
    '        type: "saveFile",\n' +
    '        mimeType: "image/png",\n' +
    '        title: currentTitle(),\n' +
    '        data: b64,\n' +
    '        isBase64: true,\n' +
    '      });\n' +
    '    };\n' +
    '    img.onerror = function () {\n' +
    '      vscode.postMessage({ type: "saveError", message: "failed to rasterize SVG" });\n' +
    '    };\n' +
    '    img.src = "data:image/svg+xml;base64," + svg64;\n' +
    '  }\n' +
    '\n' +
    '  function attachDownloadHandlers() {\n' +
    '    var s = rebindBtn("download-svg-btn", downloadSvg);\n' +
    '    var p = rebindBtn("download-png-btn", downloadPng);\n' +
    '    if (!s || !p) { setTimeout(attachDownloadHandlers, 100); }\n' +
    '  }\n' +
    '\n' +
    '  var SAVE_ICONS = {\n' +
    '    save: \'<path d="M4 4h12.5L20 7.5V20H4zM8 4v5h7V4M7.5 20v-6.5h9V20"/>\',\n' +
    '    saved: \'<path d="M4 12.5l5.5 5.5L20 7"/>\',\n' +
    '    failed: \'<path d="M5 5l14 14M19 5L5 19"/>\'\n' +
    '  };\n' +
    '  function setSaveIcon(btn, name) {\n' +
    '    btn.innerHTML = \'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">\' + SAVE_ICONS[name] + \'</svg>\';\n' +
    '  }\n' +
    '  // Inject a "Save" button into the canvas toolbar. It is\n' +
    '  // always shown: with a source file Save overwrites that file; without\n' +
    '  // one the host opens a Save As dialog and creates a new .mmd file,\n' +
    '  // then links this panel to it so subsequent saves overwrite that file.\n' +
    '  function insertSaveButton() {\n' +
    '    if (document.getElementById("vsx-save-btn")) return;\n' +
    '    var nextBtn = document.getElementById("download-png-btn");\n' +
    '    if (!nextBtn || !nextBtn.parentElement) { setTimeout(insertSaveButton, 100); return; }\n' +
    '    var btn = document.createElement("button");\n' +
    '    btn.id = "vsx-save-btn";\n' +
    '    btn.className = "icon-btn";\n' +
    '    btn.title = HAS_SOURCE\n' +
    '      ? "Save diagram back to source file  (⌘S / Ctrl+S)"\n' +
    '      : "Save diagram to a new file…  (⌘S / Ctrl+S)";\n' +
    '    setSaveIcon(btn, "save");\n' +
    '    btn.setAttribute("aria-label", "Save");\n' +
    '    btn.addEventListener("click", function () {\n' +
    '      vscode.postMessage({ type: "saveBack" });\n' +
    '    });\n' +
    '    nextBtn.parentElement.insertBefore(btn, nextBtn);\n' +
    '  }\n' +
    '  var saveIconTimer = null;\n' +
    '  function flashSaveBtn(ok) {\n' +
    '    var btn = document.getElementById("vsx-save-btn");\n' +
    '    if (!btn) return;\n' +
    '    setSaveIcon(btn, ok ? "saved" : "failed");\n' +
    '    clearTimeout(saveIconTimer);\n' +
    '    saveIconTimer = setTimeout(function () { setSaveIcon(btn, "save"); }, 1100);\n' +
    '  }\n' +
    '  // Once the host links us to a file, swap the tooltip so it no longer\n' +
    '  // suggests another file picker.\n' +
    '  function markLinked() {\n' +
    '    HAS_SOURCE = true;\n' +
    '    var btn = document.getElementById("vsx-save-btn");\n' +
    '    if (!btn) return;\n' +
    '    btn.title = "Save diagram back to source file  (⌘S / Ctrl+S)";\n' +
    '  }\n' +
    '\n' +
    '  // Intercept Cmd/Ctrl+S inside the webview so the keyboard shortcut\n' +
    '  // saves regardless of whether the panel has a source yet.\n' +
    '  function installSaveShortcut() {\n' +
    '    window.addEventListener("keydown", function (e) {\n' +
    '      var mod = e.metaKey || e.ctrlKey;\n' +
    '      if (mod && !e.shiftKey && !e.altKey && (e.key === "s" || e.key === "S")) {\n' +
    '        e.preventDefault(); e.stopPropagation();\n' +
    '        vscode.postMessage({ type: "saveBack" });\n' +
    '      }\n' +
    '    }, true);\n' +
    '  }\n' +
    '\n' +
    '  // VS Code sends clicked links to the system browser: stop the click before\n' +
    '  // it sees it, and have the host open the page in the built-in browser.\n' +
    '  var docsLink = document.getElementById("docs-link");\n' +
    '  if (docsLink) docsLink.addEventListener("click", function (e) {\n' +
    '    e.preventDefault(); e.stopPropagation();\n' +
    '    vscode.postMessage({ type: "openDocs", url: docsLink.href });\n' +
    '  });\n' +
    '\n' +
    '  // confirm() is blocked in webviews: ask the host for a native dialog.\n' +
    '  var pendingConfirms = {};\n' +
    '  var nextConfirmId = 1;\n' +
    '  window.__vsxConfirm = function (message, detail, action) {\n' +
    '    return new Promise(function (resolve) {\n' +
    '      var id = nextConfirmId++;\n' +
    '      pendingConfirms[id] = resolve;\n' +
    '      vscode.postMessage({ type: "confirm", requestId: id, message: message, detail: detail, action: action });\n' +
    '    });\n' +
    '  };\n' +
    '  window.addEventListener("message", function (event) {\n' +
    '    var msg = event.data || {};\n' +
    '    var el = getCodeEl();\n' +
    '    if (msg.type === "setCode" && el) {\n' +
    '      el.value = msg.code || "";\n' +
    '      fire(el);\n' +
    '    } else if (msg.type === "getCode") {\n' +
    '      vscode.postMessage({ type: "codeResponse", code: el ? el.value : "", requestId: msg.requestId });\n' +
    '    } else if (msg.type === "confirmResult") {\n' +
    '      var resolveConfirm = pendingConfirms[msg.requestId];\n' +
    '      delete pendingConfirms[msg.requestId];\n' +
    '      if (resolveConfirm) resolveConfirm(!!msg.ok);\n' +
    '    } else if (msg.type === "linkedToSource") {\n' +
    '      markLinked();\n' +
    '    } else if (msg.type === "saveResult") {\n' +
    '      flashSaveBtn(msg.ok);\n' +
    '    }\n' +
    '  });\n' +
    '\n' +
    '  function onReady() {\n' +
    '    applyInitial();\n' +
    '    attachDownloadHandlers();\n' +
    '    insertSaveButton();\n' +
    '    installSaveShortcut();\n' +
    '  }\n' +
    '  if (document.readyState === "complete") {\n' +
    '    onReady();\n' +
    '  } else {\n' +
    '    window.addEventListener("load", onReady);\n' +
    '  }\n' +
    '  vscode.postMessage({ type: "ready" });\n' +
    '})();\n' +
    '</script>';

  // The Mermaid bundle contains literal "</body>" inside its JS strings, so
  // we splice into the LAST occurrence — the real document close.
  const bodyCloseIdx = html.lastIndexOf('</body>');
  if (bodyCloseIdx !== -1) {
    html = html.slice(0, bodyCloseIdx) + bridge + '\n' + html.slice(bodyCloseIdx);
  } else {
    html = html + bridge;
  }

  return html;
}

// ---------------------------------------------------------------------------
// Webview panels
// ---------------------------------------------------------------------------

function createPanel(context) {
  const panel = vscode.window.createWebviewPanel(
    'mermaidVisualEditor',
    'Mermaid Visual Editor',
    vscode.ViewColumn.Active,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
    }
  );
  return setupPanel(context, panel, null, false);
}

// simpleBrowser.show opens VS Code's integrated browser, or the older Simple
// Browser tab in versions without it. If it is disabled, fall back to the
// system browser.
async function openInBuiltInBrowser(url) {
  if (!url.startsWith('https://')) return;
  try {
    await vscode.commands.executeCommand('simpleBrowser.show', url);
  } catch (_) {
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }
}

// Wire the editor webview into a panel, whether we created it ourselves
// (createPanel) or VS Code handed it to us as a custom editor.
function setupPanel(context, panel, initialCode, hasSource) {
  panel.webview.html = buildEditorHtml(context, initialCode, hasSource);

  panel.webview.onDidReceiveMessage(async (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'codeResponse') {
      const pending = pendingCodeRequests.get(msg.requestId);
      if (pending) {
        pending.resolve(msg.code || '');
        pendingCodeRequests.delete(msg.requestId);
      }
    } else if (msg.type === 'saveFile') {
      await handleSaveFile(msg, panel);
    } else if (msg.type === 'saveBack') {
      await saveBackToSource(panel);
    } else if (msg.type === 'confirm') {
      const action = String(msg.action);
      const choice = await vscode.window.showWarningMessage(
        String(msg.message),
        { modal: true, detail: String(msg.detail || '') },
        action
      );
      panel.webview.postMessage({
        type: 'confirmResult',
        requestId: msg.requestId,
        ok: choice === action,
      });
    } else if (msg.type === 'openDocs') {
      await openInBuiltInBrowser(String(msg.url));
    } else if (msg.type === 'saveError') {
      vscode.window.showErrorMessage(
        'Mermaid export failed: ' + (msg.message || 'unknown error')
      );
    }
  });

  panel.onDidChangeViewState(() => {
    if (panel.active) currentPanel = panel;
  });

  panel.onDidDispose(() => {
    allPanels.delete(panel);
    panelSource.delete(panel);
    if (currentPanel === panel) currentPanel = null;
  });

  allPanels.add(panel);
  currentPanel = panel;
  return panel;
}

// Strip filesystem-hostile characters and collapse runs of whitespace/dashes
// so a title like "User → API: GET /items" becomes "User-API-GET-items".
function sanitizeForFilename(s, maxLen) {
  if (!s) return '';
  return String(s)
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/[–—]/g, '-')
    .replace(/[^\w.\-]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.\-]+|[.\-]+$/g, '')
    .slice(0, maxLen || 60);
}

// Compose a default filename (no extension): join the file's base with a
// diagram's title when provided.
function composeBaseName(src, hint) {
  const t = sanitizeForFilename(hint || '');
  if (src) {
    const base = src.sourceBase || 'diagram';
    return t ? `${base}-${t}` : base;
  }
  return t || 'diagram';
}

// Host-side handler for the bridge's `saveFile` message: SVG/PNG payloads
// from the webview are written to disk via a native Save dialog because
// programmatic `<a download>` of blob: URLs is blocked inside VSCode webviews.
async function handleSaveFile(msg, panel) {
  const mimeType = typeof msg.mimeType === 'string' ? msg.mimeType : 'application/octet-stream';
  const ext =
    mimeType === 'image/svg+xml' ? 'svg'
    : mimeType === 'image/png'   ? 'png'
    : 'bin';
  const src = panel ? panelSource.get(panel) : null;
  const baseName = composeBaseName(src, String(msg.title || '').trim());
  const fileName = `${baseName}.${ext}`;

  // Default save location: same folder as the source file when we know it,
  // otherwise the first workspace folder, otherwise $HOME.
  let baseDir;
  if (src && src.uriString) {
    try {
      const srcUri = vscode.Uri.parse(src.uriString);
      baseDir = vscode.Uri.file(path.dirname(srcUri.fsPath));
    } catch (_) { /* fall through */ }
  }
  if (!baseDir) {
    const ws = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
    baseDir = ws ? ws.uri : vscode.Uri.file(require('os').homedir());
  }
  const defaultUri = vscode.Uri.joinPath(baseDir, fileName);
  const filters =
    mimeType === 'image/svg+xml' ? { 'SVG image': ['svg'] }
    : mimeType === 'image/png'   ? { 'PNG image': ['png'] }
    : undefined;
  const target = await vscode.window.showSaveDialog({ defaultUri, filters, saveLabel: 'Export' });
  if (!target) return;
  try {
    const buf = msg.isBase64
      ? Buffer.from(String(msg.data || ''), 'base64')
      : Buffer.from(String(msg.data || ''), 'utf8');
    await vscode.workspace.fs.writeFile(target, buf);
    vscode.window.setStatusBarMessage(
      `Mermaid: exported ${path.basename(target.fsPath)}`,
      3000
    );
  } catch (err) {
    vscode.window.showErrorMessage(
      'Export failed: ' + (err && err.message ? err.message : String(err))
    );
  }
}

function requestCode(panel) {
  return new Promise((resolve, reject) => {
    const requestId = String(nextRequestId++);
    pendingCodeRequests.set(requestId, { resolve, reject });
    panel.webview.postMessage({ type: 'getCode', requestId });
    setTimeout(() => {
      if (pendingCodeRequests.has(requestId)) {
        pendingCodeRequests.delete(requestId);
        reject(new Error('Timed out waiting for editor response'));
      }
    }, 5000);
  });
}

// ---------------------------------------------------------------------------
// Custom editor: .mmd / .mermaid open in the visual editor on double-click
// ---------------------------------------------------------------------------

const MMD_EDITOR_VIEW_TYPE = 'mermaidVisualEditor.mmdEditor';

function isMermaidFileUri(uri) {
  const ext = path.extname((uri && (uri.fsPath || uri.path)) || '').toLowerCase();
  return ext === '.mmd' || ext === '.mermaid';
}

class MermaidFileEditorProvider {
  constructor(context) {
    this.context = context;
  }

  resolveCustomTextEditor(document, webviewPanel) {
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')],
    };
    // An empty file opens on the bundled starter diagram; Save fills the file.
    const code = document.getText().replace(/\n+$/, '');
    setupPanel(this.context, webviewPanel, code.trim() ? code : null, true);
    panelSource.set(webviewPanel, sourceFor(document.uri));
  }
}

// The file a panel saves to, plus the base name its exports are named after.
function sourceFor(uri) {
  const fileName = path.basename(uri.fsPath || uri.path);
  return {
    uriString: uri.toString(),
    sourceBase: sanitizeForFilename(path.basename(fileName, path.extname(fileName))) || 'diagram',
  };
}

// ---------------------------------------------------------------------------
// Save back: overwrite the source file with the panel's code.
// If the panel has no source yet, prompts Save As and creates a new file,
// then links the panel to that new file so subsequent saves overwrite it.
// ---------------------------------------------------------------------------

// Mirror of the bridge's title extractor so the host can pick a default
// filename for Save As without round-tripping another message.
function findDiagramTitleHost(code) {
  if (!code) return '';
  const fm = /^\s*---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(code);
  if (fm) {
    const tm = /(^|\n)\s*title\s*:\s*(.+?)\s*(?=\n|$)/.exec(fm[1]);
    if (tm) return tm[2].replace(/^['"]|['"]$/g, '').trim();
  }
  const lines = code.split('\n');
  for (let i = 0; i < lines.length && i < 25; i++) {
    const m = /^\s*title\s+(.+?)\s*$/i.exec(lines[i]);
    if (m) return m[1].replace(/^['"]|['"]$/g, '').trim();
  }
  return '';
}

function postSaveResult(panel, ok) {
  try { panel.webview.postMessage({ type: 'saveResult', ok: !!ok }); } catch (_) { /* panel may be disposed */ }
}

// Create a brand-new .mmd file for an unlinked panel and link the panel to it.
async function saveAsNewFile(panel, code) {
  const baseName = composeBaseName(null, findDiagramTitleHost(code));
  const ws = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  const baseDir = ws ? ws.uri : vscode.Uri.file(require('os').homedir());
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.joinPath(baseDir, baseName + '.mmd'),
    filters: { 'Mermaid': ['mmd', 'mermaid'] },
    saveLabel: 'Save',
  });
  if (!target) return false;
  if (!isMermaidFileUri(target)) {
    vscode.window.showErrorMessage('Diagrams can only be saved as .mmd or .mermaid files.');
    return false;
  }

  try {
    await vscode.workspace.fs.writeFile(
      target,
      Buffer.from(code.replace(/\n+$/, '') + '\n', 'utf8')
    );
  } catch (err) {
    vscode.window.showErrorMessage(
      'Save failed: ' + (err && err.message ? err.message : String(err))
    );
    return false;
  }

  // Link the panel so subsequent Save presses overwrite this new file.
  const fileName = path.basename(target.fsPath);
  panelSource.set(panel, sourceFor(target));
  try { panel.title = 'Mermaid · ' + fileName; } catch (_) { /* ignore */ }
  try { panel.webview.postMessage({ type: 'linkedToSource' }); } catch (_) { /* ignore */ }

  // Reveal the new file in a side editor without stealing focus.
  try {
    await vscode.window.showTextDocument(target, {
      preview: false,
      preserveFocus: true,
      viewColumn: vscode.ViewColumn.Beside,
    });
  } catch (_) { /* ignore */ }

  vscode.window.setStatusBarMessage('Mermaid: created ' + fileName, 3000);
  return true;
}

// Overwrite an already-linked source file with the panel's code.
async function rewriteSourceFile(src, code) {
  const uri = vscode.Uri.parse(src.uriString);
  let doc;
  try {
    doc = await vscode.workspace.openTextDocument(uri);
  } catch (err) {
    vscode.window.showErrorMessage(
      'Could not open source file: ' + (err && err.message ? err.message : String(err))
    );
    return false;
  }
  const fullText = doc.getText();
  const trailingNl = fullText.endsWith('\n') ? '\n' : '';
  const replacement = code.replace(/\n+$/, '') + trailingNl;

  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    uri,
    new vscode.Range(doc.positionAt(0), doc.positionAt(fullText.length)),
    replacement
  );
  const applied = await vscode.workspace.applyEdit(edit);
  if (!applied) {
    vscode.window.showErrorMessage('Edit was rejected by the workspace.');
    return false;
  }
  try {
    await doc.save();
  } catch (err) {
    vscode.window.showWarningMessage(
      'Applied changes but failed to save: ' + (err && err.message ? err.message : String(err))
    );
    return false;
  }

  vscode.window.setStatusBarMessage(
    `Mermaid: saved ${path.basename(uri.fsPath || uri.path)}`,
    3000
  );
  return true;
}

async function saveBackToSource(targetPanel) {
  const panel = targetPanel || currentPanel || Array.from(allPanels)[0];
  if (!panel) {
    vscode.window.showWarningMessage('Open a Mermaid Visual Editor panel first.');
    return;
  }
  let code;
  try {
    code = await requestCode(panel);
  } catch (err) {
    vscode.window.showErrorMessage(
      'Failed to read diagram code: ' + (err && err.message ? err.message : String(err))
    );
    postSaveResult(panel, false);
    return;
  }

  const src = panelSource.get(panel);
  const ok = src
    ? await rewriteSourceFile(src, code)
    : await saveAsNewFile(panel, code);
  postSaveResult(panel, ok);
}

// ---------------------------------------------------------------------------
// Extension entry point
// ---------------------------------------------------------------------------

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('mermaidVisualEditor.open', () => {
      createPanel(context);
    }),
    // Bound to Ctrl/Cmd+S only; hidden from the command palette (package.json).
    vscode.commands.registerCommand('mermaidVisualEditor.saveBackToSource', () => saveBackToSource()),
    vscode.window.registerCustomEditorProvider(
      MMD_EDITOR_VIEW_TYPE,
      new MermaidFileEditorProvider(context),
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
