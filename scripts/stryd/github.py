"""Small, redacted GitHub API client. Authentication never goes in a URL."""
import re

from client import HTTP, SyncError, as_json


class GitHub:
    def __init__(self, repo, token, http=None):
        if not re.fullmatch(r'[\w.-]+/[\w.-]+', repo or '') or not token:
            raise SyncError('Configure GITHUB_REPOSITORY and GH_TOKEN')
        self.repo, self.token = repo, token
        self.http = http or HTTP()
        self.prefix = '/repos/' + repo

    def request(self, method, path, body=None):
        return self.http.request(method, 'https://api.github.com' + self.prefix + path,
            {'Authorization': 'Bearer ' + self.token, 'Accept': 'application/vnd.github+json',
             'X-GitHub-Api-Version': '2022-11-28'}, json_body=body, retry=method == 'GET')

    def call(self, method, path, body=None, allowed=(200,)):
        reply = self.request(method, path, body)
        if reply.status == 204 and 204 in allowed:
            return None
        return as_json(reply, 'GitHub', allowed)
