import { describe, expect, it } from 'vitest';
import { compressPostalCodes, expandPostalCodes } from './postal-ranges';

describe('irányítószám-tartományok', () => {
  it('egymás utáni számokat tartománnyá tömörít', () => {
    expect(compressPostalCodes(['1002', '1000', '1001', '1003', '2000', '2001', '3000'])).toBe('1000–1003, 2000, 2001, 3000');
  });
  it('tartományt kibont és hibásat jelez', () => {
    expect(expandPostalCodes('1000-1002, 2000;3000–3001 9000-8000')).toEqual({ codes: ['1000', '1001', '1002', '2000', '3000', '3001'], bad: ['9000-8000'] });
  });
  it('oda-vissza alakítás megtartja a listát', () => {
    const codes = ['1000', '1001', '1002', '1005', '4000'];
    expect(expandPostalCodes(compressPostalCodes(codes)).codes).toEqual(codes);
  });
});
