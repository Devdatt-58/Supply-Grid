const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createUnitSchema, editCategorySchema, normalizeBarcode, skuSchema, toInventoryBaseQuantity } = require('@supplygrid/contracts');

test('unit contracts normalize labels, codes and conversion fractions exactly', () => {
  const unit = { name: '  Sealed  bottle ', code: ' ea.bottle ', description: '', dimension: 'count', numerator: '10', denominator: '5' };
  assert.deepEqual(createUnitSchema.parse(unit), {
    name: 'Sealed bottle', code: 'EA.BOTTLE', description: '', dimension: 'count', numerator: '2', denominator: '1',
  });
  for (const input of [
    { denominator: '3' }, { denominator: '1000000000001' }, { numerator: '1.5' },
    { numerator: '0' }, { numerator: 10 }, { code: 'ß' }, { name: 'invalid\0name' },
  ]) assert.equal(createUnitSchema.safeParse({ ...unit, ...input }).success, false);
  assert.equal(editCategorySchema.safeParse({ name: 'Staples', description: '', parentId: null, archived: false }).success, false);
});

test('inventory conversion enforces divisibility, input bounds and signed BIGINT range', () => {
  assert.equal(toInventoryBaseQuantity('1.25', '1000000', '1'), '1250000');
  assert.equal(toInventoryBaseQuantity('0.3', '10', '1', '12'), '36');
  assert.equal(toInventoryBaseQuantity('3', '2', '3'), '2');
  assert.equal(toInventoryBaseQuantity('9223372036854775807', '1', '1'), '9223372036854775807');
  for (const args of [
    ['9223372036854775808', '1', '1'], ['9223372036854775807', '1', '1', '2'],
    ['1', '2', '3'], ['0', '1', '1'], ['1e3', '1', '1'], ['1.0000000001', '1', '1'],
    ['1', '1', '0'], ['1', '1000000000001', '1'], ['1', '1', '1', '1000001'],
  ]) assert.equal(toInventoryBaseQuantity(...args), null);
});

test('catalog identifiers accept valid encoded lengths and reject ambiguous or invalid formats', () => {
  assert.equal(skuSchema.parse(' mn-0_1.a '), 'MN-0_1.A');
  assert.equal(skuSchema.safeParse('A B').success, false);
  assert.equal(normalizeBarcode(' 036000291452 '), '00036000291452');
  assert.equal(normalizeBarcode('0036000291452'), '00036000291452');
  assert.equal(normalizeBarcode('96385074'), '00000096385074');
  assert.equal(normalizeBarcode('00036000291452'), '00036000291452');
  assert.equal(normalizeBarcode(' bin-001 '), 'BIN-001');
  for (const input of ['00000000', '036000291453', '0123456789', 'ABC 01', 'ß-0']) assert.equal(normalizeBarcode(input), null);
});
