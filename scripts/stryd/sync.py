#!/usr/bin/env python3
"""Fetch authorized Stryd uploads; update R2 without changing Git."""
import datetime as dt
import gzip
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

from checkpoints import load_checks, save_checks
from client import AccessError, HTTP, Stryd, SyncError, UTC, as_json, numeric_id
from publication import deploy_site
from transform import FIELDS, SITE_FORMAT, TRANSFORM_VERSION, compact, compress, digest, median, pack_run, store_data

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.cache/stryd-sync'
CHECKS = ROOT / '.cache/stryd-checks.json'
ACTIVITY_FIELDS = ('id', 'name', 'timestamp', 'foot_data_id', 'moving_time', 'distance',
                   'average_speed', 'surface_type', 'recording_mode', 'apparel_ids')


def read_history(directory):
    version = json.loads((directory / 'version.json').read_text())
    name = version['index']
    if version.get('format') != SITE_FORMAT or not re.fullmatch(r'[a-f0-9]{64}\.bin', name):
        raise SyncError('Invalid baseline data version')
    raw = (directory / name).read_bytes()
    if digest(raw) != name[:-4]:
        raise SyncError('Baseline catalog checksum failed')
    return json.loads(gzip.decompress(raw))


def synchronize(stryd, state, history, directory, maximum=100, recheck_all=False, now=None):
    now = now or dt.datetime.now(UTC)
    stamp = now.isoformat()
    runs = {run['id']: run for run in history['runs']}
    if len(runs) != len(history['runs']):
        raise SyncError('Baseline has duplicate Footpath IDs')
    checks = state.setdefault('checks', {})
    activities = stryd.calendar()
    uploaded = [a for a in activities if a.get('foot_data_id')]
    result = dict(activities=len(activities), uploaded=len(uploaded), new=0, revised=0,
                  unchanged=0, pending=0, remaining=0, failed=[])
    candidates = []
    for activity in uploaded:
        identifier = numeric_id(activity['foot_data_id'])
        old = runs.get(identifier)
        checked = checks.get(identifier, {})
        recent = activity['timestamp'] >= now.timestamp() - 14 * 86400
        metadata = {key: activity.get(key) for key in ACTIVITY_FIELDS}
        # A calendar edit or a failed publication can affect even an old run.
        etag = None
        cached = checked.get('sourceHash')
        if old and old['activity'] == metadata and (not cached or cached == old.get('sourceHash')):
            checked_today = cached and checked.get('checked', '').startswith(stamp[:10])
            if not recheck_all and (not recent or checked_today):
                continue
            if cached:
                etag = checked.get('etag')
        candidates.append((old is not None, checked.get('attempted', ''), metadata, old, etag))
    candidates.sort(key=lambda v: (v[0], v[1], v[2]['timestamp'], str(v[2]['id'])))
    result['remaining'] = max(0, len(candidates) - maximum)
    for _, _, activity, old, etag in candidates[:maximum]:
        identifier = numeric_id(activity['foot_data_id'])
        previous_check = checks.get(identifier, {})
        check = checks[identifier] = {**previous_check, 'attempted': stamp}
        try:
            response = stryd.footpath(activity, etag)
            if response is None:
                result['pending'] += 1
                continue
            if response == 'unchanged':
                if not etag:
                    raise SyncError('Unexpected unchanged response without a matching Footpath ETag')
                check['checked'] = stamp
                result['unchanged'] += 1
                continue
            source_hash = digest(response.body)
            if old and source_hash == old.get('sourceHash') and old['activity'] == activity:
                result['unchanged'] += 1
            else:
                record = {'activity': activity, 'foot_data_id': identifier, 'raw_sha256': source_hash}
                packed = pack_run(record, response.body, directory)
                if packed is None:
                    result['pending'] += 1
                    continue
                runs[identifier] = packed
                result['revised' if old else 'new'] += 1
            check.update(checked=stamp, etag=response.headers.get('ETag'), sourceHash=source_hash)
        except AccessError:
            raise
        except SyncError as error:
            result['failed'].append({'activity': numeric_id(activity['id']), 'reason': str(error)})
        finally:
            time.sleep(.15)
    result['total'] = len(runs)
    result['not_archived'] = sum(str(a['foot_data_id']) not in runs for a in uploaded)
    if result['new'] or result['revised']:
        ordered = sorted(runs.values(), key=lambda r: (r['start'], r['id']))
        revision = digest(compact({'transformVersion': TRANSFORM_VERSION,
            'records': {run['id']: {'raw': run['sourceHash'], 'activity': run['activity']} for run in ordered}}))
        speed = median([median([row[3] for row in run['rows']]) for run in ordered])
        updated = {'format': 'footpath-studio-collection-v1', 'transformVersion': TRANSFORM_VERSION,
            'rowFields': FIELDS, 'defaultSpeed': math.floor((speed or 3.5) / .05 + .5) * .05,
            'runs': ordered, 'failures': [], 'manifest': {'generated_at': stamp,
            'source': 'authorized-stryd-sync', 'revision': revision}}
        index = store_data(compress(compact(updated)), directory)
        (directory / 'version.json').write_text(json.dumps({'format': SITE_FORMAT, 'index': index, 'revision': revision}) + '\n')
    return result


def node(*args, r2=False):
    # Build/pack subprocesses have no need to see account credentials.
    excluded = {'STRYD_EMAIL', 'STRYD_PASSWORD', 'GH_TOKEN', 'GITHUB_TOKEN', 'VERCEL_DEPLOY_HOOK'}
    if not r2:
        excluded.update(('AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN'))
    env = {k: v for k, v in os.environ.items() if k not in excluded}
    result = subprocess.run(['node', *args], cwd=ROOT, env=env)
    if result.returncode:
        raise SyncError('History verification or packaging failed')


def apply_updates(directory, updates):
    for file in updates.iterdir():
        shutil.copyfile(file, directory / file.name)
    history = read_history(directory)
    version = json.loads((directory / 'version.json').read_text())
    keep = {version['index'], 'version.json', *[Path(r['packedUrl']).name for r in history['runs']]}
    for file in directory.iterdir():
        if file.name not in keep:
            file.unlink()


def require_current_main(expected, http=None):
    if not re.fullmatch(r'[a-f0-9]{40}', expected or ''):
        raise SyncError('Cannot determine the checked-out workflow revision')
    repo, token = os.environ.get('GITHUB_REPOSITORY'), os.environ.get('GH_TOKEN')
    if not re.fullmatch(r'[\w.-]+/[\w.-]+', repo or '') or not token:
        raise SyncError('Configure GITHUB_REPOSITORY and GH_TOKEN')
    reply = (http or HTTP()).request('GET', f'https://api.github.com/repos/{repo}/git/ref/heads/main',
        {'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json',
         'X-GitHub-Api-Version': '2022-11-28'})
    if as_json(reply, 'GitHub')['object']['sha'] != expected:
        raise SyncError('Main changed during sync; rerun using the current main revision')


def main():
    if os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('GITHUB_REF') != 'refs/heads/main':
        raise SyncError('Stryd credentials may only be used by the main branch')
    maximum = int(os.environ.get('MAX_DOWNLOADS', '100'))
    if not 1 <= maximum <= 500:
        raise SyncError('MAX_DOWNLOADS must be between 1 and 500')
    checkout = os.environ.get('GITHUB_SHA') or subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    require_current_main(checkout)
    if not os.environ.get('FOOTPATH_R2_ORIGIN'):
        raise SyncError('Configure FOOTPATH_R2_ORIGIN before synchronizing')
    shutil.rmtree(WORK, ignore_errors=True)
    WORK.mkdir(parents=True)
    baseline_file = WORK / 'baseline.json'
    history = WORK / 'history'
    audit = sys.argv[1:] == ['--r2-only']
    if sys.argv[1:] and not audit:
        raise SyncError('Unsupported sync argument')
    target = history if audit else WORK / 'catalog'
    node('scripts/fetch-public-history.mjs', '--target', str(target), '--state', str(baseline_file),
         *([] if audit else ['--catalog-only']))
    baseline = json.loads(baseline_file.read_text())

    def publish_history():
        candidate = WORK / 'candidate.json'
        require_current_main(checkout)
        node('scripts/publish-r2.mjs', 'stage', str(history / 'data'), str(candidate), r2=True)
        require_current_main(checkout)
        node('scripts/publish-r2.mjs', 'activate', baseline['snapshotId'], str(candidate), r2=True)
        return json.loads(candidate.read_text())

    if audit:
        publish_history()
        return 0
    state = load_checks(CHECKS)
    stryd = Stryd.login(os.environ.get('STRYD_EMAIL'), os.environ.get('STRYD_PASSWORD'))
    print('Stryd password login succeeded; session remains in memory.', flush=True)
    if os.environ.get('REFRESH_SESSION') == 'true':
        stryd.refresh()
        print('Stryd in-memory session refresh verified.', flush=True)
    updates = WORK / 'updates'
    updates.mkdir()
    try:
        result = synchronize(stryd, state, read_history(target / 'data'), updates,
            maximum, os.environ.get('RECHECK_ALL') == 'true')
    finally:
        try:
            save_checks(CHECKS, state)
        except (OSError, ValueError):
            print('Check progress could not be cached; the next run will rebuild it.', flush=True)
    changed = result['new'] or result['revised']
    if changed or baseline['needsReferenceUpdate']:
        node('scripts/fetch-public-history.mjs', '--snapshot', baseline['snapshotId'],
             '--target', str(history), '--state', str(WORK / 'pinned.json'))
        if changed:
            apply_updates(history / 'data', updates)
        baseline = publish_history()
        result['r2'] = 'published'
    else:
        result['r2'] = 'current'
    deployment_failed = False
    try:
        require_current_main(checkout)
        expected_files = {key: baseline.get(key) for key in ('index', 'references', 'analysis')}
        expected_files.update(storageLayout='flat', dataOrigin=os.environ['FOOTPATH_R2_ORIGIN'].rstrip('/'))
        result['deployment'] = deploy_site(baseline['revision'], os.environ.get('VERCEL_DEPLOY_HOOK'),
            os.environ.get('STRYD_SITE_URL'), expected_files=expected_files)
    except SyncError as error:
        deployment_failed = True
        result['deployment'] = str(error)
    safe = {k: v for k, v in result.items() if k != 'failed'}
    print(json.dumps(safe))
    summary = ['## Daily Stryd Footpath sync', '',
        '- Authentication: fresh password login; session tokens kept only in memory.',
        f'- Calendar: {result["activities"]} activities; {result["uploaded"]} with uploaded Footpath.',
        f'- New / revised / unchanged: {result["new"]} / {result["revised"]} / {result["unchanged"]}.',
        f'- Archived total: {result["total"]}; not archived: {result["not_archived"]}.',
        f'- Pending processing: {result["pending"]}; remaining checks: {result["remaining"]}; failures: {len(result["failed"])}.',
        f'- R2 snapshot: {result["r2"]}.',
        f'- Website: {result["deployment"]}. No commits or pull requests created.',
        '- Schedule: daily at 03:30 Asia/Shanghai (19:30 UTC).', '']
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        Path(os.environ['GITHUB_STEP_SUMMARY']).write_text('\n'.join(summary))
    for failure in result['failed']:
        print('Activity', failure['activity'] + ':', failure['reason'], file=sys.stderr)
    return 1 if result['failed'] or deployment_failed else 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except SyncError as error:
        print('Sync stopped:', error, file=sys.stderr)
        sys.exit(1)
    except Exception as error:
        print('Sync stopped:', type(error).__name__, '(sensitive details omitted)', file=sys.stderr)
        sys.exit(1)
