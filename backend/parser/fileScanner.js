const fs = require('fs');
const path = require('path');
const config = require('../../config/config.json');
const logger = require('../utils/logger');

function scanProject(projectPath) {
  const files = [];
  const ignoreDirs = new Set(config.ignoreDirs);
  const allowedExts = new Set(config.languages.map(l => '.' + l).concat(['.tsx', '.jsx', '.inc', '.phtml']));

  function addFile(fullPath, rootPath) {
    const ext = path.extname(fullPath).toLowerCase();
    if (!allowedExts.has(ext)) return;

    const stat = fs.statSync(fullPath);
    if (stat.size > config.maxFileSize) {
      logger.warn(`Skipping large file: ${fullPath} (${stat.size} bytes)`);
      return;
    }

    files.push({
      path: fullPath,
      relativePath: path.relative(rootPath, fullPath),
      ext: ext === '.inc' || ext === '.phtml' ? 'php' : ext.slice(1),
      size: stat.size,
      mtimeMs: stat.mtimeMs
    });
  }

  let rootStat;
  try {
    rootStat = fs.statSync(projectPath);
  } catch (e) {
    logger.warn(`Path does not exist or cannot be accessed: ${projectPath}`);
    return files;
  }

  if (rootStat.isFile()) {
    addFile(projectPath, path.dirname(projectPath));
    logger.ok(`Scanned ${files.length} files in ${projectPath}`);
    return files;
  }

  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      logger.warn(`Cannot read dir: ${dir}`);
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!ignoreDirs.has(entry.name)) walk(fullPath);
      } else if (entry.isFile()) {
        addFile(fullPath, projectPath);
      }
    }
  }

  walk(projectPath);
  logger.ok(`Scanned ${files.length} files in ${projectPath}`);
  return files;
}

module.exports = { scanProject };
