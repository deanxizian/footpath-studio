#!/usr/bin/env python3
"""Transform authorized Stryd Footpath into the public website data format."""
import datetime as dt
import gzip
import hashlib
import json
import math
import statistics

from client import SyncError, CHINA

FIELDS = ['index', 'side', 'time', 'speed', 'xSpan', 'ySpan', 'zSpan', 'groundContactTime', 'strideTime']
KEEP = ['side', 'timestamp', 'timestamp_frac', 'speed', 'power', 'ground_contact_time', 'stride_time', 'sample_freq']
TRANSFORM_VERSION = 2
SITE_FORMAT = 'footpath-studio-public-v1'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def compact(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'), sort_keys=True).encode()


def compress(data):
    zipped = gzip.compress(data, compresslevel=6, mtime=0)
    return zipped[:9] + b'\xff' + zipped[10:]


def store_data(data, directory):
    name = digest(data) + '.bin'
    (directory / name).write_bytes(data)
    return name


def median(values):
    samples = [v for v in values if finite(v)]
    return statistics.median(samples) if samples else None


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def positive(value):
    return value if finite(value) and value > 0 else None


def pack_run(record, raw_bytes, directory):
    if digest(raw_bytes) != record['raw_sha256']:
        raise SyncError('Original archive checksum failed')
    try:
        raw = json.loads(raw_bytes, parse_int=lambda s: -0.0 if s == '-0' else int(s))
    except ValueError:
        raise SyncError('Footpath storage returned invalid JSON') from None
    if not isinstance(raw, dict):
        raise SyncError('Invalid Footpath response')
    samples = raw.get('foot_data_list')
    if samples is None or samples == []:
        return None  # Stryd may publish a link before its samples are ready.
    if not isinstance(samples, list):
        raise SyncError('Invalid Footpath samples')
    try:
        return pack_samples(record, raw['timestamp'], samples, directory)
    except (KeyError, TypeError, ValueError, OverflowError):
        raise SyncError('Invalid Footpath sample data') from None


def pack_samples(record, recorded, samples, directory):
    activity = record['activity']
    if not finite(recorded) or abs(recorded - activity['timestamp']) >= 60:
        raise SyncError('Activity and Footpath timestamps do not match')
    segments, rows = [], []
    for index, segment in enumerate(samples):
        points = [[p['x'], p['y'], p['z']] for p in segment['positions']]
        side = segment['side']
        if (not finite(side) or side not in (1, 2) or len(points) < 2 or
                not all(finite(v) for p in points for v in p)):
            raise SyncError('Invalid Footpath geometry')
        spans = [max(p[i] for p in points) - min(p[i] for p in points) for i in range(3)]
        fraction = segment.get('timestamp_frac')
        if not finite(segment['timestamp']) or (fraction is not None and not finite(fraction)):
            raise SyncError('Invalid Footpath sample time')
        timestamp = segment['timestamp'] + (fraction or 0)
        if not finite(timestamp) or not all(map(finite, spans)):
            raise SyncError('Invalid Footpath sample data')
        rows.append([index, side, timestamp, positive(segment.get('speed')), *spans,
            positive(segment.get('ground_contact_time')), positive(segment.get('stride_time'))])
        segments.append({**{name: segment.get(name) for name in KEEP}, 'points': points})
    origin = segments[0]['points'][0]
    if all(p == origin for s in segments for p in s['points']):
        raise SyncError('Invalid Footpath geometry')
    start, end = min(r[2] for r in rows), max(r[2] for r in rows)
    try:
        day = dt.datetime.fromtimestamp(start, CHINA).strftime('%Y-%m-%d')
    except OSError:
        raise SyncError('Invalid Footpath sample time') from None
    title = day + ' · ' + (activity.get('name') or '跑步')
    packed = compact({'format': 'footpath-studio-v1', 'title': title, 'segments': segments})
    filename = store_data(compress(packed), directory)
    return {'id': str(record['foot_data_id']), 'activity': activity, 'title': title, 'start': start, 'end': end,
        'pointCount': sum(len(s['points']) for s in segments), 'rows': rows,
        'packedUrl': '/data/' + filename, 'packedSha256': digest(packed), 'sourceHash': record['raw_sha256'], 'transformVersion': TRANSFORM_VERSION}

