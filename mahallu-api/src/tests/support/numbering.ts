/**
 * Stand-in for numberingService.allocateNumber in suites about something else (balances, scoping,
 * payroll): hands out `<series>-1`, `<series>-2` ... without touching the counters or the Mahallu's
 * number formats. Numbering itself is tested in numbering.test.ts.
 */
export const fakeAllocateNumber = () => {
  let n = 0;
  return async (series: string) => `${series}-${++n}`;
};
