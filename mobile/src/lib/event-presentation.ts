/** Display only information returned by the event service; a linked ID is not a place name. */
export function eventPlaceLabel(venue: string | null | undefined, spaceId: string | null | undefined) {
  return venue?.trim() || (spaceId ? 'Linked place · name unavailable' : 'Not specified');
}

/** Session times use the device's local zone, as the existing event detail does. */
export function eventSessionWindow(start: string, end: string) {
  const first = new Date(start), last = new Date(end);
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())) return `${start} – ${end}`;
  const dateOptions: Intl.DateTimeFormatOptions = {day: 'numeric', month: 'short', year: 'numeric'};
  const showSeconds = first.getSeconds() !== 0 || last.getSeconds() !== 0;
  const timeOptions: Intl.DateTimeFormatOptions = {hour: 'numeric', minute: '2-digit', ...(showSeconds ? {second: '2-digit'} : {})};
  const startDay = first.toLocaleDateString(undefined, dateOptions), endDay = last.toLocaleDateString(undefined, dateOptions);
  const from = first.toLocaleTimeString(undefined, timeOptions), until = last.toLocaleTimeString(undefined, timeOptions);
  const offset = (date: Date) => {
    const minutes = -date.getTimezoneOffset(), sign = minutes < 0 ? '−' : '+', absolute = Math.abs(minutes);
    return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
  };
  const offsetChanged = first.getTimezoneOffset() !== last.getTimezoneOffset();
  const firstTime = `${from}${offsetChanged ? ` ${offset(first)}` : ''}`;
  const lastTime = `${until}${offsetChanged ? ` ${offset(last)}` : ''}`;
  return startDay === endDay ? `${startDay} · ${firstTime} – ${lastTime}` : `${startDay} · ${firstTime} – ${endDay} · ${lastTime}`;
}
