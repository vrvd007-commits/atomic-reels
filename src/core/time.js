// Time helpers. All slot times are wall-clock in Australia/Melbourne and must survive daylight saving.

function tzOffsetMs(date, tz) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  const p = Object.fromEntries(dtf.formatToParts(date).map(x => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - date.getTime();
}

/** Convert a wall-clock date ("2026-12-19") and time ("07:30") in `tz` into a UTC Date. */
export function zonedToUtc(dateStr, timeStr, tz = 'Australia/Melbourne') {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let utc = wall;
  for (let i = 0; i < 3; i++) utc = wall - tzOffsetMs(new Date(utc), tz);
  return new Date(utc);
}

/** The calendar date ("YYYY-MM-DD") of an instant in `tz`. */
export function localDate(date, tz = 'Australia/Melbourne') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function slotKey(dateStr, slotId) {
  return `${dateStr}-${slotId}`;
}

/** Build the schedule for a day from config/slots.json. */
export function daySchedule(dateStr, slotsCfg) {
  let list = slotsCfg.slots;
  // Ramp-up: for the first N days after go-live only some slots post.
  if (slotsCfg.ramp && slotsCfg.launchAt) {
    const launchDate = localDate(new Date(slotsCfg.launchAt), slotsCfg.timezone);
    if (dateStr >= launchDate && dateStr < addDays(launchDate, slotsCfg.ramp.days)) list = list.filter(s => slotsCfg.ramp.slots.includes(s.id));
  }
  // One-off slots: a slot with onlyDate exists on that calendar date only (it does not repeat on any other day).
  list = list.filter(s => !s.onlyDate || s.onlyDate === dateStr);
  return list.map(s => ({
    key: slotKey(dateStr, s.id),
    date: dateStr,
    slotId: s.id,
    theme: s.theme,
    experiment: !!s.experiment,
    durationSec: s.durationSec,
    scheduledAt: zonedToUtc(dateStr, s.time, slotsCfg.timezone)
  }));
}

/** How late (minutes) a slot is at `now`. Negative means not yet due. */
export function minutesLate(scheduledAt, now = new Date()) {
  return (now.getTime() - new Date(scheduledAt).getTime()) / 60000;
}
