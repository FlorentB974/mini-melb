const melbourneOffset = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', timeZoneName: 'longOffset' });

export function melbourneReadingTime(date, hour = 0) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  const local = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
  const name = melbourneOffset.formatToParts(local).find(part => part.type === 'timeZoneName')?.value;
  const offset = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name ?? '');
  if (!offset) return null;
  const minutes = (+offset[2] * 60 + +offset[3]) * (offset[1] === '-' ? -1 : 1);
  return new Date(local.getTime() - minutes * 60_000).toISOString();
}
