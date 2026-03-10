const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('../utils/logger');

const CACHE_DIR = path.join(__dirname, '..', '..', '.cache');

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function hashKey(funcIR) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(funcIR))
    .digest('hex')
    .substring(0, 16);
}

function get(funcIR) {
  ensureCacheDir();
  const key = hashKey(funcIR);
  const file = path.join(CACHE_DIR, `${key}.json`);
  if (fs.existsSync(file)) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      logger.debug(`Cache HIT: ${key}`);
      return data;
    } catch (e) {
      logger.warn(`Cache corrupted for key ${key}, ignoring`);
    }
  }
  return null;
}

function set(funcIR, result) {
  ensureCacheDir();
  const key = hashKey(funcIR);
  const file = path.join(CACHE_DIR, `${key}.json`);
  try {
    fs.writeFileSync(file, JSON.stringify(result, null, 2));
    logger.debug(`Cache SET: ${key}`);
  } catch (e) {
    logger.warn(`Cache write error: ${e.message}`);
  }
}

function clear() {
  if (fs.existsSync(CACHE_DIR)) {
    const files = fs.readdirSync(CACHE_DIR);
    for (const f of files) fs.unlinkSync(path.join(CACHE_DIR, f));
    logger.ok(`Cache cleared (${files.length} entries)`);
  }
}

module.exports = { get, set, clear };
