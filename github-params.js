export class GitHubParams {
  constructor(data) {
    const params = data.githubParams || {};
    this.Owner = params.Owner;
    this.Repo = params.Repo;
    this.Label = params.Label;
    this.edges = {};
    this.nodes = {};
    this.general = [];
    this.loaded = false;
    this.error = null;
  }

  issueUrl() {
    return `https://api.github.com/repos/${this.Owner}/${this.Repo}/issues`
      + `?state=all&labels=${encodeURIComponent(this.Label)}&per_page=100`;
  }

  newIssueUrl({ title, body, labels }) {
    const params = new URLSearchParams({ title });
    if (body) params.set('body', body);
    if (labels) params.set('labels', [this.Label, ...labels].join(','));
    return `https://github.com/${this.Owner}/${this.Repo}/issues/new?${params}`;
  }

  graphDocUrl(docTitle) {
    return `https://github.com/${this.Owner}/${this.Repo}/blob/main/docs/${docTitle}`;
  }

  repoUrl() {
    return `https://github.com/${this.Owner}/${this.Repo}`;
  }

  #parseIssueTitle(title) {
    const edge = title.match(/^\s*\[edge\]\s*([A-Za-z_]+)\s*(?:->|→)\s*([A-Za-z_]+)/);
    if (edge) return { kind: 'edge', key: `${edge[1]}-${edge[2]}` };
    const node = title.match(/^\s*\[node\]\s*([A-Za-z_]+)/);
    if (node) return { kind: 'node', key: node[1] };
    if (/^\s*\[general\]/i.test(title)) return { kind: 'general', key: null };
    return null;
  }

  async fetchFeedback() {
    this.edges = {};
    this.nodes = {};
    this.general = [];
    this.loaded = false;
    this.error = null;

    try {
      const response = await fetch(this.issueUrl(), {
        headers: { Accept: 'application/vnd.github+json' }
      });
      if (!response.ok) throw new Error(`GitHub API request failed: HTTP ${response.status}`);
      const issues = await response.json();

      for (const issue of issues) {
        if (issue.pull_request) continue;
        const parsed = this.#parseIssueTitle(issue.title);
        if (!parsed) continue;
        const entry = {
          number: issue.number,
          title: issue.title,
          url: issue.html_url,
          state: issue.state,
          up: issue.reactions?.['+1'] || 0,
          down: issue.reactions?.['-1'] || 0,
          labels: (issue.labels || []).map(label => label.name)
        };
        if (parsed.kind === 'general') {
          this.general.push(entry);
          continue;
        }
        const collection = parsed.kind === 'edge' ? this.edges : this.nodes;
        collection[parsed.key] ||= { issues: [], up: 0, down: 0 };
        collection[parsed.key].issues.push(entry);
        collection[parsed.key].up += entry.up;
        collection[parsed.key].down += entry.down;
      }
      this.loaded = true;
    } catch (error) {
      this.error = error.message;
      console.warn('Could not fetch GitHub issues:', error);
    }
    return this;
  }
}
