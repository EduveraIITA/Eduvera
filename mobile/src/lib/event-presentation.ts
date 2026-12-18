/** Display only information returned by the event service; a linked ID is not a place name. */
export function eventPlaceLabel(venue: string | null | undefined, spaceId: string | null | undefined, placeLabel?: string | null) {
  return placeLabel?.trim() || venue?.trim() || (spaceId ? 'Linked place · name unavailable' : 'Not specified');
}

/** A confirmed zone controls presentation. Legacy calls without a zone retain their device-local form. */
export function eventSessionWindow(start: string, end: string, timezone?: string | null, locale?: string | null) {
  const zone = timezone === undefined ? undefined : timezone ?? 'UTC';
  const formatLocale = locale ?? (zone ? 'en-IN' : undefined);
  const first = new Date(start), last = new Date(end);
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())) return `${start} – ${end}`;
  const dateOptions: Intl.DateTimeFormatOptions = {day: 'numeric', month: 'short', year: 'numeric', timeZone: zone};
  const showSeconds = first.getSeconds() !== 0 || last.getSeconds() !== 0;
  const timeOptions: Intl.DateTimeFormatOptions = {hour: 'numeric', minute: '2-digit', ...(showSeconds ? {second: '2-digit'} : {}), timeZone: zone};
  const startDay = first.toLocaleDateString(formatLocale, dateOptions), endDay = last.toLocaleDateString(formatLocale, dateOptions);
  const from = first.toLocaleTimeString(formatLocale, timeOptions), until = last.toLocaleTimeString(formatLocale, timeOptions);
  const offset = (date: Date) => {
    if (zone) return new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(date).find(part => part.type === 'timeZoneName')?.value.replace('GMT','UTC') ?? zone;
    const minutes = -date.getTimezoneOffset(), sign = minutes < 0 ? '−' : '+', absolute = Math.abs(minutes);
    return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
  };
  const offsetChanged = offset(first) !== offset(last);
  const firstTime = `${from}${offsetChanged ? ` ${offset(first)}` : ''}`;
  const lastTime = `${until}${offsetChanged ? ` ${offset(last)}` : ''}`;
  const window = startDay === endDay ? `${startDay} · ${firstTime} – ${lastTime}` : `${startDay} · ${firstTime} – ${endDay} · ${lastTime}`;
  return zone ? `${window} · ${zone}` : window;
}
