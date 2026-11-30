import { lunarYearName, shortLunar, toLunar } from './lunar';

const on = (y: number, m: number, d: number) => toLunar(new Date(y, m - 1, d));

describe('toLunar', () => {
  it.each([
    // Tết (the first day of the first month) in recent and coming years, as published in Vietnamese calendars.
    [2023, 1, 22],
    [2024, 2, 10],
    [2025, 1, 29],
    [2026, 2, 17],
    [2027, 2, 6],
    [2028, 1, 26],
  ])('Tết falls on %i-%i-%i', (y, m, d) => {
    expect(on(y, m, d)).toEqual({ day: 1, month: 1, year: y, leap: false });
  });

  it('the day before Tết is the last day of the twelfth month of the year before', () => {
    const eve = on(2026, 2, 16);

    expect([eve.month, eve.year, eve.leap]).toEqual([12, 2025, false]);
    expect(eve.day === 29 || eve.day === 30).toBe(true);
  });

  it.each([
    [2026, 9, 25, 15, 8], // Tết Trung thu 2026: 15/8
    [2025, 10, 6, 15, 8], // Tết Trung thu 2025
    [2024, 9, 17, 15, 8], // Tết Trung thu 2024
    [2026, 6, 19, 5, 5], // Tết Đoan ngọ 2026: 5/5
  ])('%i-%i-%i is the %i of month %i', (y, m, d, day, month) => {
    const lunar = on(y, m, d);

    expect([lunar.day, lunar.month, lunar.leap]).toEqual([day, month, false]);
  });

  it('knows the leap months: 2025 repeats the sixth month, 2023 the second', () => {
    expect(on(2025, 7, 25)).toEqual({ day: 1, month: 6, year: 2025, leap: true });
    expect(on(2025, 6, 25)).toEqual({ day: 1, month: 6, year: 2025, leap: false });
    expect(on(2023, 3, 22)).toEqual({ day: 1, month: 2, year: 2023, leap: true });
  });

  it('uses the Vietnamese time zone: Tết 1985 was a day earlier in Vietnam than in China', () => {
    expect(on(1985, 1, 21)).toEqual({ day: 1, month: 1, year: 1985, leap: false });
  });

  it('is a day count: consecutive days within a month differ by one', () => {
    const a = on(2026, 11, 30);
    const b = on(2026, 12, 1);

    if (b.day !== 1) {
      expect(b.day).toBe(a.day + 1);
      expect(b.month).toBe(a.month);
    }
  });

  it('a lunar month always has 29 or 30 days', () => {
    let length = 0;
    let lengths: number[] = [];
    for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      if (toLunar(d).day === 1 && length > 0) {
        lengths = [...lengths, length];
        length = 0;
      }
      length++;
    }
    lengths = lengths.slice(1); // the first one began in 2025

    expect(lengths.length).toBeGreaterThanOrEqual(11);
    expect(lengths.every((n) => n === 29 || n === 30)).toBe(true);
  });
});

describe('lunarYearName', () => {
  it.each([
    [2024, 'Giáp Thìn'],
    [2025, 'Ất Tỵ'],
    [2026, 'Bính Ngọ'],
    [2027, 'Đinh Mùi'],
    [1984, 'Giáp Tý'],
  ])('%i is %s', (year, name) => {
    expect(lunarYearName(year)).toBe(name);
  });
});

describe('shortLunar', () => {
  it('writes day/month, and marks a leap month with n', () => {
    expect(shortLunar({ day: 15, month: 10, year: 2026, leap: false })).toBe('15/10');
    expect(shortLunar({ day: 1, month: 6, year: 2025, leap: true })).toBe('1/6n');
  });
});
