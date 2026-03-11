const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { runValidation } = require('../codegen/updateEngine');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codeviz-validation-'));
}

test('runValidation valida archivos PHP o reporta herramienta faltante claramente', async () => {
  const tempDir = makeTempDir();
  const phpFile = path.join(tempDir, 'sample.php');

  try {
    fs.writeFileSync(phpFile, '<?php\nfunction hola() { return 1; }\n', 'utf8');
    const result = await runValidation(phpFile, tempDir);

    assert.equal(result.command, 'php -l');

    if (result.ok) {
      assert.equal(result.skipped, false);
    } else {
      assert.match(result.output || '', /Herramienta no encontrada|Parse error|Fatal error|error/i);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('runValidation trata .inc como PHP', async () => {
  const tempDir = makeTempDir();
  const incFile = path.join(tempDir, 'legacy.inc');

  try {
    fs.writeFileSync(incFile, '<?php\n$valor = 10;\n', 'utf8');
    const result = await runValidation(incFile, tempDir);

    assert.equal(result.command, 'php -l');

    if (result.ok) {
      assert.equal(result.skipped, false);
    } else {
      assert.match(result.output || '', /Herramienta no encontrada|Parse error|Fatal error|error/i);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
