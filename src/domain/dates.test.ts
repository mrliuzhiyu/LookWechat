import {expect,it} from 'vitest';
import {dateRange,localDay} from './dates';
it('builds half-open local day/month ranges with calendar arithmetic',()=>{
  const day=dateRange('2026-09-08');expect(localDay(day.date_from)).toBe('2026-09-08');expect(localDay(day.date_until)).toBe('2026-09-09');
  const month=dateRange('2026-12');expect(localDay(month.date_until)).toBe('2027-01-01');
  expect(dateRange('unknown')).toEqual({date_from:'',date_until:'',unknown_time:true});
  expect(dateRange('')).toEqual({date_from:'',date_until:'',unknown_time:false});
});
