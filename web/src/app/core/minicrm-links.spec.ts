import { describe, expect, it } from 'vitest';
import { minicrmContactUrl, minicrmProjectUrl } from './minicrm-links';

const B = 'https://r3.minicrm.hu/77784';
describe('minicrm-links', () => {
  it('ügyfél: csak a MiniCRM-ből jött, számos azonosítóra ad linket', () => {
    expect(minicrmContactUrl(B, 'minicrm_c_201285')).toBe('https://r3.minicrm.hu/77784/#AddressBook/201285');
    expect(minicrmContactUrl(B + '/', 'minicrm_c_201285')).toBe('https://r3.minicrm.hu/77784/#AddressBook/201285');
    expect(minicrmContactUrl(B, 'minicrm_c_ismeretlen')).toBeNull();
    expect(minicrmContactUrl(B, 'abc123')).toBeNull();
    expect(minicrmContactUrl('', 'minicrm_c_1')).toBeNull();
    expect(minicrmContactUrl(B, undefined)).toBeNull();
  });
  it('munkalap link', () => {
    expect(minicrmProjectUrl(B, '718686')).toBe('https://r3.minicrm.hu/77784/#Project-71/718686');
    expect(minicrmProjectUrl(B, 'x')).toBeNull();
  });
});
