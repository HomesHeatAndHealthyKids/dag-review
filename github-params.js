export class GitHubParams {
  // ═════════════════════════════════════════════════════════════════════════════
  // ── Expert-feedback layer (GitHub Issues integration) ────────────────────────
  // ═════════════════════════════════════════════════════════════════════════════
  // To deploy: set Owner and Repo to your GitHub username and repository in the JSON file.
  // The repo must be public, and issues must be enabled. Suggested labels (create
  // them once in the repo's Issues → Labels tab): edge, node, general,
  // add-edge, remove-edge, reverse-edge.

  // This class manages the GitHub Repo and the list of issues stored on GitHub  
 
  // GitHub Repo Parameters
  Owner = 'GH_Owner';
  Repo = 'GH_Repo';
  Label = 'GH_Label';
 
  // GitHub List of issues
  edges = {}      // keyed by 'S-T'  → { issues: [{number,title,url,up,down,state}], up, down }
  nodes = {}      // keyed by node id
  general = []   // issues with no edge/node target
  loaded = false
  error = null

  constructor(data){
    this.Owner = data.githubParams.Owner;   
    this.Repo  = data.githubParams.Repo;             
    this.Label = data.githubParams.Label;   
  };

  // list of issues
  issueUrl()
  {
     return `https://api.github.com/repos/${this.Owner}/${this.Repo}/issues`
                + `?state=all&labels=${encodeURIComponent(this.Label)}&per_page=100`;
  };

  // Build a pre-filled GitHub issue URL.
  newIssueUrl({ title, body, labels }) {
    const params = new URLSearchParams();
    params.set('title', title);
    if (body)   params.set('body', body);
    if (labels) params.set('labels', [this.Label, ...labels].join(','));
    return `https://github.com/${this.Owner}/${this.Repo}/issues/new?${params.toString()}`;
  };
  
  // link to docs at GitHub
  graphDocUrl(doc_title){
    return `https://github.com/${this.Owner}/${this.Repo}/blob/main/docs/${doc_title}`
  };
  
  // main repo URL
  repoUrl(){
    return `https://github.com/${this.Owner}/${this.Repo}`
  };

  // Parse an issue title like "[edge] EC -> HEE: ..." or "[node] HEE: ..."
  // Returns { kind, key } or null.
  #parseIssueTitle(title) {
    const edgeMatch = title.match(/^\s*\[edge\]\s*([A-Za-z_]+)\s*(?:->|→)\s*([A-Za-z_]+)/);
    if (edgeMatch) return { kind: 'edge', key: `${edgeMatch[1]}-${edgeMatch[2]}` };
    const nodeMatch = title.match(/^\s*\[node\]\s*([A-Za-z_]+)/);
    if (nodeMatch) return { kind: 'node', key: nodeMatch[1] };
    if (/^\s*\[general\]/i.test(title)) return { kind: 'general', key: null };
    return null;
  }

  setFbStatus(state, text) {
    const el = document.getElementById('fb-status');
    if (!el) return;
    el.classList.remove('ok', 'err');
    if (state === 'ok')  el.classList.add('ok');
    if (state === 'err') el.classList.add('err');
    el.querySelector('.txt').textContent = text;
  }

  // Fetch the list of issues from Github
  async fetchFeedback(nodeSel, doc) {
   if (this.Owner === 'YOUR_GITHUB_USERNAME') {
      this.setFbStatus('err', 'feedback: not configured');
      this.error = 'GH_OWNER not configured';
      return;
    }
    this.setFbStatus('', 'feedback: loading…');
    try {
      // GitHub REST API: list all issues with our label, paginated up to 100/page.
      // Closed issues are included so resolved discussions remain visible.
      const url = this.issueUrl();
      const res = await fetch(url, { headers: { 'Accept': 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const issues = await res.json();

      for (const issue of issues) {
        if (issue.pull_request) continue;  // skip PRs
        const parsed = this.#parseIssueTitle(issue.title);
        if (!parsed) continue;
        const up   = (issue.reactions && issue.reactions['+1'])   || 0;
        const down = (issue.reactions && issue.reactions['-1'])   || 0;
        const entry = {
          number: issue.number,
          title:  issue.title,
          url:    issue.html_url,
          state:  issue.state,
          up, down,
          labels: (issue.labels || []).map(l => l.name),
        };
        if (parsed.kind === 'edge') {
          if (!this.edges[parsed.key]) this.edges[parsed.key] = { issues: [], up: 0, down: 0 };
          this.edges[parsed.key].issues.push(entry);
          this.edges[parsed.key].up   += up;
          this.edges[parsed.key].down += down;
        } else if (parsed.kind === 'node') {
          if (!this.nodes[parsed.key]) this.nodes[parsed.key] = { issues: [], up: 0, down: 0 };
          this.nodes[parsed.key].issues.push(entry);
          this.nodes[parsed.key].up   += up;
          this.nodes[parsed.key].down += down;
        } else {
          this.general.push(entry);
        }
      }
      this.loaded = true;
      const total = issues.filter(i => !i.pull_request).length;
      this.setFbStatus('ok', `feedback: ${total} issue${total === 1 ? '' : 's'}`);
      this.renderIssueBadges(nodeSel, doc);
    } catch (e) {
      this.error = e.message;
      this.setFbStatus('err', 'feedback: offline');
      console.warn('Could not fetch GitHub issues:', e);
    }
  }

     #escapeHtml(str) {
        return String(str).replace(/[&<>"']/g, c => ({
        '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
        }[c]));
    }

    getNodeFeedback(nodeId, causal_dag) {
    if (!this.loaded && !this.error) {
      return `<div class="fb-sec">Expert feedback</div><div class="fb-loading">Loading…</div>`;
    }
    if (this.error) {
      return `<div class="fb-sec">Expert feedback</div>
              <div class="fb-error">Cannot reach GitHub. Try again later.</div>`;
    }
    const data = this.nodes[nodeId];
    const issueList = data ? data.issues : [];
    const up = data ? data.up : 0, down = data ? data.down : 0;
    const summary = issueList.length
      ? `<span class="up">👍 ${up}</span><span class="down">👎 ${down}</span>
        <span style="color:#8a92b8">· ${issueList.length} thread${issueList.length === 1 ? '' : 's'}</span>`
      : `<span class="none">No feedback yet on this node.</span>`;
    const list = issueList.slice(0, 5).map(i => `
      <a class="fb-issue" href="${i.url}" target="_blank" rel="noopener">
        <span class="ttl">#${i.number} · ${this.#escapeHtml(i.title)}</span>
        <span class="meta"><span class="u">👍 ${i.up}</span><span class="d">👎 ${i.down}</span>${i.state === 'closed' ? '<span style="color:#8a92b8">closed</span>' : ''}</span>
      </a>`).join('');
    const fullName = causal_dag.getName(nodeId);
    const commentBody = `**Node:** ${fullName} (\`${nodeId}\`)\n\n**Your comment:**\n\n\n---\n*Please react with 👍 to support, 👎 to decline once the discussion has settled.*\n`;
    const proposeEdgeBody = `**Propose a new edge involving:** ${fullName} (\`${nodeId}\`)\n\n**Direction (X → Y):**\n\n**Justification (mechanism, citation if any):**\n\n\n---\n*Please react with 👍 to support, 👎 to decline once the discussion has settled.*\n`;
    return `
      <div class="fb-sec">Expert feedback</div>
      <div class="fb-summary">${summary}</div>
      ${list}
      <div class="fb-actions">
        <a class="fb-btn primary" target="_blank" rel="noopener"
          href="${this.newIssueUrl({
            title: `[node] ${nodeId}: `,
            body: commentBody,
            labels: ['node']
          })}">Comment on node</a>
        <a class="fb-btn" target="_blank" rel="noopener"
          href="${this.newIssueUrl({
            title: `[node] ${nodeId}: propose new edge involving this node`,
            body: proposeEdgeBody,
            labels: ['node', 'add-edge']
          })}">Propose new edge</a>
      </div>
    `;
    };

  getEdgeFeedback(s, t, causal_dag) {
    if (!this.loaded && !this.error) {
      return `<div class="fb-sec">Expert feedback</div><div class="fb-loading">Loading…</div>`;
    }
    if (this.error) {
      return `<div class="fb-sec">Expert feedback</div>
              <div class="fb-error">Cannot reach GitHub. Try again later.</div>`;
    }
    const key = `${s}-${t}`;
    const data = this.edges[key];
    const issueList = data ? data.issues : [];
    const up = data ? data.up : 0, down = data ? data.down : 0;
    const summary = issueList.length
      ? `<span class="up">👍 ${up}</span><span class="down">👎 ${down}</span>
        <span style="color:#8a92b8">· ${issueList.length} thread${issueList.length === 1 ? '' : 's'}</span>`
      : `<span class="none">No feedback yet on this edge.</span>`;
    const list = issueList.slice(0, 5).map(i => `
      <a class="fb-issue" href="${i.url}" target="_blank" rel="noopener">
        <span class="ttl">#${i.number} · ${this.#escapeHtml(i.title)}</span>
        <span class="meta"><span class="u">👍 ${i.up}</span><span class="d">👎 ${i.down}</span>${i.state === 'closed' ? '<span style="color:#8a92b8">closed</span>' : ''}</span>
      </a>`).join('');
    const sName = causal_dag.getName(s), tName = causal_dag.getName(t);
    const commentBody = `**Edge:** ${sName} → ${tName} (\`${s} → ${t}\`)\n\n**Your comment:**\n\n\n---\n*Please react with 👍 to support, 👎 to decline once the discussion has settled.*\n`;
    const removeBody = `**Edge proposed for removal:** ${sName} → ${tName} (\`${s} → ${t}\`)\n\n**Reason this edge should be removed (no causal mechanism, weak evidence, confounding by a node already in the DAG, etc.):**\n\n\n---\n*Please react with 👍 to support removal, 👎 to keep the edge.*\n`;
    const reverseBody = `**Edge proposed for reversal:** currently ${sName} → ${tName}; propose ${tName} → ${sName} (\`${t} → ${s}\`)\n\n**Reason the direction should be reversed (temporal ordering, mechanism, etc.):**\n\n\n---\n*Please react with 👍 to support reversal, 👎 to keep the current direction.*\n`;
    return `
      <div class="fb-sec">Expert feedback</div>
      <div class="fb-summary">${summary}</div>
      ${list}
      <div class="fb-actions">
        <a class="fb-btn primary" target="_blank" rel="noopener"
          href="${this.newIssueUrl({
            title: `[edge] ${s} -> ${t}: `,
            body: commentBody,
            labels: ['edge']
          })}">Comment</a>
        <a class="fb-btn" target="_blank" rel="noopener"
          href="${this.newIssueUrl({
            title: `[edge] ${s} -> ${t}: propose removal`,
            body: removeBody,
            labels: ['edge', 'remove-edge']
          })}">Propose removal</a>
        <a class="fb-btn" target="_blank" rel="noopener"
          href="${this.newIssueUrl({
            title: `[edge] ${s} -> ${t}: propose reversal`,
            body: reverseBody,
            labels: ['edge', 'reverse-edge']
          })}">Propose reversal</a>
      </div>
    `;
  };

  // Draw small yellow badges on nodes that have open feedback. Edge badges
  // are intentionally omitted because the force simulation moves edge midpoints
  // every tick, which would require expensive per-tick badge repositioning and
  // add visual noise. Edges surface their feedback when clicked instead.
  renderIssueBadges(nodeSel, doc) {
    if (!this.loaded) return;
    if (!nodeSel) return;  // SVG not ready
    // Remove existing badges first (this function is idempotent)
    nodeSel.selectAll('.issue-badge-group').remove();

    nodeSel.each(function(d) {
      const data = this.nodes[d.id];
      if (!data || data.issues.length === 0) return;
      const g = d3.select(doc).append('g').attr('class', 'issue-badge-group')
        .attr('transform', `translate(20, -20)`);
      g.append('circle').attr('class', 'issue-badge').attr('r', 8);
      g.append('text').attr('class', 'issue-badge-text').text(data.issues.length);
    });
  }
  
  // Set the list of links for GitHub on the About page
  setGithubLinks(){
      const txtElem = document.getElementById('about_txt');
      if (txtElem)
      {
        txtElem.innerHTML  = `This version of their DAG code uses a JSON file to store all elements of the DAG. Updating the JSON will update the DAG.  
                              DAG source code is available at <a href="${this.repoUrl()}" target="_blank">GitHub</a>. 
                              A static version of the documentation can be found at <a href="${this.graphDocUrl("graph-documentation.md")}" target="_blank">Graph Documentation</a>`
      }
      else 
      {
        console.error("Header text element not found")
      }
    };


};