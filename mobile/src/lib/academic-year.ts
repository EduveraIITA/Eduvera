export function academicYearLabel(value: string) {
  return value.trim().replace(/[\u2010-\u2015\u2212]/gu, '-');
}

export function academicYearInput(value: string) {
  const canonical = academicYearLabel(value);
  if (!/^\d{4}(?:-\d{2}(?:\d{2})?)?$/.test(canonical)) throw new Error('Enter a calendar or academic year, such as 2026 or 2026-27.');
  return canonical;
}

export function academicYearReuseOptions(years: readonly string[]) {
  return [...new Set(years.map(academicYearLabel))].filter(Boolean).map(year => ({ value: year, label: year }));
}
