import { describe, expect, it } from 'vitest';
import { classCode, joinUrl } from './joinUrl';

describe('join links', () => {
  it('points students at the student server', () => {
    expect(joinUrl(7, '192.168.1.20', 8000)).toBe('http://192.168.1.20:8000/classroom/7');
    expect(joinUrl(7, 'saha.school', 80)).toBe('http://saha.school/classroom/7');
  });

  it('formats four-digit class codes', () => {
    expect(classCode(3)).toBe('0003');
    expect(classCode(12345)).toBe('12345');
  });
});
