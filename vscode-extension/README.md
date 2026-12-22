<!-- markdownlint-disable MD033 MD041 -->
<img src="https://raw.githubusercontent.com/NextGenPowerToys/mermaid-visual-editor/main/vscode-extension/media/icon.png" align="right" width="128" alt="Mermaid NG icon" />

# Mermaid NG — Visual Editor for VSCode

> **WYSIWYG, drag-and-drop visual editor for AI-friendly Mermaid diagrams** — *what you see is what you get*. For software architects and developers who design systems faster when they can *see* what they're building. Edits `.mmd` files in place, exports SVG/PNG, and **runs fully offline** — Mermaid 11.15.0 is bundled, no network calls, no telemetry.

A [NGPowerToys](https://github.com/NextGenPowerToys) extension.

**What's new in 2.5.0** — **One-click flow building, multi-line labels, and a real colour palette.** Hover any flowchart node to get a small green **"+"** button that opens a 4-shape picker (Process box / Rounded / Circle / Decision); pick a shape and a new connected node is appended in one click. **Multi-line labels everywhere** — the edit modal's name / label field is now a textarea (Enter inserts a line break, Cmd/Ctrl+Enter submits), and real newlines round-trip through the Mermaid source as the standard `\n` escape across node labels, edge labels, and subgraph titles. The **fill and border color** fields now show a curated default palette plus a **Recently used** grid that's seeded from the chart's existing `style` / `linkStyle` / `classDef` colours every time the modal opens. See [CHANGELOG.md](https://github.com/NextGenPowerToys/mermaid-visual-editor/blob/main/CHANGELOG.md).

[![Mermaid 11.15.0](https://img.shields.io/badge/Mermaid-11.15.0-FF3670?logo=mermaid&logoColor=white)](https://github.com/mermaid-js/mermaid)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

---

## See it in action

![Complex multi-cloud architecture diagram loaded for visual editing](https://raw.githubusercontent.com/NextGenPowerToys/mermaid-visual-editor/main/vscode-extension/media/screenshots/06-architecture.png)

![Drag-and-drop a shape — Drop to add target appears, source updates in real time](https://raw.githubusercontent.com/NextGenPowerToys/mermaid-visual-editor/main/vscode-extension/media/screenshots/02-drag-to-add.png)

![12+ diagram families in the type dropdown](https://raw.githubusercontent.com/NextGenPowerToys/mermaid-visual-editor/main/vscode-extension/media/screenshots/01-diagram-types.png)

![Edit-entity modal with attributes, colours, borders, and a clear Delete action](https://raw.githubusercontent.com/NextGenPowerToys/mermaid-visual-editor/main/vscode-extension/media/screenshots/07-er-editor.png)

## Why Mermaid NG?

Mermaid is the lingua franca for diagrams in modern engineering and AI workflows: it's text, so LLMs love it, Git diffs cleanly, and it renders everywhere — GitHub, GitLab, Notion, Obsidian, MkDocs, your own static site. But **writing the text by hand is slow** and **reading someone else's complex diagram is painful**.

Mermaid NG closes the loop:

- **For architects**: drag shapes from a palette, draw connections by dragging between nodes, double-click anything to edit. The Mermaid source updates in real time, so the diagram you draw is the diagram you commit.
- **For developers**: open an `.mmd` file and edit it visually without leaving VSCode. The file stays plain Mermaid text, so it diffs cleanly in Git.
- **For AI workflows**: Mermaid is text — paste an LLM's output, edit it visually, paste back. No format conversion, no PNG round trips, no losing fidelity.

All in a webview, fully offline, with no telemetry.

## Features

- 👁️ **WYSIWYG** — every canvas action updates the Mermaid source in real time, and every keystroke in the text editor re-renders the canvas. The canvas *is* the source.
- 🌐 **Fully offline · no telemetry** — Mermaid 11.15.0 inlined. The extension makes zero network requests at runtime. Works on air-gapped machines.
- 🖱️ **Drag-and-drop palette** — process boxes, decisions, subroutines, databases, hexagons, edges, subgraphs, swimlanes, sequence actors, ER entities, class members, state transitions…
- 🪝 **Drag between nodes to connect** — the editor figures out the right edge syntax for the current diagram family (flowchart `-->`, class `<|--`, ER `||--o{`, state `-->`).
- ✏️ **Double-click to edit** — labels, styles, colors, members, edge types, arrowheads, cardinalities.
- 🗑️ **Click `Delete` (in the modal) or hover + press `Delete`/`Backspace`** to remove nodes and edges.
- ↶ **Full undo / redo** for every visual mutation (`Cmd/Ctrl+Z`, `Cmd+Shift+Z` / `Ctrl+Y`) — debounced typing.
- 💾 **Save in place** — `Cmd/Ctrl+S` or the toolbar's Save icon writes the diagram back to its `.mmd` file. New diagrams are untitled files: VSCode asks where to save them. Unsaved changes show the usual dot, and VSCode asks before closing.
- 🖼️ **SVG / PNG export** — native Save dialog, default filenames derived from the file name and the diagram `title:`.
- 🤝 **AI-friendly** — the canvas IS Mermaid text. Drop in any LLM's diagram code, refine it visually, paste it back.

## Quick start

1. Install the extension from the marketplace, or `code --install-extension mermaid-visual-editor-2.5.0.vsix`.
2. **Double-click any `.mmd` or `.mermaid` file** — it opens in the visual editor by default.
3. Or, **command palette → Mermaid NG: Open Visual Editor** for a scratch panel.
4. Draw your diagram. Hit `Cmd/Ctrl+S` to save.

## Command

| Command | Description |
| --- | --- |
| `Mermaid NG: Open Visual Editor` | Opens the visual editor in a new scratch panel. |

## Open a file

`.mmd` and `.mermaid` files, each holding a single diagram, open in the visual editor by default. To see the raw text instead, right-click the tab → **Reopen Editor With…** → **Text Editor**. Other files, Markdown included, are not supported.

## Editing — gestures and shortcuts

| Action | How |
| --- | --- |
| Add a shape | Drag from the palette in the canvas top bar onto the canvas or onto a subgraph. |
| Connect two nodes | Drag from one node onto another. |
| Edit label / style / members | Double-click the node, edge, or subgraph. |
| Delete a node or edge | Hover + press `Delete` / `Backspace`, **or** double-click → red **Delete** button in the modal. |
| Undo / Redo | `Cmd/Ctrl+Z` / `Cmd+Shift+Z` / `Ctrl+Y`, or the toolbar `↶ ↷` buttons. |
| Pan / Zoom | Mouse wheel zoom (trackpad pinch supported), `-` / `+` buttons (10% steps), editable zoom percentage (20% to 400%), pan tool button or `Space`+drag, `Fit` / `Center` toolbar buttons. |
| Save back to source | `Cmd/Ctrl+S` or the toolbar's Save icon. |
| Export SVG / PNG | Toolbar **Save as PNG** / **Save as SVG** buttons. |
| Type the code directly | Click **Show code** (`</>`) in the toolbar to open the file in VSCode's own text editor, below the diagram. Both stay in sync and share the same undo history. |
| Find a syntax error | The canvas shows an error symbol: its **Show error in code** link opens the code with the faulty line selected. The line is also underlined, and the error is listed in VSCode's **Problems** tab, where a click opens the code at that line. Files opened in the **Text Editor** without the diagram are checked too. Mermaid reports one error at a time. |

## Save and Save As

Save with the toolbar's Save icon or `Cmd/Ctrl+S`:

- Panel opened from a file → overwrites that file.
- New diagram → VSCode asks where to save it, then the tab becomes that file.

## SVG / PNG export

The **Save as PNG** and **Save as SVG** icons in the canvas toolbar export the diagram via VSCode's native save dialog. Default filenames combine the source file's basename with the diagram title (e.g. `login-Auth-Flow.svg`).

## Supported diagram families

Flowcharts (`flowchart` / `graph`), sequence, class, state, entity-relationship, gantt, pie, user journey, mindmap, gitgraph, timeline, quadrant.

## Install from source

```sh
cd vscode-extension
npm i -g @vscode/vsce
vsce package --allow-missing-repository
code --install-extension mermaid-visual-editor-2.3.0.vsix
```

Or, to run a development host: open this `vscode-extension/` folder in VSCode and press `F5`.

## License

This extension's source code is licensed under the MIT License — see [LICENSE](LICENSE).

## Third-party

This extension bundles [Mermaid](https://github.com/mermaid-js/mermaid) (v11.15.0), © 2014–2022 Knut Sveidqvist, also under the MIT License. Full text in [THIRD-PARTY-LICENSES](THIRD-PARTY-LICENSES); a copy is also embedded as an HTML comment inside [media/mermaid-editor.html](media/mermaid-editor.html) so the editor file remains compliant when distributed standalone.
