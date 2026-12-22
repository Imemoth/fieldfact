/** Az oldal biztonsági fejlécei: ugyanaz élesben (build-vercel.mjs) és a helyi szerveren, így a böngészős próbák is ezzel futnak. */
export function securityHeaders(/** @type {string} */ supabaseUrl) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // A jelszóbeállító link tokenje a címben van: más oldalnak nem adjuk tovább.
    'Referrer-Policy': 'strict-origin',
    // A böngésző csak a saját kódunkat futtatja, és csak a Supabase-szel és a térképcsempékkel beszél.
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://tile.openstreetmap.org",
      "font-src 'self' data:",
      `connect-src 'self' ${supabaseUrl} ${supabaseUrl.replace(/^http/, 'ws')}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
    'Permissions-Policy': 'camera=(), microphone=(), payment=(), usb=()',
    // Belső rendszer: a keresők ne vegyék fel.
    'X-Robots-Tag': 'noindex, nofollow',
  };
}
