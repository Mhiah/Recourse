// The sample contract's terms (src/sample/data.js), moved to 2016. Made up.
// The log gives no time zone, so its times are read as written, with no clock changes.
import { VERSIONS } from '../../src/sample/data.js';

export const CONTRACT = { ...VERSIONS[0], id: 'real', effectiveFrom: '2016-01-01', timeZone: 'UTC', holidays: ['2016-01-01', '2016-03-25', '2016-03-28', '2016-05-02', '2016-05-30'] };
export const MONTHS = ['2016-03', '2016-04', '2016-05'];
export const AS_OF = '2017-03-01T00:00:00.000Z';
