'use strict';

const { WattsError } = require('./watts');

function localDateTime(date, time) {
  const isoDate = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/.exec(date);
  const localDate = /^(\d{2})-(\d{2})-(\d{4})$/.exec(date);
  const parts = isoDate?.slice(1) ?? localDate?.slice(1).reverse();
  if (!parts || !/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(time)) throw new WattsError('holidayDates');
  const day = parts.join('-');
  const parsed = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw new WattsError('holidayDates');
  }
  return `${day} ${time.slice(0, 5)}:00`;
}

function holidayPeriod(args, timeZone, now = new Date()) {
  const start = localDateTime(args.departure_date, args.departure_time);
  const end = localDateTime(args.return_date, args.return_time);
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  if (start.slice(0, 16) < formatter.format(now) || end <= start) throw new WattsError('holidayDates');
  return { start, end, mode: args.mode };
}

module.exports = { holidayPeriod };
