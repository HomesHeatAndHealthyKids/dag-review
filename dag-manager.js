// ── Edge rationale (parsed from dag-data.json) ───────────────────────────────

import { GitHubParams } from "./github-params.js";
import { CausalDAG } from "./causal-dag.js";


let resetIssueBadges = false;
let CAUSAL_DAG, GH_PARAMS, globNodeSel;


 
  // Draw small yellow badges on nodes that have open feedback. Edge badges
  // are intentionally omitted because the force simulation moves edge midpoints
  // every tick, which would require expensive per-tick badge repositioning and
  // add visual noise. Edges surface their feedback when clicked instead.
function renderIssueBadges() {
    if (!globNodeSel) return;  // SVG not ready
    // Remove existing badges first (this function is idempotent)
    globNodeSel.selectAll('.issue-badge-group').remove();

    globNodeSel.each(function(d) {
      const data = GH_PARAMS.nodes[d.id];
      if (!data || data.issues.length === 0) return;
      const g = d3.select(this).append('g').attr('class', 'issue-badge-group')
        .attr('transform', `translate(20, -20)`);
      g.append('circle').attr('class', 'issue-badge').attr('r', 8);
      g.append('text').attr('class', 'issue-badge-text').text(data.issues.length);
    });
}


// ── Load the DAG (parsed from dag-data.json) ───────────────────────────────L

async function loadData() {
  try {
    // Replace with your actual GitHub Pages URL
    const response = await fetch('dag-data.json');
    
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    
    const data = await response.json();

    CAUSAL_DAG = new CausalDAG(data);

    GH_PARAMS = new GitHubParams(data);

    resetIssueBadges = false;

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
  const nodes = CAUSAL_DAG.getD3Nodes()
  const nodeById = Object.fromEntries(nodes.map(node => [node.id, node]));

  const links = CAUSAL_DAG.getEdgeList().map(([s, t]) => ({ source: s, target: t }));

  
  // Kick off the fetch as soon as the DOM is ready (the rest of the script
  // runs immediately after this; the fetch resolves asynchronously).
  GH_PARAMS.fetchFeedback(renderIssueBadges);
  // ═════════════════════════════════════════════════════════════════════════════

  // ── Domain toggle buttons ─────────────────────────────────────────────────────
   // ── Domain toggle buttons ─────────────────────────────────────────────────────
  const hiddenDomains = new Set();
  const ctrlBar = document.getElementById('toolbar');
  for (const [dom, dom_color] of Object.entries(CAUSAL_DAG.Roles)) {
    const btn = document.createElement('button');
    btn.className   = 'btn domain-btn active';
    btn.style.borderLeftColor = dom_color;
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
      const getR = (node) => CAUSAL_DAG.isNodeExposureOrOutcome(node.id) ? 31 : 25;
      
      // Calculate distance: Radius Source + Radius Target + Desired Gap (e.g., 20px)
      return getR(d.source) + getR(d.target) + 160; 
    }).strength(0.4))
    .force('charge',  d3.forceManyBody().strength(-380))
    .force('collide', d3.forceCollide(44))
    .force('x', d3.forceX(d => {
      const lx = CAUSAL_DAG.Nodes[d.id].layer;
      return (lx + 1) * CAUSAL_DAG.XS;
    }).strength(0.55))
    .force('y', d3.forceY(CAUSAL_DAG.HSVG / 2).strength(0.05));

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
  const R = d => CAUSAL_DAG.isNodeExposureOrOutcome(d.id) ? 31 : 25;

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
    const lines = CAUSAL_DAG.Nodes[d.id].display_name.split('\n');
    const txt   = d3.select(this).append('text').attr('text-anchor','middle');
    lines.forEach((ln, i) =>
      txt.append('tspan')
        .attr('x', 0)
        .attr('dy', i === 0 ? (lines.length === 1 ? '0.35em' : '-0.3em') : '1.15em')
        .attr('font-size', CAUSAL_DAG.isNodeExposureOrOutcome(d.id) ? '14px' : '10px')
        .text(ln)
    );
  });

  // Expose the node selection so the feedback layer can attach badges.
  // If feedback has already loaded before this point, render badges now.
  globNodeSel = nodeSel;
  
  if (GH_PARAMS.loaded) renderIssueBadges();

  // ── Tick ──────────────────────────────────────────────────────────────────────
  sim.on('tick', () => {
  // Helper to get node radius based on your logic
  const getR = (d) =>  CAUSAL_DAG.isNodeExposureOrOutcome(d.id) ? 31 : 25;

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
    const info = CAUSAL_DAG.Nodes[d.id];
    tip.innerHTML = `<div class="name">${info.name}</div>
      <div class="domain">${d.domain}${info ? ` &nbsp;·&nbsp; <i>${info.role}</i>` : ''}</div>
      ${info ? `<div class="node-tip-def">${info.desc.split(/:\s/).slice(1).join(': ') || info.desc}</div>` : ''}
      <div class="stats">In: ${inn} &nbsp;·&nbsp; Out: ${out}${d.inAdj ? ' &nbsp;·&nbsp; <b style="color:#8effa0">Adjustment set</b>' : ''}</div>`;
    tip.classList.add('on');
  }

  function showEdgeTip(e, d) {
    const s = sid(d.source), t = sid(d.target);
    const key = `${s}->${t}`;
    const rationale = CAUSAL_DAG.Edges[key];
    const blurb = rationale ? rationale.split(/\.\s+/)[0] + '.' : 'No rationale recorded.';
    tip.innerHTML = `
      <div class="edge-label">${CAUSAL_DAG.getName(s)} → ${CAUSAL_DAG.getName(t)}</div>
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



  const panel = document.getElementById('panel-content');
  if (panel)
  {
    panel.addEventListener('click', (event) => {
    // Find the closest anchor tag with class 'fb-btn'
    // This works even if the user clicks the text inside the button
    const btn = event.target.closest('a.fb-btn');

    // Check if the click was actually on one of our buttons
    if (btn) {
        // 1. Set the global flag
        // Assuming you used Option 2 (window object) from previous advice:
        resetIssueBadges = true;
        
        // OR if you are using ES Modules and imported a setter:
        // setResetFlag(true);

        console.log("Feedback button clicked. Reset flag set.");

        // 2. DO NOT preventDefault() or stopPropagation()
        // The browser will naturally proceed to open the link in a new tab
        // because we aren't blocking it.
    }
    });
  }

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
      <h3 style="color:${d.color}">${CAUSAL_DAG.getName(d.id)}</h3>
      <div class="sub">${d.domain}</div>
      ${d.inAdj ? '<span class="adj-tag">✓ Adjustment set</span>' : ''}
      ${CAUSAL_DAG.Nodes[d.id] ? `<div class="node-def">${CAUSAL_DAG.Nodes[d.id].desc}</div>
      <div class="node-role"><span class="node-role-label">Hypothesised role</span> ${CAUSAL_DAG.Nodes[d.id].role}</div>` : ''}
      <div class="sec">Direct causes (${parents.size})</div>
      <div>${[...parents].map(id => `<span class="badge">${CAUSAL_DAG.Nodes[id].display_name.replace('\n',' ')}</span>`).join('') || '<span style="color:#444">—</span>'}</div>
      <div class="sec">Direct effects (${children.size})</div>
      <div>${[...children].map(id => `<span class="badge">${CAUSAL_DAG.Nodes[id].display_name.replace('\n',' ')}</span>`).join('') || '<span style="color:#444">—</span>'}</div>
      ${GH_PARAMS.getNodeFeedback(d.id, CAUSAL_DAG)}`;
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

    const rationale = CAUSAL_DAG.Edges[key] || 'No rationale recorded for this edge.';
    const pnl = document.getElementById('panel-content');
    pnl.innerHTML = `
      <div class="edge-arrow">${CAUSAL_DAG.getName(s)} → ${CAUSAL_DAG.getName(t)}</div>
      <div class="sub">${CAUSAL_DAG.Nodes[s].role} → ${CAUSAL_DAG.Nodes[t].role}</div>
      <div class="edge-body">${rationale}</div>
      ${GH_PARAMS.getEdgeFeedback(s, t,  CAUSAL_DAG)}`;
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
      nodeSel.classed('dimmed', d => !d.inAdj && !CAUSAL_DAG.isNodeExposureOrOutcome(d.id));
      linkSel.classed('dimmed', l => {
        const s = sid(l.source), t = sid(l.target);
        return !(CAUSAL_DAG.AdjustmentSet.has(s) || CAUSAL_DAG.AdjustmentSet.has(t) || s === CAUSAL_DAG.ExposureNode || t === CAUSAL_DAG.OutcomeNode);
      }).attr('marker-end', l => CAUSAL_DAG.AdjustmentSet.has(sid(l.source)) ? 'url(#ar-out)' : 'url(#ar-def)');
    } else {
      clearSel();
    }
  });

  // ── EXPOSURE → OUTCOME paths ────────────────────────────────────────────────────────────
  document.getElementById('btn-paths').addEventListener('click', function() {
    this.classList.toggle('active');
    if (this.classList.contains('active')) {
      clearSel();
      const fwd = new Set([CAUSAL_DAG.ExposureNode]);
      let changed = true;
      while (changed) { changed = false; for (const l of links) { const s=sid(l.source),t=sid(l.target); if(fwd.has(s)&&!fwd.has(t)){fwd.add(t);changed=true;} } }
      const bwd = new Set([CAUSAL_DAG.OutcomeNode]);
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
    // Only do this if the form has been fired up
    //  GH_PARAMS.fetchFeedback(renderIssueBadges)
  });

  // ── Search ────────────────────────────────────────────────────────────────────
  const searchInput = document.getElementById('search');
  searchInput.addEventListener('input', function() {
    const q = this.value.trim().toLowerCase();
    if (!q) { nodeSel.classed('search-match', false); return; }
    nodeSel.classed('search-match', d =>
      CAUSAL_DAG.GETNAME(d.id).toLowerCase().includes(q) ||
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

  // ── Definitions view (built from CAUSAL_DAG.Nodes, grouped by domain) ────────────────
  CAUSAL_DAG.buildDefinitions();

  // ── Assumptions view (built from CAUSAL_DAG.Nodes, grouped by domain) ────────────────
  CAUSAL_DAG.buildAssumptions();


  // ── Excluded Edges and PlausibleBidirectionalEdges view (built from EXCLUDED_EDGES, grouped by domain) ────────────────
  CAUSAL_DAG.buildEdgeDecisions();

 
  // -- Set the name of the button and the ttitle of the chart
  CAUSAL_DAG.setExposureOutcomePaths()


  // -- Fill in the legend automatically
  CAUSAL_DAG.setLegendText();
  
  GH_PARAMS.setGithubLinks();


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
  console.log("Data loaded successfully", CAUSAL_DAG.Edges);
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

// Listen for when the user returns to the tab
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
        // User has returned to the tab. 
        // Optionally show a toast: "Welcome back! Refreshing data..."
        if (resetIssueBadges){GH_PARAMS.fetchFeedback(renderIssueBadges)};
    }
});

