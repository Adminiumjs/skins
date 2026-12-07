// The few GitHub API calls the trusted review job makes, with caps. The token is the job's own
// GITHUB_TOKEN (contents: read, pull-requests: write, statuses: write).
const API = 'https://api.github.com';
const JSON_MAX = 8 * 1024 * 1024;

export function github({ token, repo, fetchImpl = fetch, api = API }) {
  async function call(method, path, body) {
    const res = await fetchImpl(`${api}${path}`, {
      method,
      redirect: 'error',
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'adminiumjs-skins', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    if (text.length > JSON_MAX) throw new Error(`${method} ${path}: the answer is too large`);
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
    return text === '' ? null : JSON.parse(text);
  }
  const base = `/repos/${repo}`;
  return {
    pull: (n) => call('GET', `${base}/pulls/${n}`),
    pullsFor: (owner, branch) => call('GET', `${base}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=10`),
    async files(n) {
      const out = [];
      for (let page = 1; page <= 30; page += 1) {
        const batch = await call('GET', `${base}/pulls/${n}/files?per_page=100&page=${page}`);
        out.push(...batch);
        if (batch.length < 100) return out;
      }
      throw new Error('the pull request changes more than 3,000 files');
    },
    commits: (n) => call('GET', `${base}/pulls/${n}/commits?per_page=100`),
    tree: (sha) => call('GET', `${base}/git/trees/${sha}?recursive=1`),
    blob: (sha) => call('GET', `${base}/git/blobs/${sha}`),
    exists: async (path, ref) => {
      try {
        await call('GET', `${base}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
        return true;
      } catch (err) {
        if (/HTTP 404/.test(err.message)) return false;
        throw err;
      }
    },
    comments: (n) => call('GET', `${base}/issues/${n}/comments?per_page=100`),
    comment: (n, body) => call('POST', `${base}/issues/${n}/comments`, { body }),
    editComment: (id, body) => call('PATCH', `${base}/issues/comments/${id}`, { body }),
    status: (sha, state, description, targetUrl) =>
      call('POST', `${base}/statuses/${sha}`, { state, context: 'skins/review', description: description.slice(0, 140), ...(targetUrl ? { target_url: targetUrl } : {}) }),
  };
}
