/** MiniCRM-es közvetlen linkek a szinkronizált rekordokhoz. */
const CUSTOMER_PREFIX = 'minicrm_c_';

/** A MiniCRM-ből átvett ügyfél (minicrm_c_<ContactId>) címjegyzék-adatlapja, egyébként null. */
export function minicrmContactUrl(base: string, customerId: string | null | undefined): string | null {
  if (!base || !customerId?.startsWith(CUSTOMER_PREFIX)) return null;
  const id = customerId.slice(CUSTOMER_PREFIX.length);
  return /^\d+$/.test(id) ? `${base.replace(/\/$/, '')}/#AddressBook/${id}` : null;
}

/** A MiniCRM Munkalap modul (kategória 71) adatlapja. */
export function minicrmProjectUrl(base: string, projectId: string | null | undefined): string | null {
  return base && projectId && /^\d+$/.test(projectId) ? `${base.replace(/\/$/, '')}/#Project-71/${projectId}` : null;
}
