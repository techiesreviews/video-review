"""How the Python side writes a time, in its exports and in the timecodes agents read.

web/time-format.js writes the same for the browser and the hosted Worker, and tests/fixtures/time-format-cases.json is
run against both, so a time reads the same everywhere.
"""
import math


def round_half_up(value):
    """Nearest whole number, halves up, as JavaScript's Math.round does (Python's round() sends halves to even)."""
    whole = math.floor(value)
    return whole + 1 if value - whole >= .5 else whole


def timecode(ms, separator='.'):
    """'01:02:03.456' for exports and agents; separator ',' gives an SRT timestamp, '.' a VTT one."""
    ms = max(0, round_half_up(ms))
    return f'{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}{separator}{ms % 1000:03}'


def clock(ms, places=0, hours=True):
    """'1:02' or '1:02:03' for people to read.

    places: 0, or 3 to add '.456'. hours: False keeps counting minutes past 59 ('75:23').
    """
    if isinstance(places, bool) or places not in (0, 3):
        raise ValueError('A clock shows 0 or 3 digits of milliseconds.')
    ms = max(0, round_half_up(ms))
    h = ms // 3600000 if hours else 0
    m = ms // 60000 - h * 60
    head = f'{h}:{m:02}' if h else f'{m}'
    return f'{head}:{ms // 1000 % 60:02}' + (f'.{ms % 1000:03}' if places else '')


def frame(ms, fps):
    """The frame shown at a time, halves up, as the browser and the hosted Worker count it."""
    return round_half_up(ms * fps / 1000)
