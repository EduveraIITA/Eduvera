import { formatCampusDateTime } from './browser-temporal';
import { workspaceDateLabel } from './workspace-labels';

/** Campus-zone interval; show both offsets when a clock transition occurs. */
export function campusTimeRange(startsAt: string, endsAt: string, timeZone: string, locale?: string | null) {
  const first = new Date(startsAt), last = new Date(endsAt);
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())) return `${formatCampusDateTime(startsAt, timeZone, locale)} – ${formatCampusDateTime(endsAt, timeZone, locale)}`;
  try {
    const options: Intl.DateTimeFormatOptions = {timeZone, hour:'numeric', minute:'2-digit', ...(locale ? {} : {hour12:true})};
    const fractional = first.getUTCMilliseconds() !== 0 || last.getUTCMilliseconds() !== 0;
    if (first.getUTCSeconds() || last.getUTCSeconds() || fractional) options.second='2-digit';
    if (fractional) options.fractionalSecondDigits=3;
    const clock = new Intl.DateTimeFormat(locale ?? 'en-IN', options);
    const offset = new Intl.DateTimeFormat(locale ?? 'en-IN', {timeZone, timeZoneName:'shortOffset'});
    const zone = new Intl.DateTimeFormat(locale ?? 'en-IN', {timeZone, timeZoneName:'short'});
    const part = (formatter: Intl.DateTimeFormat, date: Date) => formatter.formatToParts(date).find(value => value.type==='timeZoneName')?.value;
    const firstOffset=part(offset,first),lastOffset=part(offset,last),firstZone=part(zone,first),lastZone=part(zone,last);
    if (!firstOffset || !lastOffset || !firstZone || !lastZone) throw new Error('Time zone unavailable');
    const startDay=workspaceDateLabel(startsAt,{timeZone,locale}),endDay=workspaceDateLabel(endsAt,{timeZone,locale});
    const showOffsets=firstOffset!==lastOffset;
    const from=`${clock.format(first)}${showOffsets ? ` ${firstOffset}` : ''}`;
    const until=`${clock.format(last)} ${showOffsets ? lastOffset : lastZone}`;
    return startDay===endDay ? `${startDay} · ${from} – ${until}` : `${startDay} · ${from} – ${endDay} · ${until}`;
  } catch { return `${formatCampusDateTime(startsAt, timeZone, locale)} (${startsAt}) – ${formatCampusDateTime(endsAt, timeZone, locale)} (${endsAt})`; }
}

