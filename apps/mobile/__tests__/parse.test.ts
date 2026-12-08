import { parseDate, parseTime } from '../src/kundali/parse';

const today = new Date(2026, 11, 8);

describe('parseDate', () => {
  it('accepts valid birth dates', () => {
    expect(parseDate('5', '7', '1990', { today })).toBe('1990-07-05');
    expect(parseDate('29', '2', '2000', { today })).toBe('2000-02-29');
    expect(parseDate('8', '12', '2026', { today })).toBe('2026-12-08');
  });
  it('rejects impossible or malformed dates', () => {
    expect(parseDate('29', '2', '1900', { today })).toBeNull();
    expect(parseDate('31', '4', '1990', { today })).toBeNull();
    expect(parseDate('1', '13', '1990', { today })).toBeNull();
    expect(parseDate('1', '1', '90', { today })).toBeNull();
    expect(parseDate('1.5', '1', '1990', { today })).toBeNull();
    expect(parseDate('', '1', '1990', { today })).toBeNull();
    expect(parseDate('1', '1', '1700', { today })).toBeNull();
  });
  it('rejects future birth dates but allows future slot dates', () => {
    expect(parseDate('9', '12', '2026', { today })).toBeNull();
    expect(parseDate('3', '1', '2027', { today, allowFuture: true })).toBe('2027-01-03');
  });
});

describe('parseTime', () => {
  it('converts 12-hour input to 24-hour time', () => {
    expect(parseTime('12', '00', false)).toBe('00:00');
    expect(parseTime('12', '30', true)).toBe('12:30');
    expect(parseTime('7', '5', true)).toBe('19:05');
    expect(parseTime('11', '59', false)).toBe('11:59');
  });
  it('rejects invalid times', () => {
    expect(parseTime('0', '10', false)).toBeNull();
    expect(parseTime('13', '00', false)).toBeNull();
    expect(parseTime('10', '60', false)).toBeNull();
    expect(parseTime('', '10', false)).toBeNull();
  });
});
