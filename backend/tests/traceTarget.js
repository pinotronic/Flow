function classifyNumber(value) {
  if (value == null) {
    return 'empty';
  }

  if (value < 0) {
    return 'negative';
  }

  if (value === 0) {
    return 'zero';
  }

  return 'positive';
}

module.exports = { classifyNumber };
