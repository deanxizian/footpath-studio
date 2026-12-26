import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/stryd'))
from client import Reply, SyncError
from publication import deploy_site
from sync import require_current_main


class MainRevisionTests(unittest.TestCase):
    @patch.dict(os.environ, GITHUB_REPOSITORY='owner/project', GH_TOKEN='test-token')
    def test_main_revision_guard(self):
        class Git:
            def request(self, method, url, headers):
                self.last = method, url, headers['Authorization']
                return Reply(200, json.dumps({'object': {'sha': 'b' * 40}}).encode(), {})
        http = Git()
        require_current_main('b' * 40, http)
        self.assertEqual(http.last, ('GET', 'https://api.github.com/repos/owner/project/git/ref/heads/main', 'Bearer test-token'))
        with self.assertRaisesRegex(SyncError, 'Main changed'):
            require_current_main('a' * 40, http)
        with self.assertRaisesRegex(SyncError, 'checked-out'):
            require_current_main(None, http)


class DeploymentTests(unittest.TestCase):
    hook = 'https://api.vercel.com/v1/integrations/deploy/prj_example/example'
    site = 'https://example.vercel.app'
    def http(self, values):
        class Client:
            def __init__(self):
                self.calls = []
            def request(self, method, url, *args, **kwargs):
                self.calls.append((method, url, kwargs))
                value = values.pop(0)
                if isinstance(value, Reply):
                    return value
                return Reply(200, json.dumps(value).encode(), {})
        return Client()
    def test_current_data_does_not_trigger_deployment(self):
        http = self.http([{'revision': 'new'}])
        self.assertEqual(deploy_site('new', self.hook, self.site, http=http), 'current')
        self.assertEqual([c[0] for c in http.calls], ['GET'])

    def test_failed_version_check_never_triggers_a_build(self):
        for response in [Reply(503, b'', {}), Reply(200, b'not-json', {}), [], {}]:
            http = self.http([response])
            with self.assertRaises(SyncError):
                deploy_site('new', self.hook, self.site, http=http)
            self.assertEqual([c[0] for c in http.calls], ['GET'])

    def test_transient_poll_failure_does_not_repeat_the_hook(self):
        http = self.http([{'revision': 'old'}, {'job': {'id': 'job'}},
                          Reply(503, b'', {}), {'revision': 'new'}])
        self.assertEqual(deploy_site('new', self.hook, self.site, http=http, pause=lambda _: None), 'updated')
        self.assertEqual([c[0] for c in http.calls], ['GET', 'POST', 'GET', 'GET'])

    def test_failed_build_retries_on_next_run_without_new_data(self):
        http = self.http([{'revision': 'old'}, {'job': {'id': 'job'}}, {'revision': 'old'}])
        with self.assertRaisesRegex(SyncError, 'next sync will retry'):
            deploy_site('new', self.hook, self.site, http=http, pause=lambda _: None, attempts=1)
        second = self.http([{'revision': 'old'}, {'job': {'id': 'job2'}}, {'revision': 'new'}])
        self.assertEqual(deploy_site('new', self.hook, self.site, http=second, pause=lambda _: None), 'updated')
        self.assertEqual(second.calls[1][0], 'POST')
        self.assertFalse(second.calls[1][2]['retry'])
    def test_changed_references_require_deployment_even_at_same_revision(self):
        http = self.http([{'revision': 'same', 'references': 'old'}, {'job': {'id': 'job'}},
                          {'revision': 'same', 'references': 'new'}])
        self.assertEqual(deploy_site('same', self.hook, self.site, http=http, pause=lambda _: None,
                                     expected_files={'references': 'new'}), 'updated')
    def test_hook_errors_omit_secret_address_and_body(self):
        class HTTP:
            def request(self, method, *args, **kwargs):
                return Reply(403 if method == 'POST' else 404, b'secret response', {})
        with self.assertRaisesRegex(SyncError, '^Vercel deployment trigger returned HTTP 403$'):
            deploy_site('new', self.hook, self.site, http=HTTP())


if __name__ == '__main__':
    unittest.main()
