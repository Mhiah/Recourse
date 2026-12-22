"""A second, separate calculation for bench/real/run.js. Shares no code with it.

  python3 bench/real/check.py incident_event_log.csv out.json

It counts time one minute at a time, which is slow but simple, and compares
every ticket outcome and every monthly result of the "asLogged" run, for the
response and resolution targets. RCA is checked only for "no report on record".
"""
import csv, json, sys
from collections import defaultdict
from datetime import date, datetime, timedelta

CSV, OUT = sys.argv[1:3]
HOLIDAYS = {date(2016, 1, 1), date(2016, 3, 25), date(2016, 3, 28), date(2016, 5, 2), date(2016, 5, 30)}
FEE, CAP = 4200000, 4200000 * 15 // 100
# rule: metric, priority, round the clock, limit in minutes, target %, credit %
RULES = {
    'P1_RESPONSE': ('response', 1, True, 15, 95, 5), 'P2_RESPONSE': ('response', 2, False, 60, 95, 2),
    'P1_RESOLUTION': ('resolution', 1, True, 240, 90, 5), 'P2_RESOLUTION': ('resolution', 2, False, 960, 90, 2),
}
MINUTE = timedelta(minutes=1)
END = datetime(2017, 3, 1)
when = lambda s: datetime.strptime(s, '%d/%m/%Y %H:%M')
is_open = lambda t: t.weekday() < 5 and t.date() not in HOLIDAYS and 9 <= t.hour < 17
DONE = ('Resolved', 'Closed')

groups = defaultdict(list)
with open(CSV, newline='') as f:
    for row in csv.DictReader(f):
        groups[row['number']].append(row)


def outcome(rows, metric, want, all_day, limit):
    opened = when(rows[0]['opened_at'])
    changes = [(when(r['sys_updated_at']), r['incident_state'], int(r['priority'][0])) for r in rows if r['incident_state'] != '-100']
    if metric == 'response':
        finish = next((t for t, s, _ in changes if s != 'New'), None)
    else:
        finish = None
        for t, s, _ in changes:
            if s in DONE:
                finish = finish or t
            else:
                finish = None
    # priority periods: [start, end, priority]
    periods = [[opened, None, int(rows[0]['priority'][0])]]
    for r in rows:
        p = int(r['priority'][0])
        if p != periods[-1][2]:
            t = when(r['sys_updated_at'])
            periods[-1][1] = t
            periods.append([t, None, p])
    clock = next((a for a, _, p in periods if p <= want), None)
    if clock is None or not any(p == want for _, _, p in periods):
        return None
    # the moment the limit is used up
    due, used, t, i, state = None, 0, clock, 0, 'New'
    stop = finish or END
    while t < stop:
        while i < len(changes) and changes[i][0] <= t:
            state = changes[i][1]
            i += 1
        paused = metric == 'resolution' and (state in DONE or state == 'Awaiting User Info')
        if not paused and (all_day or is_open(t)):
            used += 1
            if used == limit:
                due = t + MINUTE
                break
        t += MINUTE
    for a, b, p in periods:
        if p != want:
            if finish and finish >= a and (b is None or finish < b):
                return None  # finished while another priority applied
            continue
        if due and due < a:
            return ('FAILED', a) if not (finish and finish < a) else None
        due_here = due is not None and (b is None or due < b)
        done_here = finish is not None and a <= finish and (b is None or finish < b)
        if done_here and (due is None or finish <= due):
            return 'MET', finish
        if due_here:
            return 'FAILED', due
    return None


got = json.load(open(OUT))['modes']['asLogged']['months']
urgent = {k: v for k, v in groups.items() if any(r['priority'][0] in '12' for r in v)}
mine = {rule: {k: o for k, v in urgent.items() if (o := outcome(v, *RULES[rule][:4]))} for rule in RULES}
# docs/SPEC.md, Clocks: a ticket counts at most once per metric, so if it had an
# outcome at both priorities, the earlier one stands. The first version of this
# check missed that rule and differed from the engine on 14 tickets.
for a, b in (('P1_RESPONSE', 'P2_RESPONSE'), ('P1_RESOLUTION', 'P2_RESOLUTION')):
    for k in mine[a].keys() & mine[b].keys():
        del mine[b if mine[a][k][1] <= mine[b][k][1] else a][k]
tickets = differences = results = 0
for month, review in got.items():
    left, total = CAP, 0
    for rule, (_, _, _, _, target, credit) in RULES.items():
        here = {k: (o, t.strftime('%Y-%m-%dT%H:%M:00.000Z')) for k, (o, t) in mine[rule].items() if t.strftime('%Y-%m') == month}
        theirs = {k: (o, t) for k, o, t in review['findings'][rule]['tickets'] if o in ('MET', 'FAILED')}
        for k in sorted(here.keys() | theirs.keys()):
            tickets += 1
            if here.get(k) != theirs.get(k):
                differences += 1
                print('ticket differs', month, rule, k, 'check', here.get(k), 'engine', theirs.get(k))
        n, failed = len(here), sum(o == 'FAILED' for o, _ in here.values())
        missed = (n - failed) * 100 < target * n
        due = min(left, FEE * credit // 100) if missed else 0
        left, total = left - due, total + due
        results += 1
        if review['findings'][rule]['dueCents'] != due:
            differences += 1
            print('money differs', month, rule, due, review['findings'][rule])
    if review['findings']['RCA']['dueCents']:
        differences += 1
        print('RCA credit without any report on record', month)
    if review['outstandingCents'] != total:
        differences += 1
        print('total differs', month, total, review['outstandingCents'])
print(f'{tickets} ticket results, {results} monthly results, {differences} differences')
sys.exit(bool(differences))
