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

## Config

Edit config/config.json to change AI provider, model, or supported languages.
