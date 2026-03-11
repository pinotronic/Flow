const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyNumber } = require('./traceTarget');

function emitTrace(line, vars, message) {
  const payload = {
    file: 'backend/tests/traceTarget.js',
    line,
    vars,
    message
  };
  console.log(`CODEVIZ_TRACE:${JSON.stringify(payload)}`);
}

test('demo trace emits runtime steps for Code Visualizer', () => {
  emitTrace(2, { value: -3 }, 'entrada');
  const resultA = classifyNumber(-3);
  emitTrace(6, { value: -3 }, 'rama negativa');
  assert.equal(resultA, 'negative');

  emitTrace(10, { value: 0 }, 'rama cero');
  const resultB = classifyNumber(0);
  emitTrace(11, { result: resultB }, 'retorno cero');
  assert.equal(resultB, 'zero');

  emitTrace(14, { value: 7 }, 'rama positiva');
  const resultC = classifyNumber(7);
  emitTrace(14, { result: resultC }, 'retorno positivo');
  assert.equal(resultC, 'positive');
});
