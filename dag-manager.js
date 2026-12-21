// ── Edge rationale (parsed from dag-data.json) ───────────────────────────────

let EDGE_RATIONALE, DOMAINS, FULL_NAMES, NODE_INFO, LAYERS, DISPLAY, ADJ, EXPOSURE_NODE, OUTCOME_NODE, EXCLUDED_EDGES, PLAUSIBLE_BIDIRECTIONAL_EDGES, rawEdges, GH_OWNER, GH_REPO, GH_LABEL, CHART_PARAMS;

function createNodeNameMap(data) {
  return Object.entries(data).reduce((accumulator, [nodeKey, nodeValue]) => {
    accumulator[nodeKey] = nodeValue.name;
    return accumulator;
  }, {});
};

function createNodeDisplayMap(data) {
  return Object.entries(data).reduce((accumulator, [nodeKey, nodeValue]) => {
    accumulator[nodeKey] = nodeValue.display_name;
    return accumulator;
  }, {});
};

function createLayersList(nodeInfo) {
  // Create an object to hold arrays for each layer index
  const layersMap = {};

  // Iterate over each node in the nodeInfo dictionary
  for (const [nodeId, data] of Object.entries(nodeInfo)) {
    const layerIndex = data.layer;
    
    // Initialize the array for this layer if it doesn't exist
    if (!layersMap[layerIndex]) {
      layersMap[layerIndex] = [];
    }
    
    // Add the node ID to the corresponding layer array
    layersMap[layerIndex].push(nodeId);
  }

  // Get the maximum layer index to ensure we create a contiguous array
  const maxLayer = Math.max(...Object.keys(layersMap).map(Number));
  
  // Convert the map object into a sorted array of arrays
  const layersList = [];
  for (let i = 0; i <= maxLayer; i++) {
    // If a layer has no nodes (gap in data), push an empty array or skip as needed
    layersList.push(layersMap[i] || []);
  }

  return layersList;
};


function get_edge_list(edgeInfo) {
  return Object.keys(edgeInfo).map(key => {
    // Normalize the separator: replace any single dash or arrow variation with a standard splitter
    // This handles both "A->B" and the potential "A-B" typo in your data
    const normalizedKey = key.replace(/->|–|—/, '|').replace('-', '|');
    
    const parts = normalizedKey.split('|');
    
    // Ensure we only return valid pairs if the split worked correctly
    if (parts.length === 2) {
      return [parts[0].trim(), parts[1].trim()];
    }
    
    // Fallback or error handling if a key doesn't match expected format
    console.warn(`Could not parse edge key: ${key}`);
    return null;
  }).filter(item => item !== null); // Remove any nulls from failed parses
};

// build a list of domains with the nodes that satisfy that role
function build_domain_dict(roles, nodeInfo) {
  // Initialize the result object with keys from the roles dictionary
  const domainDict = {};
  
  for (const [roleName, color] of Object.entries(roles)) {
    domainDict[roleName] = {
      color: color,
      nodes: []
    };
  }

  // Iterate over each node in nodeInfo to populate the nodes arrays
  for (const [nodeId, nodeData] of Object.entries(nodeInfo)) {
    const role = nodeData.role;
    
    // Only add if the role exists in our roles dictionary
    if (domainDict.hasOwnProperty(role)) {
      domainDict[role].nodes.push(nodeId);
    }
  }

  return domainDict;
};

// ── Load the DAG (parsed from dag-data.json) ───────────────────────────────L

async function loadData() {
  try {
    // Replace with your actual GitHub Pages URL
    const response = await fetch('dag-data.json');
    
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    
    const data = await response.json();

    // Assign data to your global constants
    EDGE_RATIONALE = data.edgeInfo;
    DOMAINS = build_domain_dict(data.roles, data.nodeInfo);
    FULL_NAMES = createNodeNameMap(data.nodeInfo);
    NODE_INFO = data.nodeInfo;
    LAYERS = createLayersList(data.nodeInfo);
    DISPLAY = createNodeDisplayMap(data.nodeInfo);
    EXCLUDED_EDGES = data.excludedEdges;
    PLAUSIBLE_BIDIRECTIONAL_EDGES = data.plausibleBidirectionalEdges;
    EXPOSURE_NODE = DOMAINS.Exposure.nodes[0];  // Assuming there's only one exposure node
    OUTCOME_NODE = DOMAINS.Outcome.nodes[0];  // Assuming there's only one outcome node
    
    // Convert the array back to a Set if your logic depends on it being a Set
    ADJ = new Set(data.adj); 
    
    rawEdges = get_edge_list(EDGE_RATIONALE);

    GH_OWNER = data.githubParams.Owner;   
    GH_REPO  = data.githubParams.Repo;             
    GH_LABEL = data.githubParams.Label;    

    CHART_PARAMS = data.chartParams;      

    // Initialize your visualization only after data is loaded
    initVisualization(); 

  } catch (error) {
    console.error("Failed to load graph data:", error);
  }
}

// Call the function
loadData();

function initVisualization() {
  // Your existing D3 code goes here, now using the loaded variables
    // ── Node / link objects ───────────────────────────────────────────────────────
  const nodeColor  = {};
  const nodeDomain = {};
  for (const [dom, info] of Object.entries(DOMAINS))
    for (const n of info.nodes) { nodeColor[n] = info.color; nodeDomain[n] = dom; }

  const W    = document.getElementById('svg-container').clientWidth;
  const HSVG = document.getElementById('svg-container').clientHeight;
  const XS   = W    / (LAYERS.length + 1);
  const YS   = HSVG / 8;

  const nodeById = {};
  const nodes = Object.keys(FULL_NAMES).map(id => {
    let lx = 0, lyRel = 0;
    for (let i = 0; i < LAYERS.length; i++) {
      const idx = LAYERS[i].indexOf(id);
      if (idx !== -1) { lx = i; lyRel = idx - (LAYERS[i].length - 1) / 2; break; }
    }
    const obj = { id, x: (lx + 1) * XS, y: HSVG / 2 + lyRel * YS,
                  color: nodeColor[id], domain: nodeDomain[id], inAdj: ADJ.has(id) };
    nodeById[id] = obj;
    return obj;
  });

  const links = rawEdges.map(([s, t]) => ({ source: s, target: t }));

  // ═════════════════════════════════════════════════════════════════════════════
  // ── Expert-feedback layer (GitHub Issues integration) ────────────────────────
  // ═════════════════════════════════════════════════════════════════════════════
  // To deploy: set Owner and Repo to your GitHub username and repository in the JSON file.
  // The repo must be public, and issues must be enabled. Suggested labels (create
  // them once in the repo's Issues → Labels tab): edge, node, general,
  // add-edge, remove-edge, reverse-edge.

  const FEEDBACK = {
    edges: {},      // keyed by 'S-T'  → { issues: [{number,title,url,up,down,state}], up, down }
    nodes: {},      // keyed by node id
    general: [],    // issues with no edge/node target
    loaded: false,
    error: null,
  };

  // Parse an issue title like "[edge] EC -> HEE: ..." or "[node] HEE: ..."
  // Returns { kind, key } or null.
  function parseIssueTitle(title) {
    const edgeMatch = title.match(/^\s*\[edge\]\s*([A-Za-z_]+)\s*(?:->|→)\s*([A-Za-z_]+)/);
    if (edgeMatch) return { kind: 'edge', key: `${edgeMatch[1]}-${edgeMatch[2]}` };
    const nodeMatch = title.match(/^\s*\[node\]\s*([A-Za-z_]+)/);
    if (nodeMatch) return { kind: 'node', key: nodeMatch[1] };
    if (/^\s*\[general\]/i.test(title)) return { kind: 'general', key: null };
    return null;
  }

  function setFbStatus(state, text) {
    const el = document.getElementById('fb-status');
    if (!el) return;
    el.classList.remove('ok', 'err');
    if (state === 'ok')  el.classList.add('ok');
    if (state === 'err') el.classList.add('err');
    el.querySelector('.txt').textContent = text;
  }

  async function fetchFeedback() {
    if (GH_OWNER === 'YOUR_GITHUB_USERNAME') {
      setFbStatus('err', 'feedback: not configured');
      FEEDBACK.error = 'GH_OWNER not configured';
      return;
    }
    setFbStatus('', 'feedback: loading…');
    try {
      // GitHub REST API: list all issues with our label, paginated up to 100/page.
      // Closed issues are included so resolved discussions remain visible.
      const url = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/issues`
                + `?state=all&labels=${encodeURIComponent(GH_LABEL)}&per_page=100`;
      const res = await fetch(url, { headers: { 'Accept': 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const issues = await res.json();

      for (const issue of issues) {
        if (issue.pull_request) continue;  // skip PRs
        const parsed = parseIssueTitle(issue.title);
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
          if (!FEEDBACK.edges[parsed.key]) FEEDBACK.edges[parsed.key] = { issues: [], up: 0, down: 0 };
          FEEDBACK.edges[parsed.key].issues.push(entry);
          FEEDBACK.edges[parsed.key].up   += up;
          FEEDBACK.edges[parsed.key].down += down;
        } else if (parsed.kind === 'node') {
          if (!FEEDBACK.nodes[parsed.key]) FEEDBACK.nodes[parsed.key] = { issues: [], up: 0, down: 0 };
          FEEDBACK.nodes[parsed.key].issues.push(entry);
          FEEDBACK.nodes[parsed.key].up   += up;
          FEEDBACK.nodes[parsed.key].down += down;
        } else {
          FEEDBACK.general.push(entry);
        }
      }
      FEEDBACK.loaded = true;
      const total = issues.filter(i => !i.pull_request).length;
      setFbStatus('ok', `feedback: ${total} issue${total === 1 ? '' : 's'}`);
      renderIssueBadges();
    } catch (e) {
      FEEDBACK.error = e.message;
      setFbStatus('err', 'feedback: offline');
      console.warn('Could not fetch GitHub issues:', e);
    }
  }

  // Build a pre-filled GitHub issue URL.
  function newIssueUrl({ title, body, labels }) {
    const params = new URLSearchParams();
    params.set('title', title);
    if (body)   params.set('body', body);
    if (labels) params.set('labels', [GH_LABEL, ...labels].join(','));
    return `https://github.com/${GH_OWNER}/${GH_REPO}/issues/new?${params.toString()}`;
  }

  // HTML for the feedback section of a node panel.
  function renderNodeFeedback(nodeId) {
    if (!FEEDBACK.loaded && !FEEDBACK.error) {
      return `<div class="fb-sec">Expert feedback</div><div class="fb-loading">Loading…</div>`;
    }
    if (FEEDBACK.error) {
      return `<div class="fb-sec">Expert feedback</div>
              <div class="fb-error">Cannot reach GitHub. Try again later.</div>`;
    }
    const data = FEEDBACK.nodes[nodeId];
    const issueList = data ? data.issues : [];
    const up = data ? data.up : 0, down = data ? data.down : 0;
    const summary = issueList.length
      ? `<span class="up">👍 ${up}</span><span class="down">👎 ${down}</span>
        <span style="color:#8a92b8">· ${issueList.length} thread${issueList.length === 1 ? '' : 's'}</span>`
      : `<span class="none">No feedback yet on this node.</span>`;
    const list = issueList.slice(0, 5).map(i => `
      <a class="fb-issue" href="${i.url}" target="_blank" rel="noopener">
        <span class="ttl">#${i.number} · ${escapeHtml(i.title)}</span>
        <span class="meta"><span class="u">👍 ${i.up}</span><span class="d">👎 ${i.down}</span>${i.state === 'closed' ? '<span style="color:#8a92b8">closed</span>' : ''}</span>
      </a>`).join('');
    const fullName = FULL_NAMES[nodeId];
    const commentBody = `**Node:** ${fullName} (\`${nodeId}\`)\n\n**Your comment:**\n\n\n---\n*Please react with 👍 to support, 👎 to decline once the discussion has settled.*\n`;
    const proposeEdgeBody = `**Propose a new edge involving:** ${fullName} (\`${nodeId}\`)\n\n**Direction (X → Y):**\n\n**Justification (mechanism, citation if any):**\n\n\n---\n*Please react with 👍 to support, 👎 to decline once the discussion has settled.*\n`;
    return `
      <div class="fb-sec">Expert feedback</div>
      <div class="fb-summary">${summary}</div>
      ${list}
      <div class="fb-actions">
        <a class="fb-btn primary" target="_blank" rel="noopener"
          href="${newIssueUrl({
            title: `[node] ${nodeId}: `,
            body: commentBody,
            labels: ['node']
          })}">Comment on node</a>
        <a class="fb-btn" target="_blank" rel="noopener"
          href="${newIssueUrl({
            title: `[node] ${nodeId}: propose new edge involving this node`,
            body: proposeEdgeBody,
            labels: ['node', 'add-edge']
          })}">Propose new edge</a>
      </div>
    `;
  }

  // HTML for the feedback section of an edge panel.
  function renderEdgeFeedback(s, t) {
    if (!FEEDBACK.loaded && !FEEDBACK.error) {
      return `<div class="fb-sec">Expert feedback</div><div class="fb-loading">Loading…</div>`;
    }
    if (FEEDBACK.error) {
      return `<div class="fb-sec">Expert feedback</div>
              <div class="fb-error">Cannot reach GitHub. Try again later.</div>`;
    }
    const key = `${s}-${t}`;
    const data = FEEDBACK.edges[key];
    const issueList = data ? data.issues : [];
    const up = data ? data.up : 0, down = data ? data.down : 0;
    const summary = issueList.length
      ? `<span class="up">👍 ${up}</span><span class="down">👎 ${down}</span>
        <span style="color:#8a92b8">· ${issueList.length} thread${issueList.length === 1 ? '' : 's'}</span>`
      : `<span class="none">No feedback yet on this edge.</span>`;
    const list = issueList.slice(0, 5).map(i => `
      <a class="fb-issue" href="${i.url}" target="_blank" rel="noopener">
        <span class="ttl">#${i.number} · ${escapeHtml(i.title)}</span>
        <span class="meta"><span class="u">👍 ${i.up}</span><span class="d">👎 ${i.down}</span>${i.state === 'closed' ? '<span style="color:#8a92b8">closed</span>' : ''}</span>
      </a>`).join('');
    const sName = FULL_NAMES[s], tName = FULL_NAMES[t];
    const commentBody = `**Edge:** ${sName} → ${tName} (\`${s} → ${t}\`)\n\n**Your comment:**\n\n\n---\n*Please react with 👍 to support, 👎 to decline once the discussion has settled.*\n`;
    const removeBody = `**Edge proposed for removal:** ${sName} → ${tName} (\`${s} → ${t}\`)\n\n**Reason this edge should be removed (no causal mechanism, weak evidence, confounding by a node already in the DAG, etc.):**\n\n\n---\n*Please react with 👍 to support removal, 👎 to keep the edge.*\n`;
    const reverseBody = `**Edge proposed for reversal:** currently ${sName} → ${tName}; propose ${tName} → ${sName} (\`${t} → ${s}\`)\n\n**Reason the direction should be reversed (temporal ordering, mechanism, etc.):**\n\n\n---\n*Please react with 👍 to support reversal, 👎 to keep the current direction.*\n`;
    return `
      <div class="fb-sec">Expert feedback</div>
      <div class="fb-summary">${summary}</div>
      ${list}
      <div class="fb-actions">
        <a class="fb-btn primary" target="_blank" rel="noopener"
          href="${newIssueUrl({
            title: `[edge] ${s} -> ${t}: `,
            body: commentBody,
            labels: ['edge']
          })}">Comment</a>
        <a class="fb-btn" target="_blank" rel="noopener"
          href="${newIssueUrl({
            title: `[edge] ${s} -> ${t}: propose removal`,
            body: removeBody,
            labels: ['edge', 'remove-edge']
          })}">Propose removal</a>
        <a class="fb-btn" target="_blank" rel="noopener"
          href="${newIssueUrl({
            title: `[edge] ${s} -> ${t}: propose reversal`,
            body: reverseBody,
            labels: ['edge', 'reverse-edge']
          })}">Propose reversal</a>
      </div>
    `;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    }[c]));
  }

  // Draw small yellow badges on nodes that have open feedback. Edge badges
  // are intentionally omitted because the force simulation moves edge midpoints
  // every tick, which would require expensive per-tick badge repositioning and
  // add visual noise. Edges surface their feedback when clicked instead.
  function renderIssueBadges() {
    if (!window.__nodeSel) return;  // SVG not ready
    // Remove existing badges first (this function is idempotent)
    window.__nodeSel.selectAll('.issue-badge-group').remove();

    window.__nodeSel.each(function(d) {
      const data = FEEDBACK.nodes[d.id];
      if (!data || data.issues.length === 0) return;
      const g = d3.select(this).append('g').attr('class', 'issue-badge-group')
        .attr('transform', `translate(20, -20)`);
      g.append('circle').attr('class', 'issue-badge').attr('r', 8);
      g.append('text').attr('class', 'issue-badge-text').text(data.issues.length);
    });
  }

  // Kick off the fetch as soon as the DOM is ready (the rest of the script
  // runs immediately after this; the fetch resolves asynchronously).
  fetchFeedback();
  // ═════════════════════════════════════════════════════════════════════════════

  // ── Domain toggle buttons ─────────────────────────────────────────────────────
  const hiddenDomains = new Set();
  const ctrlBar = document.getElementById('toolbar');
  for (const [dom, info] of Object.entries(DOMAINS)) {
    const btn = document.createElement('button');
    btn.className   = 'btn domain-btn active';
    btn.style.borderLeftColor = info.color;
    btn.textContent = dom;
    btn.dataset.dom = dom;
    btn.addEventListener('click', () => {
      hiddenDomains.has(dom) ? hiddenDomains.delete(dom) : hiddenDomains.add(dom);
      btn.classList.toggle('active', !hiddenDomains.has(dom));
      applyFilter();
    });
    ctrlBar.appendChild(btn);
  }

  // ── SVG / zoom ────────────────────────────────────────────────────────────────
  const svg  = d3.select('#dag');
  const root = svg.append('g');

  const zoomBehavior = d3.zoom().scaleExtent([0.15, 4]).on('zoom', e => root.attr('transform', e.transform));
  svg.call(zoomBehavior);

  // Arrow markers
  const defs = svg.append('defs');
  const mkArrow = (id, col) =>
    defs.append('marker').attr('id', id)
      .attr('viewBox','0 -4 10 8').attr('refX', 10).attr('refY', 0)
      .attr('markerWidth', 6).attr('markerHeight', 6).attr('orient', 'auto')
      .append('path').attr('d','M0,-4L10,0L0,4').attr('fill', col);
  mkArrow('ar-def',  '#656d9a');
  mkArrow('ar-in',   '#ff7a8a');
  mkArrow('ar-out',  '#5cf0b8');
  mkArrow('ar-path', '#f5c542');
  mkArrow('ar-edge', '#ffffff');

  // ── Force simulation ──────────────────────────────────────────────────────────
  const sim = d3.forceSimulation(nodes)
    .force('link',    d3.forceLink(links).id(d => d.id).distance(d => {
      // Helper to get radius based on your existing logic
      const getR = (node) => (node.id === EXPOSURE_NODE || node.id === OUTCOME_NODE) ? 31 : 25;
      
      // Calculate distance: Radius Source + Radius Target + Desired Gap (e.g., 20px)
      return getR(d.source) + getR(d.target) + 160; 
    }).strength(0.4))
    .force('charge',  d3.forceManyBody().strength(-380))
    .force('collide', d3.forceCollide(44))
    .force('x', d3.forceX(d => {
      const lx = LAYERS.findIndex(l => l.includes(d.id));
      return (lx + 1) * XS;
    }).strength(0.55))
    .force('y', d3.forceY(HSVG / 2).strength(0.05));

  // ── Visual links ──────────────────────────────────────────────────────────────
  const linkSel = root.append('g').selectAll('line').data(links).join('line')
    .attr('class', 'link')
    .attr('marker-end', 'url(#ar-def)');

  // ── Invisible wide hit area for edge clicks ────────────────────────────────────
  const hitSel = root.append('g').selectAll('line').data(links).join('line')
    .attr('class', 'link-hit')
    .on('click',     (e, d) => { e.stopPropagation(); selectEdge(d); })
    .on('mouseover', showEdgeTip)
    .on('mousemove', moveTip)
    .on('mouseout',  hideTip);

  // ── Nodes ─────────────────────────────────────────────────────────────────────
  const R = d => (d.id === EXPOSURE_NODE || d.id === OUTCOME_NODE) ? 31 : 25;

  const nodeSel = root.append('g').selectAll('g').data(nodes).join('g')
    .attr('class', 'node')
    .call(d3.drag()
      .on('start', (e, d) => { if (!e.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
      .on('drag',  (e, d) => { d.fx = e.x; d.fy = e.y; })
      .on('end',   (e, d) => { if (!e.active) sim.alphaTarget(0); d.fx = null; d.fy = null; })
    )
    .on('click',     (e, d) => { e.stopPropagation(); selectNode(d); })
    .on('mouseover', showNodeTip)
    .on('mousemove', moveTip)
    .on('mouseout',  hideTip);

  nodeSel.append('circle')
    .attr('r', R)
    .attr('fill',         d => d.color)
    .attr('class',       d => d.inAdj ? 'adj-node' : 'std-node')
  
  nodeSel.each(function(d) {
    const lines = DISPLAY[d.id].split('\n');
    const txt   = d3.select(this).append('text').attr('text-anchor','middle');
    lines.forEach((ln, i) =>
      txt.append('tspan')
        .attr('x', 0)
        .attr('dy', i === 0 ? (lines.length === 1 ? '0.35em' : '-0.3em') : '1.15em')
        .attr('font-size', d.id===EXPOSURE_NODE||d.id===OUTCOME_NODE ? '14px' : '10px')
        .text(ln)
    );
  });

  // Expose the node selection so the feedback layer can attach badges.
  // If feedback has already loaded before this point, render badges now.
  window.__nodeSel = nodeSel;
  if (FEEDBACK.loaded) renderIssueBadges();

  // ── Tick ──────────────────────────────────────────────────────────────────────
  sim.on('tick', () => {
  // Helper to get node radius based on your logic
  const getR = (d) => (d.id === EXPOSURE_NODE || d.id === OUTCOME_NODE) ? 31 : 25;

  const updateLine = sel => sel
    .attr('x1', d => {
      // Calculate source edge
      const dx = d.target.x - d.source.x;
      const dy = d.target.y - d.source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1; // Avoid divide by zero
      const rSource = getR(d.source);
      return d.source.x + (dx / dist) * rSource;
    })
    .attr('y1', d => {
      const dx = d.target.x - d.source.x;
      const dy = d.target.y - d.source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const rSource = getR(d.source);
      return d.source.y + (dy / dist) * rSource;
    })
    .attr('x2', d => {
      // Calculate target edge (where arrow should point)
      const dx = d.target.x - d.source.x;
      const dy = d.target.y - d.source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const rTarget = getR(d.target);
      
      // Subtract radius so line stops at edge. 
      // Optional: Subtract extra pixels (e.g., -2) if you want a tiny gap before the edge.
      return d.target.x - (dx / dist) * (rTarget); 
    })
    .attr('y2', d => {
      const dx = d.target.x - d.source.x;
      const dy = d.target.y - d.source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const rTarget = getR(d.target);
      return d.target.y - (dy / dist) * (rTarget);
    });

  updateLine(linkSel);
  updateLine(hitSel);
  
  // Nodes remain centered at x,y
  nodeSel.attr('transform', d => `translate(${d.x},${d.y})`);
});

  // ── Tooltip ───────────────────────────────────────────────────────────────────
  const tip = document.getElementById('tooltip');

  function showNodeTip(e, d) {
    const inn = links.filter(l => sid(l.target) === d.id).length;
    const out = links.filter(l => sid(l.source) === d.id).length;
    const info = NODE_INFO[d.id];
    tip.innerHTML = `<div class="name">${FULL_NAMES[d.id]}</div>
      <div class="domain">${d.domain}${info ? ` &nbsp;·&nbsp; <i>${info.role}</i>` : ''}</div>
      ${info ? `<div class="node-tip-def">${info.desc.split(/:\s/).slice(1).join(': ') || info.desc}</div>` : ''}
      <div class="stats">In: ${inn} &nbsp;·&nbsp; Out: ${out}${d.inAdj ? ' &nbsp;·&nbsp; <b style="color:#8effa0">Adjustment set</b>' : ''}</div>`;
    tip.classList.add('on');
  }

  function showEdgeTip(e, d) {
    const s = sid(d.source), t = sid(d.target);
    const key = `${s}->${t}`;
    const rationale = EDGE_RATIONALE[key];
    const blurb = rationale ? rationale.split(/\.\s+/)[0] + '.' : 'No rationale recorded.';
    tip.innerHTML = `
      <div class="edge-label">${FULL_NAMES[s]} → ${FULL_NAMES[t]}</div>
      <div class="edge-blurb">${blurb}</div>
      <div class="edge-hint">Click for full rationale</div>`;
    tip.classList.add('on');
  }

  function moveTip(e) { tip.style.left = (e.clientX+14)+'px'; tip.style.top = (e.clientY-10)+'px'; }
  function hideTip()  { tip.classList.remove('on'); }

  const sid = x => (typeof x === 'string') ? x : x.id;

  // ── Node selection ────────────────────────────────────────────────────────────
  let activeNode = null;
  let activeEdge = null;

  function selectNode(d) {
    if (activeNode === d.id) { clearSel(); return; }
    activeNode = d.id; activeEdge = null;

    const parents  = new Set(links.filter(l => sid(l.target) === d.id).map(l => sid(l.source)));
    const children = new Set(links.filter(l => sid(l.source) === d.id).map(l => sid(l.target)));

    nodeSel.classed('dimmed', n => n.id !== d.id && !parents.has(n.id) && !children.has(n.id));

    linkSel
      .classed('dimmed',  l => sid(l.source) !== d.id && sid(l.target) !== d.id)
      .classed('hi-in',   l => sid(l.target) === d.id)
      .classed('hi-out',  l => sid(l.source) === d.id)
      .classed('hi-path', false).classed('hi-edge', false)
      .attr('marker-end', l =>
        sid(l.target) === d.id ? 'url(#ar-in)'  :
        sid(l.source) === d.id ? 'url(#ar-out)' : 'url(#ar-def)');

    // panel
    const pnl = document.getElementById('panel-content');
    pnl.innerHTML = `
      <h3 style="color:${d.color}">${FULL_NAMES[d.id]}</h3>
      <div class="sub">${d.domain}</div>
      ${d.inAdj ? '<span class="adj-tag">✓ Adjustment set</span>' : ''}
      ${NODE_INFO[d.id] ? `<div class="node-def">${NODE_INFO[d.id].desc}</div>
      <div class="node-role"><span class="node-role-label">Hypothesised role</span> ${NODE_INFO[d.id].role}</div>` : ''}
      <div class="sec">Direct causes (${parents.size})</div>
      <div>${[...parents].map(id => `<span class="badge">${DISPLAY[id].replace('\n',' ')}</span>`).join('') || '<span style="color:#444">—</span>'}</div>
      <div class="sec">Direct effects (${children.size})</div>
      <div>${[...children].map(id => `<span class="badge">${DISPLAY[id].replace('\n',' ')}</span>`).join('') || '<span style="color:#444">—</span>'}</div>
      ${renderNodeFeedback(d.id)}`;
    document.getElementById('panel').classList.add('on');
  }

  // ── Edge selection ────────────────────────────────────────────────────────────
  function selectEdge(d) {
    const s = sid(d.source), t = sid(d.target);
    const key = `${s}->${t}`;
    if (activeEdge === key) { clearSel(); return; }
    activeEdge = key; activeNode = null;

    nodeSel.classed('dimmed', n => n.id !== s && n.id !== t);
    linkSel
      .classed('dimmed',  l => !(sid(l.source) === s && sid(l.target) === t))
      .classed('hi-in', false).classed('hi-out', false).classed('hi-path', false)
      .classed('hi-edge', l => sid(l.source) === s && sid(l.target) === t)
      .attr('marker-end', l =>
        (sid(l.source) === s && sid(l.target) === t) ? 'url(#ar-edge)' : 'url(#ar-def)');

    const rationale = EDGE_RATIONALE[key] || 'No rationale recorded for this edge.';
    const pnl = document.getElementById('panel-content');
    pnl.innerHTML = `
      <div class="edge-arrow">${FULL_NAMES[s]} → ${FULL_NAMES[t]}</div>
      <div class="sub">${nodeDomain[s]} → ${nodeDomain[t]}</div>
      <div class="edge-body">${rationale}</div>
      ${renderEdgeFeedback(s, t)}`;
    document.getElementById('panel').classList.add('on');
  }

  function clearSel() {
    activeNode = null; activeEdge = null;
    nodeSel.classed('dimmed', false);
    linkSel.classed('dimmed', false).classed('hi-in', false).classed('hi-out', false)
      .classed('hi-path', false).classed('hi-edge', false)
      .attr('marker-end', 'url(#ar-def)');
    document.getElementById('panel').classList.remove('on');
  }

  svg.on('click', clearSel);
  document.getElementById('close-panel').addEventListener('click', clearSel);

  // ── Adjustment set highlight ───────────────────────────────────────────────────
  document.getElementById('btn-adj').addEventListener('click', function() {
    this.classList.toggle('active');
    if (this.classList.contains('active')) {
      clearSel();
      nodeSel.classed('dimmed', d => !d.inAdj && d.id !== EXPOSURE_NODE && d.id !== OUTCOME_NODE);
      linkSel.classed('dimmed', l => {
        const s = sid(l.source), t = sid(l.target);
        return !(ADJ.has(s) || ADJ.has(t) || s === EXPOSURE_NODE || t === OUTCOME_NODE);
      }).attr('marker-end', l => ADJ.has(sid(l.source)) ? 'url(#ar-out)' : 'url(#ar-def)');
    } else {
      clearSel();
    }
  });

  // ── EXPOSURE → OUTCOME paths ────────────────────────────────────────────────────────────
  document.getElementById('btn-paths').addEventListener('click', function() {
    this.classList.toggle('active');
    if (this.classList.contains('active')) {
      clearSel();
      const fwd = new Set([EXPOSURE_NODE]);
      let changed = true;
      while (changed) { changed = false; for (const l of links) { const s=sid(l.source),t=sid(l.target); if(fwd.has(s)&&!fwd.has(t)){fwd.add(t);changed=true;} } }
      const bwd = new Set([OUTCOME_NODE]);
      changed = true;
      while (changed) { changed = false; for (const l of links) { const s=sid(l.source),t=sid(l.target); if(bwd.has(t)&&!bwd.has(s)){bwd.add(s);changed=true;} } }
      const onPath = new Set([...fwd].filter(n => bwd.has(n)));

      nodeSel.classed('dimmed', d => !onPath.has(d.id));
      linkSel
        .classed('dimmed',  l => !onPath.has(sid(l.source)) || !onPath.has(sid(l.target)))
        .classed('hi-path', l =>  onPath.has(sid(l.source)) && onPath.has(sid(l.target)))
        .attr('marker-end', l =>
          (onPath.has(sid(l.source)) && onPath.has(sid(l.target))) ? 'url(#ar-path)' : 'url(#ar-def)');
    } else {
      clearSel();
    }
  });

  // ── Domain filter ─────────────────────────────────────────────────────────────
  function applyFilter() {
    nodeSel.style('display', d => hiddenDomains.has(d.domain) ? 'none' : null);
    linkSel.style('display', l => {
      const sd = nodeById[sid(l.source)]?.domain;
      const td = nodeById[sid(l.target)]?.domain;
      return hiddenDomains.has(sd) || hiddenDomains.has(td) ? 'none' : null;
    });
    hitSel.style('display', l => {
      const sd = nodeById[sid(l.source)]?.domain;
      const td = nodeById[sid(l.target)]?.domain;
      return hiddenDomains.has(sd) || hiddenDomains.has(td) ? 'none' : null;
    });
  }

  // ── Reset ─────────────────────────────────────────────────────────────────────
  document.getElementById('btn-reset').addEventListener('click', () => {
    clearSel();
    document.getElementById('btn-adj').classList.remove('active');
    document.getElementById('btn-paths').classList.remove('active');
    const searchEl = document.getElementById('search');
    searchEl.value = '';
    nodeSel.classed('search-match', false);
    nodes.forEach(d => { d.fx = null; d.fy = null; });
    sim.alpha(0.6).restart();
  });

  // ── Search ────────────────────────────────────────────────────────────────────
  const searchInput = document.getElementById('search');
  searchInput.addEventListener('input', function() {
    const q = this.value.trim().toLowerCase();
    if (!q) { nodeSel.classed('search-match', false); return; }
    nodeSel.classed('search-match', d =>
      FULL_NAMES[d.id].toLowerCase().includes(q) ||
      d.id.toLowerCase().includes(q)
    );
  });

  // ── Zoom controls ─────────────────────────────────────────────────────────────
  document.getElementById('zoom-in').addEventListener('click', () => {
    svg.transition().duration(200).call(zoomBehavior.scaleBy, 1.3);
  });
  document.getElementById('zoom-out').addEventListener('click', () => {
    svg.transition().duration(200).call(zoomBehavior.scaleBy, 1 / 1.3);
  });
  document.getElementById('zoom-fit').addEventListener('click', () => {
    const bounds = root.node().getBBox();
    const fullWidth  = svg.node().clientWidth;
    const fullHeight = svg.node().clientHeight;
    if (bounds.width === 0 || bounds.height === 0) return;
    const midX = bounds.x + bounds.width / 2;
    const midY = bounds.y + bounds.height / 2;
    const scale = 0.92 / Math.max(bounds.width / fullWidth, bounds.height / fullHeight);
    const tx = fullWidth  / 2 - scale * midX;
    const ty = fullHeight / 2 - scale * midY;
    svg.transition().duration(400)
      .call(zoomBehavior.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
  });

  // ── Legend collapse ───────────────────────────────────────────────────────────
  document.getElementById('legend-header').addEventListener('click', () => {
    document.getElementById('legend').classList.toggle('collapsed');
  });

  // ── Definitions view (built from NODE_INFO, grouped by domain) ────────────────
  (function buildDefinitions() {
    const groups = document.getElementById('def-groups');
    if (!groups) return;
    for (const [dom, info] of Object.entries(DOMAINS)) {
      const cards = info.nodes.map(id => {
        const ni = NODE_INFO[id];
        if (!ni) return '';
        // Description text drops the leading "Name: " prefix already shown as the heading.
        const desc = ni.desc.replace(/^[^:]+:\s*/, '');
        return `<div class="def-card" style="--accent:${info.color}">
          <div class="def-head">
            <span class="def-name">${FULL_NAMES[id]}</span>
            <span class="def-abbr">${id}</span>
            <span class="def-role">${ni.role}</span>
          </div>
          <div class="def-desc">${desc.charAt(0).toUpperCase() + desc.slice(1)}</div>
        </div>`;
      }).join('');
      groups.insertAdjacentHTML('beforeend',
        `<div class="def-group" style="--accent:${info.color}">
          <h2><span class="dot"></span>${dom}</h2>
          <div class="def-list">${cards}</div>
        </div>`);
    }
  })();

  // ── Excluded Edges view (built from EXCLUDED_EDGES, grouped by domain) ────────────────
(function buildExcludedEdges() {
  // Ensure the target container exists
  const container = document.getElementById('edg-excluded-group');
  if (!container) {
    console.warn("ELM: Target div 'edg-excluded-group' not found.");
    return;
  }

  // Clear existing content if any
  container.innerHTML = '';

  // Check if global variables are available
  if (typeof EXCLUDED_EDGES === 'undefined' || typeof NODE_INFO === 'undefined') {
    console.error("ELM: EXCLUDED_EDGES or NODE_INFO is not defined in the global scope.");
    return;
  }

  // Iterate over each entry in EXCLUDED_EDGES
  for (const [edgeKey, rationale] of Object.entries(EXCLUDED_EDGES)) {
    // Split the key (e.g., "CLR-CIF") into two nodes
    const parts = edgeKey.replace('->','|').split('|');

    if (parts.length !== 2) {
      console.warn(`ELM: Invalid edge format found: ${edgeKey}`);
      continue;
    }

    const node1Code = parts[0];
    const node2Code = parts[1];

    // Retrieve node details for display (optional enhancement for clarity)
    const node1Info = NODE_INFO[node1Code];
    const node2Info = NODE_INFO[node2Code];

    // Construct the label: "CODE1 → CODE2" 
    // You can also include descriptions if preferred, e.g., `${node1Code} (${node1Info?.desc || ''})`
    const edgeLabel = `${node1Info.desc} (${node1Code}) <span class="arr">→</span>${node2Info.desc} (${node2Code})`;

    // Clean the rationale string (remove "Rationale: " prefix if present for cleaner display)
    let cleanReason = rationale;
    if (cleanReason.startsWith("Rationale: ")) {
      cleanReason = cleanReason.substring(11);
    }

    // Create the card container
    const cardDiv = document.createElement('div');
    cardDiv.className = 'edg-card';

    // Create the name/title div
    const nameDiv = document.createElement('div');
    nameDiv.className = 'edg-name';
    nameDiv.innerHTML = edgeLabel; // Using innerHTML to render the arrow span safely

    // Create the description/reason div
    const descDiv = document.createElement('div');
    descDiv.className = 'edg-desc';
    descDiv.textContent = cleanReason; // Using textContent to prevent XSS

    // Assemble the card
    cardDiv.appendChild(nameDiv);
    cardDiv.appendChild(descDiv);

    // Append to the main container
    container.appendChild(cardDiv);
  }
})();

  // ── Bidirectional Edges view (built from PLAUSIBLE_BIDIRECTIONAL_EDGES, grouped by domain) ────────────────
(function buildBidirectionalEdges() {
  // Target the tbody specifically inside the .edg-table
  const tableBody = document.querySelector('table.edg-table tbody');
  
  if (!tableBody) {
    console.warn("ELM: Could not find <tbody> inside <table class='edg-table'>.");
    return;
  }

  // Validate global data existence
  if (typeof PLAUSIBLE_BIDIRECTIONAL_EDGES === 'undefined' || typeof NODE_INFO === 'undefined') {
    console.error("ELM: Required data objects (PLAUSIBLE_BIDIRECTIONAL_EDGES or NODE_INFO) are missing.");
    return;
  }

  // Clear existing content in the tbody
  tableBody.innerHTML = '';

  // Iterate over each edge entry
  for (const [edgeKey, edgeData] of Object.entries(PLAUSIBLE_BIDIRECTIONAL_EDGES)) {
    const parts = edgeKey.split('-');
    
    if (parts.length !== 2) {
      console.warn(`ELM: Invalid edge format found: ${edgeKey}`);
      continue;
    }

    const node1 = parts[0];
    const node2 = parts[1];

    // Retrieve node information
    const info1 = NODE_INFO[node1] || {};
    const info2 = NODE_INFO[node2] || {};

    // Determine which node is the confounder for the "Class" column
    let confounderCode = info1.role;

    // Clean the effect string (remove "Rationale: " prefix)
    let effectText = edgeData.effect;
    if (effectText && effectText.startsWith("Rationale: ")) {
      effectText = effectText.substring(11);
    }
    const full_name1 = FULL_NAMES[node1] || {}
    const full_name2 = FULL_NAMES[node2] || {}

    // Create the table row
    const tr = document.createElement('tr');

    // Column 1: Edge (Node1 — Node2)
    const tdEdge = document.createElement('td');
    const spanEdge = document.createElement('span');
    spanEdge.className = 'edg-edge';
    spanEdge.textContent = `${full_name1} — ${full_name2}`;
    tdEdge.appendChild(spanEdge);

    // Column 2: Committed orientation (Node1 → Node2)
    const tdOrient = document.createElement('td');
    const spanOrient = document.createElement('span');
    spanOrient.className = 'edg-orient';
    spanOrient.textContent = `${node1} → ${node2}`;
    tdOrient.appendChild(spanOrient);

    // Column 3: Class (Confounder Pill)
    const tdPill = document.createElement('td');
    const spanPill = document.createElement('span');
    spanPill.className = 'edg-pill conf';
    spanPill.textContent = confounderCode;
    tdPill.appendChild(spanPill);

    // Column 4: Effect on identification
    const tdEffect = document.createElement('td');
    tdEffect.textContent = effectText || '';

    // Column 5: Resolution
    const tdResolution = document.createElement('td');
    tdResolution.textContent = edgeData.resolution || '';

    // Assemble the row
    tr.appendChild(tdEdge);
    tr.appendChild(tdOrient);
    tr.appendChild(tdPill);
    tr.appendChild(tdEffect);
    tr.appendChild(tdResolution);

    // Append row to the tbody
    tableBody.appendChild(tr);
  }
})();

// -- Set the name of the button
(function setButtonText() { 
   // 2. Select the button element
  const btn = document.getElementById('btn-paths');

  // 3. Update the text content
  if (btn) {
    btn.textContent = `${EXPOSURE_NODE} → ${OUTCOME_NODE} paths`;
    // Optional: Add a title tooltip
    btn.title = `Show all causal paths from ${EXPOSURE_NODE} to ${OUTCOME_NODE}`;
  } else {
    console.error("Button wit ID 'btn-paths' not found.");
  }})();

  (function setGraphTitle(){
    const txtElem = document.getElementById('txt_header');
    exposure_title = FULL_NAMES[EXPOSURE_NODE];
    outcome_title = FULL_NAMES[OUTCOME_NODE];
    if (txtElem)
    {
       txtElem.innerHTML  = `${CHART_PARAMS.Title}<span class="arrow">·</span>${exposure_title}<span class="arrow">→</span>${outcome_title}`      
    }
    else 
    {
      console.error("Header text element not founds")
    }
    })();

// -- Fill in the legend automatically
(function setLegendText() {
  const legendBody = document.getElementById('legend-body-text');
  
  if (!legendBody) {
    console.error("Element with ID 'legend-body-text' not found.");
    return;
  }

  let htmlContent = '';

  exposure_title = FULL_NAMES[EXPOSURE_NODE];
  outcome_title = FULL_NAMES[OUTCOME_NODE];

  // 1. Generate rows for each domain in the DOMAINS constant
  for (const [label, data] of Object.entries(DOMAINS)) {
    if (label=="Exposure")
     {
      htmlContent += `
        <div class="li">
          <div class="sw" style="background:${data.color}"></div>
          ${label} (${exposure_title})
        </div>`

     }
     else{
        if (label == "Outcome")
        {
          htmlContent += `
            <div class="li">
              <div class="sw" style="background:${data.color}"></div>
              ${label} (${outcome_title})
            </div>`
        }
        else
        {
          htmlContent += `
            <div class="li">
              <div class="sw" style="background:${data.color}"></div>
              ${label}
            </div>`
        }
     }

    ;
  }

  // 2. Append the static rows for separators and arrows
  htmlContent += `
      <hr class="leg-hr">
      <div class="li"><div class="sw-adj"></div> Adjustment set</div>
      <div class="li">
        <svg width="28" height="10" style="flex-shrink:0">
          <line x1="0" y1="5" x2="16" y2="5" stroke="#ff7a8a" stroke-width="2"/>
          <polygon points="16,2 24,5 16,8" fill="#ff7a8a"/>
        </svg> Incoming
      </div>
      <div class="li">
        <svg width="28" height="10" style="flex-shrink:0">
          <line x1="0" y1="5" x2="16" y2="5" stroke="#5cf0b8" stroke-width="2"/>
          <polygon points="16,2 24,5 16,8" fill="#5cf0b8"/>
        </svg> Outgoing
      </div>
      <div class="li">
        <svg width="28" height="10" style="flex-shrink:0">
          <line x1="0" y1="5" x2="16" y2="5" stroke="#f5c542" stroke-width="2"/>
          <polygon points="16,2 24,5 16,8" fill="#f5c542"/>
        </svg> Path node
      </div>
      <div class="li">
        <svg width="28" height="10" style="flex-shrink:0">
          <line x1="0" y1="5" x2="24" y2="5" stroke="#fff" stroke-width="2.5"/>
        </svg> Selected edge
      </div>
  `;

  // 3. Inject the HTML into the div
  legendBody.innerHTML = htmlContent;
})();

  (function setGithubLinks(){
    const txtElem = document.getElementById('about_txt');
    if (txtElem)
    {
       txtElem.innerHTML  = `This version of their DAG code uses a JSON file to store all elements of the DAG. Updating the JSON will update the DAG.  DAG source code is available at <a href="https://github.com/${GH_OWNER}/${GH_REPO}" target="_blank">GitHub</a>. A static version of the documentation can be found at <a href="https://github.com/${GH_OWNER}/${GH_REPO}/blob/main/docs/graph-documentation.md" target="_blank">Graph Documentation</a>`
    }
    else 
    {
      console.error("Header text element not found")
    }
    })();

    (function setGraphTitle(){
    const txtElem = document.getElementById('txt_header');
    if (txtElem)
    {
       txtElem.innerHTML  = `${CHART_PARAMS.Title}<span class="arrow">·</span>${exposure_title}<span class="arrow">→</span>${outcome_title}`      
    }
    else 
    {
      console.error("Header text element not founds")
    }
    })();
  // ── Tab switching (DAG / Definitions / Assumptions) ───────────────────────────
  const tabBtns = document.querySelectorAll('#tabs .tab');
  const dagView = document.getElementById('svg-container');
  const toolbarEl = document.getElementById('toolbar');
  const asmView = document.getElementById('assumptions-view');
  const defView = document.getElementById('definitions-view');
  const edgView = document.getElementById('edges-view');
  const aboutView = document.getElementById('about-view');
  tabBtns.forEach(btn => btn.addEventListener('click', () => {
    const view = btn.dataset.view;
    tabBtns.forEach(b => b.classList.toggle('active', b === btn));
    const onDag = view === 'dag';
    dagView.style.display = onDag ? 'block' : 'none';
    toolbarEl.style.display = onDag ? 'flex' : 'none';
    asmView.classList.toggle('on', view === 'assumptions');
    defView.classList.toggle('on', view === 'definitions');
    edgView.classList.toggle('on', view === 'edges');
    aboutView.classList.toggle('on', view === 'about');
  }));

  // ── Keyboard shortcuts ────────────────────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== searchInput) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    } else if (e.key === 'Escape') {
      if (document.activeElement === searchInput) {
        searchInput.value = '';
        nodeSel.classed('search-match', false);
        searchInput.blur();
      } else {
        clearSel();
      }
    }
  });
  console.log("Data loaded successfully", EDGE_RATIONALE);
}


document.addEventListener('DOMContentLoaded', () => {
  // 1. CONFIGURATION
  const STORAGE_KEY = 'dag_user_theme'; // Unique key for local storage
  const defaultThemeIndex = 0; // Fallback if nothing is saved

  const themeFiles = [
    { name: 'Navy', path: 'styles/dag-layout.css' },
    { name: 'Black', path: 'styles/dag-black.css' },
    { name: 'Coral', path: 'styles/dag-pink.css' },
    { name: 'White', path: 'styles/dag-white.css' }
  ];

  // 2. Locate the stylesheet link
  let styleLink = document.getElementById('main-stylesheet');
  if (!styleLink) {
    const links = document.querySelectorAll('link[rel="stylesheet"]');
    styleLink = links.length > 0 ? links[0] : null;
  }

  if (!styleLink) {
    console.error('Theme Cycler: Could not find a stylesheet link.');
    return;
  }

  // 3. Determine the starting theme
  let currentIndex = defaultThemeIndex;
  
  // Check if we have a saved theme in Local Storage
  const savedThemePath = localStorage.getItem(STORAGE_KEY);
  
  if (savedThemePath) {
    // Find the index of the saved path in our array
    const savedIndex = themeFiles.findIndex(t => t.path === savedThemePath);
    if (savedIndex !== -1) {
      currentIndex = savedIndex;
    } else {
      // If the saved file doesn't exist anymore (e.g., renamed), revert to default
      console.warn('Saved theme not found in current list. Reverting to default.');
    }
  }

  // Apply the initial theme immediately
  const applyTheme = (index) => {
    const theme = themeFiles[index];
    styleLink.setAttribute('href', theme.path);
    
    // Update button UI
    const btn = document.getElementById('theme-cycler');
    if (btn) {
      btn.textContent = `🎨 ${theme.name}`;
      const nextIndex = (index + 1) % themeFiles.length;
      btn.title = `Current: ${theme.name}. Click to switch to ${themeFiles[nextIndex].name}`;
    }
  };

  // Initialize the UI with the correct theme
  applyTheme(currentIndex);

  // 4. The Cycle Function with Saving
  const cycleTheme = () => {
    // Calculate next index
    currentIndex = (currentIndex + 1) % themeFiles.length;
    
    // Apply visually
    applyTheme(currentIndex);
    
    // SAVE to Local Storage
    const currentPath = themeFiles[currentIndex].path;
    localStorage.setItem(STORAGE_KEY, currentPath);
    
    console.log(`Theme switched to: ${themeFiles[currentIndex].name} (Saved)`);
  };

  // 5. Attach Event Listener
  const cyclerBtn = document.getElementById('theme-cycler');
  if (cyclerBtn) {
    cyclerBtn.addEventListener('click', cycleTheme);
  }
});
