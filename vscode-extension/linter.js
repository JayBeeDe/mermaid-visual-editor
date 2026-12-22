// Checks Mermaid code in the extension itself, for files open in the text
// editor without their diagram. It runs the Mermaid build and the error
// description of media/mermaid-editor.html, so both report the same problems.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let page = null; // the page's functions, loaded at the first check

function between(html, start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from + start.length);
  if (from === -1 || to === -1) throw new Error('mermaid-editor.html: no ' + start.trim());
  return html.slice(from + start.length, to);
}

function load() {
  const html = fs.readFileSync(path.join(__dirname, 'media', 'mermaid-editor.html'), 'utf8');
  const noop = () => {};
  // What Mermaid needs of a browser to parse. Without a createHTMLDocument its
  // HTML sanitizer returns text as is, which is fine: nothing is displayed.
  const window = {
    console: { log: noop, info: noop, debug: noop, warn: noop, error: noop, trace: noop },
    setTimeout, clearTimeout, queueMicrotask, structuredClone, performance,
    URL, TextEncoder, TextDecoder, btoa, atob,
    addEventListener: noop,
    removeEventListener: noop,
    Element: class {},
    document: {
      nodeType: 9,
      implementation: {},
      createElement: () => ({}),
      querySelectorAll: () => [],
      addEventListener: noop,
    },
  };
  window.window = window;
  window.self = window;
  vm.createContext(window);
  vm.runInContext(between(html, '\n<script>\n', '\n</script>'), window);
  vm.runInContext(between(html, '// <syntax-errors>\n', '// </syntax-errors>'), window);
  window.mermaid.initialize({ startOnLoad: false, securityLevel: 'loose' });
  return window;
}

// The problem in `code`, as { line, message, detail }, or null.
async function lint(code) {
  if (!page) page = load();
  try {
    await page.mermaid.parse(code);
    return null;
  } catch (err) {
    // Something of the browser is missing here: not an error in the code.
    if (err && (err.name === 'TypeError' || err.name === 'ReferenceError')) return null;
    return page.describeSyntaxError(err, code);
  }
}

module.exports = { lint };
