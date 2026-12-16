const assert = require('node:assert/strict');
const { test } = require('node:test');
const parser = import('../src/services/idLabelParser.js');

test('label scanner extracts the part number and nine-digit ID from the sample', async () => {
  const { parseIdLabel } = await parser;
  const result = parseIdLabel('825 016        825 016                       000209330                    0001030952  963848    015234N;A                 R02P24A01C001');
  assert.deepEqual(result, { partNumber: '825 016', id: '000209330' });
});

test('unrecognized label data returns empty fields for manual entry', async () => {
  const { parseIdLabel } = await parser;
  assert.deepEqual(parseIdLabel('label without expected codes'), { partNumber: '', id: '' });
});
