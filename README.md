# Code Flow Visualizer

Sistema de observabilidad de código con análisis de IA.

## Setup

Quick start (Windows, one command):
`powershell -ExecutionPolicy Bypass -File .\run-app.ps1`

If you have PowerShell 7 installed, this also works:
`pwsh -ExecutionPolicy Bypass -File .\run-app.ps1`

Batch launcher (double-click or cmd.exe):
`run-app.bat`
1. Install dependencies:
   cd backend && npm install
   cd ../frontend && npm install

2. (Optional) Start Ollama with qwen2.5:4b:
   ollama run qwen2.5:4b

3. Start backend:
   cd backend && npm run dev

4. Start frontend:
   cd frontend && npm run dev

5. Open http://localhost:3000

## Usage

- Click "Open Project" and enter an absolute path to any JS/TS/Python/Rust/PHP project
- The system scans, parses, builds IR, optionally enriches with AI, and renders the flow graph
- Click any node to see the source code
- Search functions in the sidebar

## Reverse Editing and Sync

- The right panel is now a live editor (CodeMirror) instead of read-only text.
- Editor-to-graph sync is debounced by `500ms` via `POST /sync-code`.
- Save uses `POST /update-code` and supports:
   - LLM refiner mode (merge original code + graph JSON + change instructions)
   - Automatic shadow backup before overwrite (`.mapper_backups`)
   - Validation gate before persisting:
      - Rust: `cargo check`
      - TypeScript/JavaScript: `tsc --noEmit`
      - C#: `dotnet build`
      - Python: `python -m py_compile`
   - Local history (`.codeviz-history`) and optional auto-commit
- Validation errors are reflected in the graph by marking affected nodes in red.

## Pre-Commit Visual Validator

- Save flow now follows three acceptance steps:
   - Capture: frontend sends graph/code changes.
   - Generate: backend produces new code in a temporary `.temp` file.
   - Validate: backend validates generated code and only then persists to the original file.
- If validation fails, backend aborts the write, reports compiler output to UI, and preserves original code.
- UI additions:
   - Top status chip with `✓` (valid) or `✗` (validation error).
   - Collapsible validation terminal at the bottom showing compiler/linter output.
   - `Deshacer` button in editor panel that restores latest backup from `.mapper_backups` via `POST /rollback`.

## Structural Editing (Phase 2)

- Canvas structural events are tracked: `onNodesDelete`, `onEdgesDelete`, `onConnect`.
- Structural saves run a Dry Run first and show a diff preview modal before writing files.
- Orphaned (unreachable) nodes are ghosted/gray when links are removed.
- New connections are validated for potential cycles and simple type mismatches.
- Structural AI refactor uses `prompts/structural_refactor_prompt.md` and receives original code + updated graph + structural ops.

## Config

Edit config/config.json to change AI provider, model, or supported languages.
