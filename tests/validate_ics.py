"""Zweite, unabhängige Prüfung der .ics-Dateien mit der Python-Bibliothek "icalendar".
Aufruf: python3 tests/validate_ics.py tests/out/export.ics [weitere.ics]
"""
import sys
from datetime import date, timedelta
from icalendar import Calendar

def check(path):
    raw = open(path, 'rb').read()
    lines = raw.split(b'\r\n')
    assert raw.endswith(b'\r\n'), 'Datei endet nicht mit CRLF'
    assert b'\n' not in raw.replace(b'\r\n', b''), 'nackte LF-Zeilenumbrüche'
    assert all(len(l) <= 75 for l in lines), 'Zeile länger als 75 Oktette'
    cal = Calendar.from_ical(raw)
    assert cal['VERSION'] == '2.0' and 'PRODID' in cal
    events = cal.walk('VEVENT')
    assert events, 'keine Termine'
    uids = set()
    for ev in events:
        for prop in ('UID', 'DTSTAMP', 'DTSTART', 'DTEND', 'SUMMARY'):
            assert prop in ev, f'{prop} fehlt'
        start, end = ev.decoded('DTSTART'), ev.decoded('DTEND')
        assert type(start) is date and type(end) is date, 'nicht ganztägig'
        assert end - start == timedelta(days=1)
        assert str(ev['UID']) not in uids, 'doppelte UID'
        uids.add(str(ev['UID']))
        alarms = ev.walk('VALARM')
        assert len(alarms) == 2
        for a in alarms:
            assert a['ACTION'] == 'DISPLAY' and 'DESCRIPTION' in a and 'TRIGGER' in a
        trig = sorted(a.decoded('TRIGGER') for a in alarms)
        assert trig[1] == timedelta(hours=9), trig
        assert trig[0] < timedelta(0)
        print(f"  ok  {start}  {ev['SUMMARY']}  (Alarm {trig[0]} / {trig[1]} ab 0:00 Uhr)")
    print(f'{path}: {len(events)} Termine gültig')

for p in sys.argv[1:]:
    check(p)
