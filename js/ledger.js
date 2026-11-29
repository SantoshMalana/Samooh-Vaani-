/*
 * Samooh Vaani - ledger
 * All money rules live here. Balances are always recalculated from opening
 * values plus confirmed entries, so nothing can drift.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SVLedger = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FIELDS = ['savings', 'repayment', 'newLoan', 'fine'];
  const MAX_AMOUNT = 50000;

  const emptyEntry = () => ({ savings: 0, repayment: 0, newLoan: 0, fine: 0 });

  // Loan balance after an entry. Without an entry it is the opening loan.
  function loanAfter(member, entry) {
    const e = entry || emptyEntry();
    return member.openingLoan - (e.repayment || 0) + (e.newLoan || 0);
  }

  // Returns a list of problems; an empty list means the entry is acceptable.
  function validate(member, entry) {
    const problems = [];
    FIELDS.forEach((f) => {
      const v = entry[f];
      if (!Number.isInteger(v) || v < 0 || v > MAX_AMOUNT) problems.push({ field: f, code: 'range' });
    });
    if (Number.isInteger(entry.repayment) && entry.repayment > member.openingLoan) {
      problems.push({ field: 'repayment', code: 'overpay' });
    }
    return problems;
  }

  function totals(state) {
    const t = { savings: 0, repayment: 0, newLoan: 0, fine: 0 };
    Object.keys(state.entries).forEach((id) => {
      FIELDS.forEach((f) => { t[f] += state.entries[id][f] || 0; });
    });
    t.received = t.savings + t.repayment + t.fine;
    t.paidOut = t.newLoan;
    t.expected = state.group.openingCash + t.received - t.paidOut;
    return t;
  }

  // A difference below zero is a shortage. An explained shortage is still a shortage.
  function cashResult(expected, counted) {
    const difference = counted - expected;
    return { expected, counted, difference, status: difference === 0 ? 'match' : difference < 0 ? 'short' : 'over' };
  }

  function diffEntries(before, after) {
    return FIELDS.filter((f) => (before[f] || 0) !== (after[f] || 0))
      .map((f) => ({ field: f, from: before[f] || 0, to: after[f] || 0 }));
  }

  return { FIELDS, MAX_AMOUNT, emptyEntry, loanAfter, validate, totals, cashResult, diffEntries };
});
