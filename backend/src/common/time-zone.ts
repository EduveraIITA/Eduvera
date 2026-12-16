export function sameTimezone(a: string, b: string) {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: a }).resolvedOptions().timeZone
      === new Intl.DateTimeFormat("en", { timeZone: b }).resolvedOptions().timeZone;
  } catch {
    return false;
  }
}
