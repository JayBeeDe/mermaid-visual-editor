const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { lint } = require('./linter');

// panel -> { panel, document, pageCode, pending, queue, history }
const editors = new Map();
let diagnostics = null; // Mermaid's errors, shown in the Problems tab and the text editor

// ---------------------------------------------------------------------------
// Mermaid bundle + HTML generation
// ---------------------------------------------------------------------------

function readEditorHtml(context) {
  const htmlPath = path.join(context.extensionPath, 'media', 'mermaid-editor.html');
  return fs.readFileSync(htmlPath, 'utf8');
}

// `initialCode` null keeps the bundled starter diagram.
function buildEditorHtml(context, initialCode) {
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

  // "<" is escaped so that code holding "</script>" cannot end the script.
  const initialCodeJson = JSON.stringify(initialCode || null).replace(/</g, '\\u003c');
  // Downloads via `<a href=blob: download>` are blocked inside VSCode
  // webviews, so the bridge intercepts the SVG/PNG buttons and ships the
  // bytes to the extension host, which then opens a native Save dialog.
  const bridge =
    '<script>\n' +
    '(function () {\n' +
    '  if (typeof acquireVsCodeApi === "undefined") return;\n' +
    '  var vscode = acquireVsCodeApi();\n' +
    '  var initialCode = ' + initialCodeJson + ';\n' +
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
    '  // Inject a "Save" button into the canvas toolbar.\n' +
    '  function insertSaveButton() {\n' +
    '    if (document.getElementById("vsx-save-btn")) return;\n' +
    '    var nextBtn = document.getElementById("download-png-btn");\n' +
    '    if (!nextBtn || !nextBtn.parentElement) { setTimeout(insertSaveButton, 100); return; }\n' +
    '    var btn = document.createElement("button");\n' +
    '    btn.id = "vsx-save-btn";\n' +
    '    btn.className = "icon-btn";\n' +
    '    btn.title = "Save  (⌘S / Ctrl+S)";\n' +
    '    setSaveIcon(btn, "save");\n' +
    '    btn.setAttribute("aria-label", "Save");\n' +
    '    btn.addEventListener("click", function () {\n' +
    '      vscode.postMessage({ type: "save", code: getCodeEl().value });\n' +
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
    '  // Cmd/Ctrl+S goes through the page, so that a diagram not written to its\n' +
    '  // document yet (the starter of an empty file) is saved too.\n' +
    '  function installSaveShortcut() {\n' +
    '    window.addEventListener("keydown", function (e) {\n' +
    '      var mod = e.metaKey || e.ctrlKey;\n' +
    '      if (mod && !e.shiftKey && !e.altKey && (e.key === "s" || e.key === "S")) {\n' +
    '        e.preventDefault(); e.stopPropagation();\n' +
    '        vscode.postMessage({ type: "save", code: getCodeEl().value });\n' +
    '      }\n' +
    '    }, true);\n' +
    '  }\n' +
    '\n' +
    '  // The page sets its code from many places, so watch the property itself and\n' +
    '  // send each new value, once per burst, to be written to the document.\n' +
    '  var lastCode = null;\n' +
    '  var codeTimer = 0;\n' +
    '  function sendCode() {\n' +
    '    codeTimer = 0;\n' +
    '    var code = getCodeEl().value;\n' +
    '    if (code === lastCode) return;\n' +
    '    lastCode = code;\n' +
    '    vscode.postMessage({ type: "edit", code: code });\n' +
    '  }\n' +
    '  function watchCode() {\n' +
    '    var el = getCodeEl();\n' +
    '    var native = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");\n' +
    '    lastCode = el.value;\n' +
    '    Object.defineProperty(el, "value", {\n' +
    '      configurable: true,\n' +
    '      get: function () { return native.get.call(el); },\n' +
    '      set: function (v) {\n' +
    '        native.set.call(el, v);\n' +
    '        if (!codeTimer) codeTimer = setTimeout(sendCode, 0);\n' +
    '      }\n' +
    '    });\n' +
    '  }\n' +
    '\n' +
    '  // The page reports after each render whether Mermaid accepted the code.\n' +
    '  function sendProblem() {\n' +
    '    vscode.postMessage({ type: "syntax", problem: window.__vsxSyntaxProblem || null });\n' +
    '  }\n' +
    '  window.addEventListener("vsx-syntax", sendProblem);\n' +
    '  if (window.__vsxSyntaxProblem) sendProblem();\n' +
    '\n' +
    '  document.getElementById("syntax-error-link").addEventListener("click", function () {\n' +
    '    var problem = window.__vsxSyntaxProblem;\n' +
    '    window.__vsxRefitOnResize();\n' +
    '    vscode.postMessage({ type: "showProblem", code: getCodeEl().value, hasLine: !!(problem && problem.line) });\n' +
    '  });\n' +
    '\n' +
    '  // Undo and redo are those of the document, shared with its text editor.\n' +
    '  window.__vsxHistory = function (action) {\n' +
    '    if (codeTimer) { clearTimeout(codeTimer); sendCode(); }\n' +
    '    vscode.postMessage({ type: action });\n' +
    '  };\n' +
    '\n' +
    '  document.getElementById("show-code-btn").addEventListener("click", function () {\n' +
    '    window.__vsxRefitOnResize();\n' +
    '    vscode.postMessage({ type: "showCode", code: getCodeEl().value });\n' +
    '  });\n' +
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
    '      lastCode = msg.code;\n' +
    '      el.value = msg.code;\n' +
    '      if (detectTypeKey(msg.code) !== previousType) window.__vsxSyncTypeFromCode();\n' +
    '      fire(el);\n' +
    '    } else if (msg.type === "refitOnResize") {\n' +
    '      window.__vsxRefitOnResize();\n' +
    '    } else if (msg.type === "history") {\n' +
    '      document.getElementById("undo-btn").disabled = !msg.undo;\n' +
    '      document.getElementById("redo-btn").disabled = !msg.redo;\n' +
    '    } else if (msg.type === "confirmResult") {\n' +
    '      var resolveConfirm = pendingConfirms[msg.requestId];\n' +
    '      delete pendingConfirms[msg.requestId];\n' +
    '      if (resolveConfirm) resolveConfirm(!!msg.ok);\n' +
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
    '    watchCode();\n' +
    '    vscode.postMessage({ type: "ready" });\n' +
    '  }\n' +
    '  if (document.readyState === "complete") {\n' +
    '    onReady();\n' +
    '  } else {\n' +
    '    window.addEventListener("load", onReady);\n' +
    '  }\n' +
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

// Wire the editor webview of a document into the panel VS Code gives us. The
// document holds the diagram: edits on the canvas are written to it, and its
// changes (text editor, undo, other tools) are drawn on the canvas.
function setupPanel(context, panel, document) {
  const text = document.getText();
  const editor = {
    panel,
    document,
    pageCode: normalizeCode(text),
    pending: 0,
    queue: Promise.resolve(),
    history: { first: text, latest: text, undo: false, redo: false },
  };
  editors.set(panel, editor);
  panel.onDidDispose(() => {
    editors.delete(panel);
    checkTexts();
  });
  panel.onDidChangeViewState(() => keepTabWithProblem(editor));

  panel.webview.onDidReceiveMessage(async (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') {
      sendCodeToPage(editor);
      sendHistory(editor);
    } else if (msg.type === 'edit') {
      await writeCode(editor, String(msg.code));
    } else if (msg.type === 'syntax') {
      await editor.queue;
      showProblem(document, msg.problem);
      keepTabWithProblem(editor);
    } else if (msg.type === 'showProblem') {
      await writeCode(editor, String(msg.code));
      const [problem] = diagnostics.get(document.uri) || [];
      await showCode(editor, msg.hasLine && problem ? problem.range : undefined);
    } else if (msg.type === 'undo' || msg.type === 'redo') {
      await editor.queue;
      await vscode.commands.executeCommand(msg.type);
    } else if (msg.type === 'save') {
      await writeCode(editor, String(msg.code));
      // The command rather than document.save(): for a new diagram it also
      // replaces the untitled tab with the saved file's.
      await vscode.commands.executeCommand('workbench.action.files.save');
      postSaveResult(panel, !document.isDirty);
    } else if (msg.type === 'showCode') {
      await writeCode(editor, String(msg.code));
      await showCode(editor);
    } else if (msg.type === 'saveFile') {
      await handleSaveFile(msg, document);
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

  // An empty file opens on the bundled starter diagram, which is written to
  // the document at the first edit or save.
  panel.webview.html = buildEditorHtml(context, editor.pageCode.trim() ? editor.pageCode : null);
}

// ---------------------------------------------------------------------------
// Canvas <-> document
// ---------------------------------------------------------------------------

// The page works with "\n" line ends and without the final line breaks.
function normalizeCode(text) {
  return text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
}

function sendCodeToPage(editor) {
  const code = normalizeCode(editor.document.getText());
  if (code === editor.pageCode) return;
  editor.pageCode = code;
  editor.panel.webview.postMessage({ type: 'setCode', code });
}

function sendHistory(editor) {
  const { undo, redo } = editor.history;
  editor.panel.webview.postMessage({ type: 'history', undo, redo });
}

function writeCode(editor, code) {
  editor.pageCode = normalizeCode(code);
  const wanted = editor.pageCode;
  editor.pending++;
  editor.queue = editor.queue.then(async () => {
    try {
      const change = smallestChange(editor.document.getText(), wanted);
      if (change) {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(editor.document.uri, change.range, change.text);
        if (!(await vscode.workspace.applyEdit(edit))) {
          vscode.window.showErrorMessage('The diagram change could not be written to its file.');
        }
      }
    } finally {
      editor.pending--;
    }
    // Catch up with anything typed in the text editor meanwhile.
    if (!editor.pending) sendCodeToPage(editor);
  });
  return editor.queue;
}

// Replace only the part that differs, so the text editor keeps its cursor and
// scroll position. Returns null when there is nothing to change.
function smallestChange(documentText, code) {
  const before = documentText.replace(/\r\n?/g, '\n');
  if (normalizeCode(before) === code) return null;
  const after = code + (before ? /\n*$/.exec(before)[0] : '\n');
  const max = Math.min(before.length, after.length);
  let start = 0;
  while (start < max && before[start] === after[start]) start++;
  let end = 0;
  while (end < max - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  // Never cut a surrogate pair (emoji) in two.
  if (start && /[\ud800-\udbff]/.test(before[start - 1])) start--;
  if (end && /[\udc00-\udfff]/.test(before[before.length - end])) end--;
  const position = (offset) => {
    const lines = before.slice(0, offset).split('\n');
    return new vscode.Position(lines.length - 1, lines[lines.length - 1].length);
  };
  return {
    range: new vscode.Range(position(start), position(before.length - end)),
    text: after.slice(start, after.length - end),
  };
}

function onDocumentChange(event) {
  if (!event.contentChanges.length) return;
  if (event.document.languageId === 'mermaid') checkSoon();
  for (const editor of editors.values()) {
    if (editor.document !== event.document) continue;
    const text = event.document.getText();
    const h = editor.history;
    if (event.reason === vscode.TextDocumentChangeReason.Undo) {
      h.undo = text !== h.first;
      h.redo = true;
    } else if (event.reason === vscode.TextDocumentChangeReason.Redo) {
      h.undo = true;
      h.redo = text !== h.latest;
    } else {
      h.latest = text;
      h.undo = true;
      h.redo = false;
    }
    sendHistory(editor);
    if (!editor.pending) sendCodeToPage(editor);
  }
}

// Files open in the text editor without their diagram are checked here; the
// others by their diagram, which reports what it could not draw.
const checkedVersions = new Map(); // uri -> version of the text last checked
let checkTimer = null;

function checkSoon() {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(checkTexts, 250);
}

function hasDiagram(document) {
  return Array.from(editors.values()).some((e) => e.document === document);
}

function isShownAsText(document) {
  const uri = document.uri.toString();
  return vscode.window.tabGroups.all.some((g) => g.tabs.some((t) =>
    t.input instanceof vscode.TabInputText && t.input.uri.toString() === uri));
}

async function checkTexts() {
  for (const document of vscode.workspace.textDocuments) {
    if (document.languageId !== 'mermaid') continue;
    const uri = document.uri.toString();
    if (hasDiagram(document)) {
      checkedVersions.delete(uri);
    } else if (!isShownAsText(document)) {
      checkedVersions.delete(uri);
      diagnostics.delete(document.uri);
    } else if (checkedVersions.get(uri) !== document.version) {
      const { version } = document;
      checkedVersions.set(uri, version);
      const code = normalizeCode(document.getText());
      // An empty file is a diagram not started yet, not a mistake.
      const problem = code.trim() ? await lint(code) : null;
      const current = !document.isClosed && document.version === version;
      if (current && !hasDiagram(document) && isShownAsText(document)) {
        showProblem(document, problem);
      }
    }
  }
}

function forgetText(document) {
  checkedVersions.delete(document.uri.toString());
  if (!hasDiagram(document)) diagnostics.delete(document.uri);
}

// Mermaid stops at the first error, so a diagram has one problem at most.
function showProblem(document, problem) {
  if (!problem) {
    diagnostics.delete(document.uri);
    return;
  }
  const line = document.lineAt(Math.min(Math.max(problem.line || 1, 1), document.lineCount) - 1);
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(
      line.lineNumber, line.firstNonWhitespaceCharacterIndex,
      line.lineNumber, line.text.trimEnd().length),
    String(problem.message),
    vscode.DiagnosticSeverity.Error
  );
  diagnostic.source = 'Mermaid';
  diagnostics.set(document.uri, [diagnostic]);
}

const CODE_BELOW = { orientation: 1, groups: [{ size: 0.7 }, { size: 0.3 }] };

// A click in the Problems tab opens the text editor at the error, since the
// diagram editor is not available from there (see "when" in package.json). VS
// Code puts it over the diagram: move it to the code's group, or below.
let movingCode = false;

async function onTextEditorsShown(textEditors) {
  if (movingCode) return;
  for (const editor of editors.values()) {
    const { document, panel } = editor;
    const [problem] = diagnostics.get(document.uri) || [];
    const opened = problem && textEditors.find((t) =>
      t.document === document &&
      t.viewColumn === panel.viewColumn &&
      t.selection.start.isEqual(problem.range.start));
    if (!opened) continue;
    movingCode = true;
    try {
      const codeGroup = findCodeGroup(editor);
      const alone = vscode.window.tabGroups.all.length === 1;
      panel.webview.postMessage({ type: 'refitOnResize' });
      // The move commands act on the focused editor.
      await vscode.window.showTextDocument(document, {
        viewColumn: panel.viewColumn, preview: false, selection: problem.range,
      });
      if (codeGroup) {
        await vscode.commands.executeCommand('moveActiveEditor', {
          to: 'position', by: 'group', value: codeGroup.viewColumn,
        });
      } else {
        await vscode.commands.executeCommand('workbench.action.moveEditorToBelowGroup');
        if (alone) await vscode.commands.executeCommand('vscode.setEditorLayout', CODE_BELOW);
      }
      // Again, now that the text editor has its final size.
      const start = problem.range.start;
      const code = await vscode.window.showTextDocument(document, {
        preview: false, selection: new vscode.Range(start, start),
      });
      code.revealRange(problem.range, vscode.TextEditorRevealType.InCenter);
    } finally {
      movingCode = false;
    }
    return;
  }
}

// A diagram in a preview tab would be replaced by the text opened from the
// Problems tab: keep the tab of a diagram that has a problem.
function keepTabWithProblem(editor) {
  if (editor.panel.active && diagnostics.has(editor.document.uri)) {
    vscode.commands.executeCommand('workbench.action.keepEditor');
  }
}

// The group, other than the diagram's, whose tabs include the document's text.
function findCodeGroup({ document, panel }) {
  const uri = document.uri.toString();
  return vscode.window.tabGroups.all.find((g) =>
    g.viewColumn !== panel.viewColumn && g.tabs.some((t) =>
      t.input instanceof vscode.TabInputText && t.input.uri.toString() === uri));
}

// Open the document in VS Code's text editor, below the diagram, or go to the
// one already open. `selection`, when given, is selected and scrolled to.
async function showCode(editor, selection) {
  const { document } = editor;
  const open = findCodeGroup(editor);
  let viewColumn;
  if (open) {
    viewColumn = open.viewColumn;
  } else if (vscode.window.tabGroups.all.length === 1) {
    await vscode.commands.executeCommand('vscode.setEditorLayout', CODE_BELOW);
    viewColumn = vscode.ViewColumn.Two;
  } else {
    await vscode.commands.executeCommand('workbench.action.newGroupBelow');
    viewColumn = vscode.ViewColumn.Active;
  }
  const code = await vscode.window.showTextDocument(document, { viewColumn, preview: false, selection });
  if (selection) code.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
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
function composeBaseName(document, hint) {
  const t = sanitizeForFilename(hint || '');
  if (!document.isUntitled) {
    const file = path.basename(document.uri.fsPath);
    const base = sanitizeForFilename(path.basename(file, path.extname(file))) || 'diagram';
    return t ? `${base}-${t}` : base;
  }
  return t || 'diagram';
}

// Host-side handler for the bridge's `saveFile` message: SVG/PNG payloads
// from the webview are written to disk via a native Save dialog because
// programmatic `<a download>` of blob: URLs is blocked inside VSCode webviews.
async function handleSaveFile(msg, document) {
  const mimeType = typeof msg.mimeType === 'string' ? msg.mimeType : 'application/octet-stream';
  const ext =
    mimeType === 'image/svg+xml' ? 'svg'
    : mimeType === 'image/png'   ? 'png'
    : 'bin';
  const baseName = composeBaseName(document, String(msg.title || '').trim());
  const fileName = `${baseName}.${ext}`;

  // Default save location: same folder as the source file when we know it,
  // otherwise the first workspace folder, otherwise $HOME.
  let baseDir;
  if (!document.isUntitled) baseDir = vscode.Uri.joinPath(document.uri, '..');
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

// ---------------------------------------------------------------------------
// Custom editor: .mmd / .mermaid open in the visual editor on double-click
// ---------------------------------------------------------------------------

const MMD_EDITOR_VIEW_TYPE = 'mermaidVisualEditor.mmdEditor';

class MermaidFileEditorProvider {
  constructor(context) {
    this.context = context;
  }

  resolveCustomTextEditor(document, webviewPanel) {
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')],
    };
    setupPanel(this.context, webviewPanel, document);
  }
}

function postSaveResult(panel, ok) {
  try { panel.webview.postMessage({ type: 'saveResult', ok: !!ok }); } catch (_) { /* panel may be disposed */ }
}

// A new diagram is an untitled document: VS Code asks where to save it.
async function newDiagram() {
  const document = await vscode.workspace.openTextDocument({ language: 'mermaid', content: '' });
  // The diagram editor is not available while the Problems tab has the focus.
  await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  await vscode.commands.executeCommand('vscode.openWith', document.uri, MMD_EDITOR_VIEW_TYPE);
}

// ---------------------------------------------------------------------------
// Extension entry point
// ---------------------------------------------------------------------------

function activate(context) {
  diagnostics = vscode.languages.createDiagnosticCollection('mermaid');
  context.subscriptions.push(
    diagnostics,
    vscode.commands.registerCommand('mermaidVisualEditor.open', newDiagram),
    vscode.workspace.onDidChangeTextDocument(onDocumentChange),
    vscode.workspace.onDidOpenTextDocument(checkSoon), // also a change of language
    vscode.workspace.onDidCloseTextDocument(forgetText),
    vscode.window.tabGroups.onDidChangeTabs(checkSoon),
    vscode.window.onDidChangeVisibleTextEditors(onTextEditorsShown),
    // The cursor is placed on the error just after the text editor shows up.
    vscode.window.onDidChangeTextEditorSelection((e) => {
      const byUser = e.kind === vscode.TextEditorSelectionChangeKind.Mouse ||
        e.kind === vscode.TextEditorSelectionChangeKind.Keyboard;
      if (!byUser) onTextEditorsShown([e.textEditor]);
    }),
    vscode.window.registerCustomEditorProvider(
      MMD_EDITOR_VIEW_TYPE,
      new MermaidFileEditorProvider(context),
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );
  checkSoon(); // text editors restored with the window
}

function deactivate() {}

module.exports = { activate, deactivate };
