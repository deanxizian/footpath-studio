import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/stryd'))
from client import Reply, SyncError
from publication import deploy_site
from sync import require_current_main


class MainRevisionTests(unittest.TestCase):
    def test_main_revision_guard(self):
        class Git:
            def call(self, method, path):
                return {'object': {'sha': 'b' * 40}}
        require_current_main(Git(), 'b' * 40)
        with self.assertRaisesRegex(SyncError, 'Main changed'):
            require_current_main(Git(), 'a' * 40)
        with self.assertRaisesRegex(SyncError, 'checked-out'):
            require_current_main(Git(), None)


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
                return Reply(200, json.dumps(value).encode(), {})
        return Client()
    def test_current_data_does_not_trigger_deployment(self):
        http = self.http([{'revision': 'new'}])
        self.assertEqual(deploy_site('new', self.hook, self.site, http=http), 'current')
        self.assertEqual([c[0] for c in http.calls], ['GET'])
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
