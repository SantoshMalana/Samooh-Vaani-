// @ts-nocheck
// Run with: npx tsx tests/ledger.test.ts
import assert from 'node:assert';
import * as L from '../core/ledger';
let n = 0;
const check = (name, fn) => { fn(); n++; };
const sunita = { id: 'sunita', openingLoan: 5000 };
const rekha = { id: 'rekha', openingLoan: 0 };

check('loan balance', () => {
  assert.strictEqual(L.loanAfter(sunita, { repayment: 500, newLoan: 0 }), 4500);
  assert.strictEqual(L.loanAfter(sunita, { repayment: 400, newLoan: 0 }), 4600);
  assert.strictEqual(L.loanAfter(sunita, { repayment: 500, newLoan: 2000 }), 6500);
  assert.strictEqual(L.loanAfter(sunita, null), 5000);
});
check('limits', () => {
  const e = (o) => Object.assign(L.emptyEntry(), o);
  assert.deepStrictEqual(L.validate(sunita, e({ savings: 1 })), []);
  assert.deepStrictEqual(L.validate(sunita, e({ savings: 50000 })), []);
  assert.strictEqual(L.validate(sunita, e({ savings: 50001 }))[0].code, 'range');
  assert.strictEqual(L.validate(sunita, e({ savings: -1 }))[0].code, 'range');
  assert.deepStrictEqual(L.validate(sunita, e({})), []); // nothing paid is allowed
});
check('repayment cannot exceed the loan', () => {
  const e = Object.assign(L.emptyEntry(), { repayment: 100 });
  assert.strictEqual(L.validate(rekha, e)[0].code, 'overpay');
  assert.deepStrictEqual(L.validate(sunita, Object.assign(L.emptyEntry(), { repayment: 5000 })), []);
  assert.strictEqual(L.validate(sunita, Object.assign(L.emptyEntry(), { repayment: 5001 }))[0].code, 'overpay');
});
check('totals and expected cash', () => {
  const state = { group: { openingCash: 2000 }, entries: {
    a: { savings: 100, repayment: 500, newLoan: 0, fine: 0 },
    b: { savings: 100, repayment: 5000, newLoan: 3000, fine: 0 },
  } };
  const t = L.totals(state);
  assert.strictEqual(t.received, 5700);
  assert.strictEqual(t.paidOut, 3000);
  assert.strictEqual(t.expected, 4700);
});
check('cash result', () => {
  assert.strictEqual(L.cashResult(4700, 4700).status, 'match');
  assert.deepStrictEqual(L.cashResult(4700, 4400), { expected: 4700, counted: 4400, difference: -300, status: 'short' });
  assert.strictEqual(L.cashResult(4700, 5000).status, 'over');
});
check('diff', () => {
  assert.deepStrictEqual(L.diffEntries({ savings: 100, repayment: 500 }, { savings: 100, repayment: 400 }),
    [{ field: 'repayment', from: 500, to: 400 }]);
});
console.log('ledger tests passed: ' + n);
