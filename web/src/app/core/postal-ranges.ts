/** Irányítószám-lista tömör megjelenítése tartományokkal: 1000, 1001, …, 1299 → „1000–1299”. */
export function compressPostalCodes(codes: readonly string[]): string {
  const nums = [...new Set(codes)].filter((c) => /^\d{4}$/.test(c)).map(Number).sort((a, b) => a - b);
  const other = codes.filter((c) => !/^\d{4}$/.test(c));
  const parts: string[] = [];
  for (let i = 0; i < nums.length; ) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    parts.push(j - i >= 2 ? `${nums[i]}–${nums[j]}` : nums.slice(i, j + 1).join(', '));
    i = j + 1;
  }
  return [...parts, ...other].join(', ');
}

/** Bevitt szöveg → irányítószámok; a „1000-1299” (vagy –) tartományt kibontja. Hibás elemeket külön adja vissza. */
export function expandPostalCodes(text: string): { codes: string[]; bad: string[] } {
  const codes: string[] = [];
  const bad: string[] = [];
  for (const tok of text.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean)) {
    const m = /^(\d{4})[-–](\d{4})$/.exec(tok);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      if (b < a || b - a > 2000) { bad.push(tok); continue; }
      for (let n = a; n <= b; n++) codes.push(String(n));
    } else codes.push(tok);
  }
  return { codes: [...new Set(codes)], bad };
}
