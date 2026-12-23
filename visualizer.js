export class Visualizer {
  constructor(svgSelector, dag, ui) {
    this.svgSelector = svgSelector;
    this.dag = dag;
    this.ui = ui;
    this.hiddenDomains = new Set();
    this.activeNode = null;
    this.activeEdge = null;
    this.editMode = false;
  }

  draw(github) {
    const dag = this.dag;
    const container = document.getElementById('svg-container');
    const width = container.clientWidth;
    const height = container.clientHeight;
    const layers = dag.getLayers();
    const layerWidth = width / (layers.length + 1);
    this.layerWidth = layerWidth;
    this.layerCount = layers.length;
    const nodes = dag.getNodes().map(node => {
      const layer = Math.max(0, dag.Nodes[node.id].layer || 0);
      const index = layers[layer].indexOf(node.id);
      return {
        ...node,
        x: (layer + 1) * layerWidth,
        y: height / 2 + (index - (layers[layer].length - 1) / 2) * (height / 8)
      };
    });
    const links = dag.getEdges();
    const svg = d3.select(this.svgSelector);
    svg.selectAll('*').remove();
    const root = svg.append('g');
    this.svg = svg;
    this.root = root;
    this.nodes = nodes;
    this.links = links;
    this.github = github;
    this.pendingEdgeSource = null;

    this.zoomBehavior = d3.zoom().scaleExtent([0.15, 4])
      .on('zoom', event => root.attr('transform', event.transform));
    svg.call(this.zoomBehavior);
    svg.on('dblclick.zoom', null);

    const defs = svg.append('defs');
    const marker = (id, color) => defs.append('marker').attr('id', id)
      .attr('viewBox', '0 -4 10 8').attr('refX', 10).attr('refY', 0)
      .attr('markerWidth', 6).attr('markerHeight', 6).attr('orient', 'auto')
      .append('path').attr('d', 'M0,-4L10,0L0,4').attr('fill', color);
    marker('ar-def', '#656d9a');
    marker('ar-in', '#ff7a8a');
    marker('ar-out', '#5cf0b8');
    marker('ar-path', '#f5c542');
    marker('ar-edge', '#ffffff');

    const radius = node => dag.isNodeExposureOrOutcome(node.id) ? 31 : 25;
    this.simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id(node => node.id)
        .distance(link => radius(link.source) + radius(link.target) + 160).strength(0.4))
      .force('charge', d3.forceManyBody().strength(-380))
      .force('collide', d3.forceCollide(44))
      .force('x', d3.forceX(node => (dag.Nodes[node.id].layer + 1) * layerWidth).strength(0.55))
      .force('y', d3.forceY(height / 2).strength(0.05));

    this.linkSelection = root.append('g').selectAll('line').data(links).join('line')
      .attr('class', 'link').attr('marker-end', 'url(#ar-def)');
    this.hitSelection = root.append('g').selectAll('line').data(links).join('line')
      .attr('class', 'link-hit')
      .on('click', (event, link) => { event.stopPropagation(); this.selectEdge(link); })
      .on('mouseover', (event, link) => this.showEdgeTip(event, link))
      .on('mousemove', event => this.moveTip(event))
      .on('mouseout', () => this.hideTip());

    this.nodeSelection = root.append('g').selectAll('g').data(nodes).join('g')
      .attr('class', 'node')
      .call(d3.drag()
        .on('start', (event, node) => {
          if (!event.active) this.simulation.alphaTarget(0.3).restart();
          node.fx = node.x;
          node.fy = node.y;
        })
        .on('drag', (event, node) => { node.fx = event.x; node.fy = event.y; })
        .on('end', (event, node) => {
          if (!event.active) this.simulation.alphaTarget(0);
          node.fx = null;
          node.fy = null;
        }))
      .on('click', (event, node) => this.#handleNodeClick(event, node))
      .on('mouseover', (event, node) => this.showNodeTip(event, node))
      .on('mousemove', event => this.moveTip(event))
      .on('mouseout', () => this.hideTip());

    this.nodeSelection.append('circle')
      .attr('r', radius)
      .attr('fill', node => node.color)
      .attr('class', node => node.inAdj ? 'adj-node' : 'std-node');
    this.nodeSelection.each((node, index, groups) => {
      const lines = dag.Nodes[node.id].display_name.split('\n');
      const text = d3.select(groups[index]).append('text').attr('text-anchor', 'middle');
      lines.forEach((line, lineIndex) => text.append('tspan')
        .attr('x', 0)
        .attr('dy', lineIndex === 0 ? (lines.length === 1 ? '0.35em' : '-0.3em') : '1.15em')
        .attr('font-size', dag.isNodeExposureOrOutcome(node.id) ? '14px' : '10px')
        .text(line));
    });

    this.simulation.on('tick', () => {
      const updateLines = selection => selection
        .attr('x1', link => this.#edgePoint(link, true, radius).x)
        .attr('y1', link => this.#edgePoint(link, true, radius).y)
        .attr('x2', link => this.#edgePoint(link, false, radius).x)
        .attr('y2', link => this.#edgePoint(link, false, radius).y);
      updateLines(this.linkSelection);
      updateLines(this.hitSelection);
      this.nodeSelection.attr('transform', node => `translate(${node.x},${node.y})`);
    });

    this.tip = document.getElementById('tooltip');
    document.body.classList.remove('edit-mode');
    document.getElementById('btn-edit-mode').setAttribute('aria-pressed', 'false');
    svg.on('click', event => {
      this.clearSelection();
      if (event.target === svg.node() && this.pendingEdgeSource) this.#cancelEdgeCreation();
    });
    svg.on('dblclick', event => {
      if (!this.editMode || event.target !== svg.node()) return;
      event.preventDefault();
      if (this.pendingEdgeSource) this.#cancelEdgeCreation();
      else this.#openNodeDialog(event);
    });
    document.getElementById('close-panel').addEventListener('click', () => {
      if (this.pendingEdgeSource) this.#cancelEdgeCreation();
      this.clearSelection();
    });
    document.getElementById('panel-content').addEventListener('click', event => {
      const button = event.target.closest('[data-create-edge-from]');
      if (button) this.#startEdgeCreation(button.dataset.createEdgeFrom);
      const deleteButton = event.target.closest('[data-delete-node]');
      if (deleteButton) this.#deleteNode(deleteButton.dataset.deleteNode);
      const removeEdgeButton = event.target.closest('[data-remove-edge-source]');
      if (removeEdgeButton) this.#removeEdge(
        removeEdgeButton.dataset.removeEdgeSource,
        removeEdgeButton.dataset.removeEdgeTarget
      );
    });
    this.#bindNodeCreation();
    this.#bindControls();
    this.renderIssueBadges(github);
  }

  #edgePoint(link, source, radius) {
    const from = source ? link.source : link.target;
    const to = source ? link.target : link.source;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const distance = Math.hypot(dx, dy) || 1;
    return { x: from.x + dx / distance * radius(from), y: from.y + dy / distance * radius(from) };
  }

  #bindNodeCreation() {
    const dialog = document.getElementById('new-node-dialog');
    const form = document.getElementById('new-node-form');
    const nameInput = document.getElementById('new-node-name');
    const roleSelect = document.getElementById('new-node-role');
    const idPreview = document.getElementById('new-node-id');
    const error = document.getElementById('new-node-error');

    document.getElementById('cancel-new-node').addEventListener('click', () => dialog.close());
    roleSelect.replaceChildren(...Object.keys(this.dag.Roles)
      .filter(role => role !== 'Exposure' && role !== 'Outcome')
      .map(role => new Option(role, role)));
    const updatePreview = () => {
      try {
        idPreview.textContent = nameInput.value.trim()
          ? this.dag.generateNodeId(nameInput.value.trim()) : '—';
        error.textContent = '';
      } catch {
        idPreview.textContent = '—';
        error.textContent = 'Enter a name containing letters or numbers.';
      }
    };
    nameInput.addEventListener('input', updatePreview);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!this.editMode) return;
      error.textContent = '';
      try {
        const name = nameInput.value.trim();
        const id = this.dag.generateNodeId(name);
        const [x, y] = this.pendingNodePosition;
        const layer = Math.max(0, Math.min(this.layerCount - 1, Math.round(x / this.layerWidth) - 1));
        this.dag.addNode(id, {
          name,
          display_name: document.getElementById('new-node-display-name').value.trim(),
          role: roleSelect.value,
          layer
        });
        const node = {
          ...this.dag.getNodes().find(item => item.id === id),
          x,
          y
        };
        this.nodes.push(node);
        this.#appendNode(node);
        this.nodeSelection = this.root.selectAll('.node');
        this.simulation.nodes(this.nodes).alpha(0.7).restart();
        this.#applyDomainFilter();
        this.ui.renderDefinitions(this.dag);
        this.ui.renderRecommendations(this.dag);
        this.renderIssueBadges(this.github);
        dialog.close();
        form.reset();
        updatePreview();
      } catch (creationError) {
        error.textContent = creationError.message;
      }
    });
  }

  #openNodeDialog(event) {
    const transform = d3.zoomTransform(this.svg.node());
    this.pendingNodePosition = transform.invert(d3.pointer(event, this.svg.node()));
    const form = document.getElementById('new-node-form');
    form.reset();
    document.getElementById('new-node-error').textContent = '';
    document.getElementById('new-node-id').textContent = '—';
    document.getElementById('new-node-dialog').showModal();
    document.getElementById('new-node-name').focus();
  }

  #appendNode(node) {
    const radius = item => this.dag.isNodeExposureOrOutcome(item.id) ? 31 : 25;
    const selection = this.root.append('g').datum(node).attr('class', 'node')
      .call(d3.drag()
        .on('start', (event, item) => {
          if (!event.active) this.simulation.alphaTarget(0.3).restart();
          item.fx = item.x;
          item.fy = item.y;
        })
        .on('drag', (event, item) => { item.fx = event.x; item.fy = event.y; })
        .on('end', (event, item) => {
          if (!event.active) this.simulation.alphaTarget(0);
          item.fx = null;
          item.fy = null;
        }))
      .on('click', (event, item) => this.#handleNodeClick(event, item))
      .on('mouseover', (event, item) => this.showNodeTip(event, item))
      .on('mousemove', event => this.moveTip(event))
      .on('mouseout', () => this.hideTip());
    selection.append('circle')
      .attr('r', radius)
      .attr('fill', item => item.color)
      .attr('class', item => item.inAdj ? 'adj-node' : 'std-node');
    const lines = this.dag.Nodes[node.id].display_name.split('\n');
    const text = selection.append('text').attr('text-anchor', 'middle');
    lines.forEach((line, index) => text.append('tspan')
      .attr('x', 0)
      .attr('dy', index === 0 ? (lines.length === 1 ? '0.35em' : '-0.3em') : '1.15em')
      .attr('font-size', '10px')
      .text(line));
  }

  #handleNodeClick(event, node) {
    event.stopPropagation();
    if (this.pendingEdgeSource) {
      this.#completeEdgeCreation(node.id);
      return;
    }
    this.selectNode(node);
  }

  #startEdgeCreation(source) {
    if (!this.editMode) return;
    this.pendingEdgeSource = source;
    const status = document.getElementById('node-action-status');
    if (status) status.textContent = `Click another node to create ${source} → target. Press Esc to cancel.`;
    document.querySelector(`[data-create-edge-from="${source}"]`)?.classList.add('active');
  }

  #completeEdgeCreation(target) {
    const source = this.pendingEdgeSource;
    try {
      const edge = this.dag.addEdge(source, target);
      this.pendingEdgeSource = null;
      this.#refreshLinks();
      this.nodes.forEach(node => {
        node.inAdj = this.dag.Nodes[node.id].inAdjustmentSet;
        node.inAdjustmentSet = node.inAdj;
      });
      this.nodeSelection.select('circle').attr('class', node => node.inAdj ? 'adj-node' : 'std-node');
      this.#applyDomainFilter();
      this.simulation.alpha(0.7).restart();
      this.ui.renderRecommendations(this.dag);
      this.clearSelection();
      this.selectEdge(edge);
    } catch (error) {
      const status = document.getElementById('node-action-status');
      if (status) status.textContent = error.message;
    }
  }

  #deleteNode(id) {
    if (!this.editMode) return;
    const node = this.dag.Nodes[id];
    if (!node || this.dag.isNodeExposureOrOutcome(id)) return;
    if (this.pendingEdgeSource) this.#cancelEdgeCreation();
    if (!window.confirm(`Delete "${node.name}" and all of its connected edges?`)) return;

    try {
      this.dag.removeNode(id);
      this.nodes = this.nodes.filter(item => item.id !== id);
      this.#refreshLinks();
      this.simulation.nodes(this.nodes);
      this.nodeSelection = this.root.selectAll('g.node')
        .data(this.nodes, item => item.id)
        .join(enter => enter, update => update, exit => exit.remove());
      this.nodes.forEach(item => {
        item.inAdj = this.dag.Nodes[item.id].inAdjustmentSet;
        item.inAdjustmentSet = item.inAdj;
      });
      this.nodeSelection.select('circle').attr('class', item => item.inAdj ? 'adj-node' : 'std-node');
      this.#applyDomainFilter();
      this.simulation.alpha(0.7).restart();
      this.ui.renderDefinitions(this.dag);
      this.ui.renderRecommendations(this.dag);
      this.clearSelection();
    } catch (error) {
      const status = document.getElementById('node-action-status');
      if (status) status.textContent = error.message;
    }
  }

  #removeEdge(source, target) {
    if (!this.editMode) return;
    if (!window.confirm(`Remove the edge ${source} → ${target}?`)) return;

    try {
      this.dag.removeEdge(source, target);
      this.#refreshLinks();
      this.nodes.forEach(node => {
        node.inAdj = this.dag.Nodes[node.id].inAdjustmentSet;
        node.inAdjustmentSet = node.inAdj;
      });
      this.nodeSelection.select('circle').attr('class', node => node.inAdj ? 'adj-node' : 'std-node');
      this.#applyDomainFilter();
      this.simulation.alpha(0.7).restart();
      this.ui.renderRecommendations(this.dag);
      this.clearSelection();
    } catch (error) {
      const status = document.getElementById('node-action-status');
      if (status) status.textContent = error.message;
    }
  }

  #refreshLinks() {
    this.links = this.dag.getEdges();
    this.simulation.force('link').links(this.links);
    this.linkSelection = this.linkSelection.data(this.links).join('line')
      .attr('class', 'link').attr('marker-end', 'url(#ar-def)');
    this.hitSelection = this.hitSelection.data(this.links).join('line')
      .attr('class', 'link-hit')
      .on('click', (event, link) => { event.stopPropagation(); this.selectEdge(link); })
      .on('mouseover', (event, link) => this.showEdgeTip(event, link))
      .on('mousemove', event => this.moveTip(event))
      .on('mouseout', () => this.hideTip());
  }

  #cancelEdgeCreation() {
    this.pendingEdgeSource = null;
    document.querySelectorAll('[data-create-edge-from]').forEach(button => button.classList.remove('active'));
    const status = document.getElementById('node-action-status');
    if (status) status.textContent = 'Edge creation cancelled.';
  }

  #id(node) {
    return typeof node === 'string' ? node : node.id;
  }

  #escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
  }

  #bindControls() {
    document.getElementById('btn-edit-mode').addEventListener('click', event => {
      this.editMode = !this.editMode;
      document.body.classList.toggle('edit-mode', this.editMode);
      event.currentTarget.classList.toggle('active', this.editMode);
      event.currentTarget.setAttribute('aria-pressed', String(this.editMode));
      event.currentTarget.textContent = this.editMode ? 'Exit edit mode' : 'Edit mode';
      if (!this.editMode && this.pendingEdgeSource) this.#cancelEdgeCreation();
    });
    document.getElementById('btn-adj').addEventListener('click', event => {
      const active = event.currentTarget.classList.toggle('active');
      document.getElementById('btn-paths').classList.remove('active');
      if (!active) return this.clearSelection();
      this.clearSelection();
      this.nodeSelection.classed('dimmed', node =>
        !node.inAdj && !this.dag.isNodeExposureOrOutcome(node.id));
      this.linkSelection.classed('dimmed', link => {
        const source = this.#id(link.source);
        const target = this.#id(link.target);
        return !(this.dag.AdjustmentSet.has(source) || this.dag.AdjustmentSet.has(target)
          || source === this.dag.ExposureNode || target === this.dag.OutcomeNode);
      }).attr('marker-end', link =>
        this.dag.AdjustmentSet.has(this.#id(link.source)) ? 'url(#ar-out)' : 'url(#ar-def)');
    });
    document.getElementById('btn-paths').addEventListener('click', event => {
      const active = event.currentTarget.classList.toggle('active');
      document.getElementById('btn-adj').classList.remove('active');
      if (!active) return this.clearSelection();
      this.clearSelection();
      const forward = this.#reachable(this.dag.ExposureNode, this.links, false);
      const backward = this.#reachable(this.dag.OutcomeNode, this.links, true);
      const pathNodes = new Set([...forward].filter(id => backward.has(id)));
      this.nodeSelection.classed('dimmed', node => !pathNodes.has(node.id));
      this.linkSelection
        .classed('dimmed', link => !pathNodes.has(this.#id(link.source)) || !pathNodes.has(this.#id(link.target)))
        .classed('hi-path', link => pathNodes.has(this.#id(link.source)) && pathNodes.has(this.#id(link.target)))
        .attr('marker-end', link => pathNodes.has(this.#id(link.source)) && pathNodes.has(this.#id(link.target))
          ? 'url(#ar-path)' : 'url(#ar-def)');
    });
    this.ui.renderDomainButtons(this.dag, (domain, active) => {
      if (active) this.hiddenDomains.delete(domain);
      else this.hiddenDomains.add(domain);
      this.#applyDomainFilter();
    });
    document.getElementById('btn-reset').addEventListener('click', () => {
      this.clearSelection();
      document.getElementById('btn-adj').classList.remove('active');
      document.getElementById('btn-paths').classList.remove('active');
      const search = document.getElementById('search');
      search.value = '';
      this.nodeSelection.classed('search-match', false);
      this.nodes.forEach(node => { node.fx = null; node.fy = null; });
      this.simulation.alpha(0.6).restart();
    });
    const search = document.getElementById('search');
    search.addEventListener('input', () => {
      const query = search.value.trim().toLowerCase();
      this.nodeSelection.classed('search-match', node =>
        Boolean(query) && (this.dag.getName(node.id).toLowerCase().includes(query)
          || node.id.toLowerCase().includes(query)));
    });
    document.getElementById('zoom-in').addEventListener('click', () =>
      this.svg.transition().duration(200).call(this.zoomBehavior.scaleBy, 1.3));
    document.getElementById('zoom-out').addEventListener('click', () =>
      this.svg.transition().duration(200).call(this.zoomBehavior.scaleBy, 1 / 1.3));
    document.getElementById('zoom-fit').addEventListener('click', () => this.#fitToView());
    document.getElementById('btn-export').addEventListener('click', () => this.#exportDAG());
    document.getElementById('legend-header').addEventListener('click', () =>
      document.getElementById('legend').classList.toggle('collapsed'));
    document.addEventListener('keydown', event => {
      if (event.key === '/' && document.activeElement !== search) {
        event.preventDefault();
        search.focus();
        search.select();
      } else if (event.key === 'Escape') {
        if (document.activeElement === search) {
          search.value = '';
          this.nodeSelection.classed('search-match', false);
          search.blur();
        } else {
          if (this.pendingEdgeSource) this.#cancelEdgeCreation();
          this.clearSelection();
        }
      }
    });
  }

  #exportDAG() {
    const data = this.dag.toExportData();
    const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'dag-data.json';
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  #reachable(start, links, reverse) {
    const visited = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const node = stack.pop();
      for (const link of links) {
        const source = this.#id(link.source);
        const target = this.#id(link.target);
        if ((reverse ? target : source) !== node) continue;
        const next = reverse ? source : target;
        if (!visited.has(next)) {
          visited.add(next);
          stack.push(next);
        }
      }
    }
    return visited;
  }

  #applyDomainFilter() {
    const nodeById = new Map(this.nodes.map(node => [node.id, node]));
    this.nodeSelection.style('display', node => this.hiddenDomains.has(node.domain) ? 'none' : null);
    for (const selection of [this.linkSelection, this.hitSelection]) {
      selection.style('display', link => {
        const source = nodeById.get(this.#id(link.source));
        const target = nodeById.get(this.#id(link.target));
        return this.hiddenDomains.has(source.domain) || this.hiddenDomains.has(target.domain) ? 'none' : null;
      });
    }
  }

  #fitToView() {
    const bounds = this.root.node().getBBox();
    const width = this.svg.node().clientWidth;
    const height = this.svg.node().clientHeight;
    if (!bounds.width || !bounds.height) return;
    const scale = 0.92 / Math.max(bounds.width / width, bounds.height / height);
    const x = width / 2 - scale * (bounds.x + bounds.width / 2);
    const y = height / 2 - scale * (bounds.y + bounds.height / 2);
    this.svg.transition().duration(400)
      .call(this.zoomBehavior.transform, d3.zoomIdentity.translate(x, y).scale(scale));
  }

  selectNode(node) {
    if (this.activeNode === node.id) return this.clearSelection();
    this.activeNode = node.id;
    this.activeEdge = null;
    const parents = this.links.filter(link => this.#id(link.target) === node.id).map(link => this.#id(link.source));
    const children = this.links.filter(link => this.#id(link.source) === node.id).map(link => this.#id(link.target));
    const related = new Set([node.id, ...parents, ...children]);
    this.nodeSelection.classed('dimmed', item => !related.has(item.id));
    this.linkSelection
      .classed('dimmed', link => this.#id(link.source) !== node.id && this.#id(link.target) !== node.id)
      .classed('hi-in', link => this.#id(link.target) === node.id)
      .classed('hi-out', link => this.#id(link.source) === node.id)
      .classed('hi-path', false).classed('hi-edge', false)
      .attr('marker-end', link => this.#id(link.target) === node.id ? 'url(#ar-in)'
        : this.#id(link.source) === node.id ? 'url(#ar-out)' : 'url(#ar-def)');
    this.ui.renderNodePanel(this.dag, this.github, node.id, parents, children);
  }

  selectEdge(link) {
    const source = this.#id(link.source);
    const target = this.#id(link.target);
    const key = `${source}->${target}`;
    if (this.activeEdge === key) return this.clearSelection();
    this.activeEdge = key;
    this.activeNode = null;
    this.nodeSelection.classed('dimmed', node => node.id !== source && node.id !== target);
    this.linkSelection
      .classed('dimmed', edge => !(this.#id(edge.source) === source && this.#id(edge.target) === target))
      .classed('hi-in', false).classed('hi-out', false).classed('hi-path', false)
      .classed('hi-edge', edge => this.#id(edge.source) === source && this.#id(edge.target) === target)
      .attr('marker-end', edge => this.#id(edge.source) === source && this.#id(edge.target) === target
        ? 'url(#ar-edge)' : 'url(#ar-def)');
    this.ui.renderEdgePanel(this.dag, this.github, source, target);
  }

  clearSelection() {
    this.activeNode = null;
    this.activeEdge = null;
    this.nodeSelection.classed('dimmed', false);
    this.linkSelection.classed('dimmed', false).classed('hi-in', false).classed('hi-out', false)
      .classed('hi-path', false).classed('hi-edge', false).attr('marker-end', 'url(#ar-def)');
    document.getElementById('panel').classList.remove('on');
  }

  showNodeTip(event, node) {
    const incoming = this.links.filter(link => this.#id(link.target) === node.id).length;
    const outgoing = this.links.filter(link => this.#id(link.source) === node.id).length;
    const info = this.dag.Nodes[node.id];
    this.tip.innerHTML = `<div class="name">${this.#escape(info.name)}</div>
      <div class="domain">${this.#escape(node.domain)} &nbsp;·&nbsp; <i>${this.#escape(info.role)}</i></div>
      <div class="node-tip-def">${this.#escape(info.desc)}</div>
      <div class="stats">In: ${incoming} &nbsp;·&nbsp; Out: ${outgoing}${node.inAdj ? ' &nbsp;·&nbsp; <b style="color:#8effa0">Adjustment set</b>' : ''}</div>`;
    this.tip.classList.add('on');
    this.moveTip(event);
  }

  showEdgeTip(event, link) {
    const source = this.#id(link.source);
    const target = this.#id(link.target);
    const rationale = this.dag.Edges[`${source}->${target}`];
    this.tip.innerHTML = `<div class="edge-label">${this.#escape(this.dag.getName(source))} → ${this.#escape(this.dag.getName(target))}</div>
      <div class="edge-blurb">${this.#escape(rationale ? rationale.split(/\.\s+/)[0] + '.' : 'No rationale recorded.')}</div>
      <div class="edge-hint">Click for full rationale</div>`;
    this.tip.classList.add('on');
    this.moveTip(event);
  }

  moveTip(event) {
    this.tip.style.left = `${event.clientX + 14}px`;
    this.tip.style.top = `${event.clientY - 10}px`;
  }

  hideTip() {
    this.tip.classList.remove('on');
  }

  renderIssueBadges(github) {
    if (!this.nodeSelection || !github.loaded) return;
    this.nodeSelection.selectAll('.issue-badge-group').remove();
    this.nodeSelection.each(function(node) {
      const data = github.nodes[node.id];
      if (!data?.issues.length) return;
      const group = d3.select(this).append('g').attr('class', 'issue-badge-group')
        .attr('transform', 'translate(20, -20)');
      group.append('circle').attr('class', 'issue-badge').attr('r', 8);
      group.append('text').attr('class', 'issue-badge-text').text(data.issues.length);
    });
  }
}
