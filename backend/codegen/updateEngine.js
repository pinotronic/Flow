const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function findUpwards(startDir, fileName, stopDir) {
  let current = path.resolve(startDir);
  const stop = stopDir ? path.resolve(stopDir) : null;

  while (true) {
    const candidate = path.join(current, fileName);
    if (fs.existsSync(candidate)) return candidate;
    if (stop && current === stop) return null;

    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function findUpwardsByExtension(startDir, extension, stopDir) {
  let current = path.resolve(startDir);
  const stop = stopDir ? path.resolve(stopDir) : null;

  while (true) {
    try {
      const entries = fs.readdirSync(current, { withFileTypes: true });
      const match = entries.find(e => e.isFile() && e.name.toLowerCase().endsWith(extension.toLowerCase()));
      if (match) return path.join(current, match.name);
    } catch {}

    if (stop && current === stop) return null;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function runCommand(command, cwd, timeout = 120000) {
  return new Promise((resolve) => {
    exec(command, { cwd, timeout, windowsHide: true }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error && Number.isInteger(error.code) ? error.code : (error ? 1 : 0),
        errorCode: error && typeof error.code === 'string' ? error.code : '',
        errorMessage: error && error.message ? error.message : '',
        stdout: stdout || '',
        stderr: stderr || ''
      });
    });
  });
}

function missingToolResult(command, toolName) {
  const message = `Herramienta no encontrada: ${toolName}. Instalala y asegurate de que este disponible en PATH.`;
  return {
    ok: false,
    skipped: false,
    command,
    exitCode: 127,
    stdout: '',
    stderr: message,
    output: message,
    errors: []
  };
}

function isMissingCommand(result, toolName) {
  const out = `${result.stderr || ''}\n${result.stdout || ''}`.toLowerCase();
  const tool = String(toolName || '').toLowerCase();
  return (
    result.errorCode === 'ENOENT' ||
    out.includes('is not recognized as an internal or external command') ||
    out.includes('no se reconoce como un comando interno o externo') ||
    out.includes('command not found') ||
    out.includes(`'${tool}' is not recognized`) ||
    out.includes(`"${tool}" no se reconoce`)
  );
}

function parseValidationErrors(output, targetFile) {
  const lines = [];
  const normalizedTarget = targetFile.replace(/\\/g, '/');

  const rustPattern = /-->\s+([^:\n]+):(\d+):(\d+)/g;
  let match;
  while ((match = rustPattern.exec(output)) !== null) {
    const file = match[1].replace(/\\/g, '/');
    const line = Number(match[2]);
    const column = Number(match[3]);
    if (!file.endsWith(path.basename(normalizedTarget))) continue;
    lines.push({ line, column, message: 'Rust compile error' });
  }

  const tsPattern = /([^\s(]+)\((\d+),(\d+)\):\s+error\s+TS\d+\s*:\s*([^\n]+)/g;
  while ((match = tsPattern.exec(output)) !== null) {
    const file = match[1].replace(/\\/g, '/');
    const line = Number(match[2]);
    const column = Number(match[3]);
    const message = (match[4] || 'TypeScript error').trim();
    if (!file.endsWith(path.basename(normalizedTarget))) continue;
    lines.push({ line, column, message });
  }

  const csPattern = /([^\s(]+)\((\d+),(\d+)\):\s+error\s+CS\d+\s*:\s*([^\n]+)/g;
  while ((match = csPattern.exec(output)) !== null) {
    const file = match[1].replace(/\\/g, '/');
    const line = Number(match[2]);
    const column = Number(match[3]);
    const message = (match[4] || 'C# compile error').trim();
    if (!file.endsWith(path.basename(normalizedTarget))) continue;
    lines.push({ line, column, message });
  }

  return lines;
}

async function runValidation(targetFilePath, projectRoot) {
  const ext = path.extname(targetFilePath).toLowerCase();
  const fileDir = path.dirname(targetFilePath);

  if (ext === '.rs') {
    const manifest = findUpwards(fileDir, 'Cargo.toml', projectRoot) || findUpwards(projectRoot, 'Cargo.toml');
    if (!manifest) return { ok: true, skipped: true, reason: 'Cargo.toml not found' };

    const result = await runCommand(`cargo check --manifest-path "${manifest}"`, projectRoot || path.dirname(manifest));
    if (isMissingCommand(result, 'cargo')) {
      return missingToolResult('cargo check', 'cargo');
    }
    if (result.ok) {
      return {
        ok: true,
        skipped: false,
        command: 'cargo check',
        exitCode: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
        output: `${result.stdout}\n${result.stderr}`.trim()
      };
    }

    const output = `${result.stdout}\n${result.stderr}`;
    return {
      ok: false,
      skipped: false,
      command: 'cargo check',
      exitCode: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
      output,
      errors: parseValidationErrors(output, targetFilePath)
    };
  }

  if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx') {
    const tsconfig = findUpwards(fileDir, 'tsconfig.json', projectRoot) || findUpwards(projectRoot, 'tsconfig.json');
    if (!tsconfig) return { ok: true, skipped: true, reason: 'tsconfig.json not found' };

    const result = await runCommand(`npx tsc --noEmit -p "${tsconfig}"`, projectRoot || path.dirname(tsconfig));
    if (isMissingCommand(result, 'npx') || isMissingCommand(result, 'tsc')) {
      return missingToolResult('tsc --noEmit', 'npx/tsc');
    }
    if (result.ok) {
      return {
        ok: true,
        skipped: false,
        command: 'tsc --noEmit',
        exitCode: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
        output: `${result.stdout}\n${result.stderr}`.trim()
      };
    }

    const output = `${result.stdout}\n${result.stderr}`;
    return {
      ok: false,
      skipped: false,
      command: 'tsc --noEmit',
      exitCode: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
      output,
      errors: parseValidationErrors(output, targetFilePath)
    };
  }

  if (ext === '.cs') {
    const sln = findUpwardsByExtension(fileDir, '.sln', projectRoot);
    const csproj = findUpwardsByExtension(fileDir, '.csproj', projectRoot);
    const target = sln || csproj;

    if (!target) return { ok: true, skipped: true, reason: 'No .sln/.csproj found' };

    const result = await runCommand(`dotnet build "${target}" -nologo`, projectRoot || path.dirname(target));
    if (isMissingCommand(result, 'dotnet')) {
      return missingToolResult('dotnet build', 'dotnet');
    }
    if (result.ok) {
      return {
        ok: true,
        skipped: false,
        command: 'dotnet build',
        exitCode: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
        output: `${result.stdout}\n${result.stderr}`.trim()
      };
    }

    const output = `${result.stdout}\n${result.stderr}`;
    return {
      ok: false,
      skipped: false,
      command: 'dotnet build',
      exitCode: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
      output,
      errors: parseValidationErrors(output, targetFilePath)
    };
  }

  if (ext === '.py') {
    const result = await runCommand(`python -m py_compile "${targetFilePath}"`, projectRoot || fileDir);
    if (isMissingCommand(result, 'python')) {
      return missingToolResult('python -m py_compile', 'python');
    }
    if (result.ok) {
      return {
        ok: true,
        skipped: false,
        command: 'python -m py_compile',
        exitCode: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
        output: `${result.stdout}\n${result.stderr}`.trim()
      };
    }

    const output = `${result.stdout}\n${result.stderr}`;
    return {
      ok: false,
      skipped: false,
      command: 'python -m py_compile',
      exitCode: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
      output,
      errors: []
    };
  }

  if (ext === '.php' || ext === '.inc' || ext === '.phtml') {
    const result = await runCommand(`php -l "${targetFilePath}"`, projectRoot || fileDir);
    if (isMissingCommand(result, 'php')) {
      return missingToolResult('php -l', 'php');
    }
    if (result.ok) {
      return {
        ok: true,
        skipped: false,
        command: 'php -l',
        exitCode: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
        output: `${result.stdout}\n${result.stderr}`.trim()
      };
    }

    const output = `${result.stdout}\n${result.stderr}`;
    return {
      ok: false,
      skipped: false,
      command: 'php -l',
      exitCode: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
      output,
      errors: []
    };
  }

  return { ok: true, skipped: true, reason: `No validator configured for ${ext || 'unknown extension'}` };
}

function createBackup(targetFilePath) {
  const backupsRoot = path.join(path.dirname(targetFilePath), '.mapper_backups');
  ensureDir(backupsRoot);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFileName = `${path.basename(targetFilePath)}.${stamp}.bak`;
  const backupPath = path.join(backupsRoot, backupFileName);
  fs.copyFileSync(targetFilePath, backupPath);
  return backupPath;
}

function findLatestBackup(targetFilePath) {
  const backupsRoot = path.join(path.dirname(targetFilePath), '.mapper_backups');
  if (!fs.existsSync(backupsRoot)) return null;

  const prefix = `${path.basename(targetFilePath)}.`;
  const candidates = fs
    .readdirSync(backupsRoot)
    .filter(name => name.startsWith(prefix) && name.endsWith('.bak'))
    .map(name => path.join(backupsRoot, name));

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aStat = fs.statSync(a);
    const bStat = fs.statSync(b);
    return bStat.mtimeMs - aStat.mtimeMs;
  });

  return candidates[0];
}

function restoreLatestBackup(targetFilePath) {
  const latest = findLatestBackup(targetFilePath);
  if (!latest) {
    return { ok: false, reason: 'No backup file found in .mapper_backups' };
  }

  fs.copyFileSync(latest, targetFilePath);
  return { ok: true, backupPath: latest };
}

function appendLocalHistory(projectRoot, targetFilePath, beforeContent, afterContent, metadata = {}) {
  const historyDir = path.join(projectRoot, '.codeviz-history');
  ensureDir(historyDir);

  const safeName = targetFilePath.replace(/[:\\/]/g, '__');
  const historyPath = path.join(historyDir, `${safeName}.json`);

  let events = [];
  if (fs.existsSync(historyPath)) {
    try {
      events = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
      if (!Array.isArray(events)) events = [];
    } catch {
      events = [];
    }
  }

  events.push({
    timestamp: new Date().toISOString(),
    file: targetFilePath,
    beforeContent,
    afterContent,
    metadata
  });

  if (events.length > 50) {
    events = events.slice(events.length - 50);
  }

  fs.writeFileSync(historyPath, JSON.stringify(events, null, 2), 'utf8');
  return historyPath;
}

async function tryAutoCommit(projectRoot, targetFilePath, message) {
  const root = path.resolve(projectRoot || path.dirname(targetFilePath));
  const relPath = path.relative(root, targetFilePath);

  const repoCheck = await runCommand('git rev-parse --is-inside-work-tree', root, 30000);
  if (!repoCheck.ok) {
    return { committed: false, reason: 'Not a git repository' };
  }

  const addResult = await runCommand(`git add "${relPath}"`, root, 30000);
  if (!addResult.ok) {
    return { committed: false, reason: addResult.stderr || 'git add failed' };
  }

  const commitResult = await runCommand(`git commit -m "${(message || 'chore: update file from code graph').replace(/"/g, '\\"')}"`, root, 30000);
  if (!commitResult.ok) {
    return {
      committed: false,
      reason: commitResult.stderr || commitResult.stdout || 'git commit failed'
    };
  }

  return { committed: true, output: commitResult.stdout };
}

async function rollbackWithGitCheckout(projectRoot, targetFilePath) {
  const root = path.resolve(projectRoot || path.dirname(targetFilePath));
  const relPath = path.relative(root, targetFilePath);

  const repoCheck = await runCommand('git rev-parse --is-inside-work-tree', root, 30000);
  if (!repoCheck.ok) {
    return { ok: false, reason: 'Not a git repository' };
  }

  const trackedCheck = await runCommand(`git ls-files --error-unmatch "${relPath}"`, root, 30000);
  if (!trackedCheck.ok) {
    return { ok: false, reason: 'File not tracked in git' };
  }

  const checkoutResult = await runCommand(`git checkout -- "${relPath}"`, root, 30000);
  if (!checkoutResult.ok) {
    return { ok: false, reason: checkoutResult.stderr || checkoutResult.stdout || 'git checkout failed' };
  }

  return { ok: true, reason: 'Rolled back with git checkout' };
}

module.exports = {
  appendLocalHistory,
  createBackup,
  restoreLatestBackup,
  runValidation,
  tryAutoCommit,
  rollbackWithGitCheckout
};
