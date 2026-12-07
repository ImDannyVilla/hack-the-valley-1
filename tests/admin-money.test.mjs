import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, moneyInput, parseMoney } from '../public/admin-money.js';

test('money fields convert dollars to exact cents', () => {
  assert.equal(parseMoney('600'), 60000);
  assert.equal(parseMoney('637.5'), 63750);
  assert.equal(parseMoney('0.01'), 1);
  assert.equal(parseMoney(' 1000.00 '), 100000);
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney(null), null);
});

test('money fields reject ambiguous or invalid amounts', () => {
  for (const value of ['-1', '1.001', '1e3', '1,000', '1,5', '$600', 'Infinity', 'free', '99999999999999999999']) {
    assert.throws(() => parseMoney(value), /amount/i, value);
  }
});

test('cents are shown as dollars', () => {
  assert.equal(formatMoney(60000), '$600');
  assert.equal(formatMoney(63750), '$637.50');
  assert.equal(formatMoney(0), '$0');
  assert.equal(formatMoney(null), '');
  assert.equal(moneyInput(63750), '637.50');
  assert.equal(moneyInput(null), '');
});
