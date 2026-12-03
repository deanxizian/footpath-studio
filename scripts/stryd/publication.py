"""Refresh the existing Vercel site after an R2 snapshot is activated."""
import json
import re
import time
import urllib.parse

from client import HTTP, SyncError, as_json


def deploy_site(revision, hook, site, http=None, pause=time.sleep, attempts=60, expected_files=None):
    """Compare production with the R2 snapshot on every run so failed builds retry later."""
    if not re.fullmatch(r'https://api\.vercel\.com/v1/integrations/deploy/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+', hook or ''):
        raise SyncError('Configure the VERCEL_DEPLOY_HOOK repository secret')
    parts = urllib.parse.urlsplit(site or '')
    if parts.scheme != 'https' or not parts.netloc or parts.username or parts.password or parts.query or parts.fragment or parts.path not in ('', '/'):
        raise SyncError('Configure STRYD_SITE_URL with the HTTPS production origin')
    http = http or HTTP()
    def current():
        try:
            reply = http.request('GET', site.rstrip('/') + '/data/version.json?sync=' + str(time.time_ns()),
                                 {'Cache-Control': 'no-cache'})
            if reply.status != 200:
                return False
            version = json.loads(reply.body)
            return (version.get('revision') == revision and
                    all(version.get(k) == v for k, v in (expected_files or {}).items()))
        except (SyncError, ValueError):
            return False
    if current():
        return 'current'
    # Hook is deliberately kept out of logs and all build subprocess environments.
    reply = http.request('POST', hook + '?buildCache=false', payload=b'', retry=False)
    response = as_json(reply, 'Vercel deployment trigger', (200, 201, 202))
    if not response.get('job', {}).get('id'):
        raise SyncError('Vercel did not acknowledge the deployment request')
    for _ in range(attempts):
        pause(10)
        if current():
            return 'updated'
    raise SyncError('Production did not reach the published data revision; the next sync will retry deployment')
