import { describe, expect, it } from 'vitest';
import { toStudyOsUuid } from './studyos.js';

describe('StudyOS bridge ID adapter', () => {
  it('passes valid UUIDs through unchanged (lowercased)', () => {
    const id = '123E4567-E89B-12D3-A456-426614174000';
    expect(toStudyOsUuid(id)).toBe('123e4567-e89b-12d3-a456-426614174000');
  });

  it('deterministically maps Prisma CUIDs to valid RFC-4122 UUIDs', () => {
    const a = toStudyOsUuid('cm0abc123def456ghi789jkl');
    const b = toStudyOsUuid('cm0abc123def456ghi789jkl');
    const c = toStudyOsUuid('cm0xyz999different000001');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
