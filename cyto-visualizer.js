
/**
 * Cytoscape.js DAG visualizer using the cytoscape-dagre layout extension.
 *
 * Public interface:
 *   const visualizer = new CytoVisualizer('#dag-svg', dag, ui);
 *   visualizer.draw(github);
 *
 * Required globals: cytoscape, dagre, cytoscapeDagre
 */
let dagreExtensionRegistered = false;

export class CytoVisualizer {
  constructor(svgSelector, dag, ui) {
    this.svgSelector = svgSelector;
    this.dag = dag;
    this.ui = ui;
    this.hiddenDomains = new Set();
    this.activeNode = null;
    this.activeEdge = null;
    this.editMode = false;
    this.pendingEdgeSource = null;
    this.cy = null;
    this.nodes = [];
    this.links = [];
  }

  draw(github) {
    if (typeof cytoscape !== 'function') {
      throw new Error('Cytoscape.js is not loaded.');
    }

    if (typeof dagre === 'undefined') {
      throw new Error('Dagre is not loaded.');
    }

    if (!dagreExtensionRegistered &&
        typeof cytoscapeDagre === 'function') {
      cytoscape.use(cytoscapeDagre);
      dagreExtensionRegistered = true;
    }

    const host = document.getElementById('svg-container');

    if (!host) {
      throw new Error('Could not find #svg-container.');
    }

    if (host.namespaceURI === 'http://www.w3.org/2000/svg') {
      throw new Error('#svg-container must be an HTML element.');
    }

    if (this.cy) this.cy.destroy();

    host.querySelectorAll('.cytoscape-dag')
      .forEach(el => el.remove());

    host.querySelectorAll('svg')
      .forEach(el => el.remove());

    this.github = github;
    this.tip = document.getElementById('tooltip');
    this.pendingEdgeSource = null;
    this.activeNode = null;
    this.activeEdge = null;

    const initialLayers = this.dag.getLayers();

    this.layerCount = initialLayers.length;
    this.layerWidth = (host.clientWidth || 1000) /
      Math.max(1, initialLayers.length + 1);

    this.nodes = this.dag.getNodes().map(node => ({ ...node }));

    this.links = this.dag.getEdges().map(edge => ({
      source: this.#id(edge.source),
      target: this.#id(edge.target)
    }));

    const cyHost = document.createElement('div');

    cyHost.className = 'cytoscape-dag';

    Object.assign(cyHost.style, {
      width: '100%',
      height: '100%',
      minHeight: '400px',
      position: 'relative',
      overflow: 'hidden'
    });

    host.appendChild(cyHost);
    this.cyHost = cyHost;

    const elements = [
      ...this.nodes.map(node => {
        const info = this.dag.Nodes[node.id] || {};

        return {
          group: 'nodes',
          data: {
            id: node.id,
            label: info.display_name ||
              this.dag.getName(node.id),
            name: info.name || node.name || node.id,
            domain: node.domain || info.domain || '',
            role: info.role || node.role || '',
            description: info.desc || '',
            color: node.color || '#7183b8',
            inAdj: Boolean(
              node.inAdj ??
              node.inAdjustmentSet ??
              info.inAdjustmentSet
            ),
            endpoint: this.dag.isNodeExposureOrOutcome(node.id)
          }
        };
      }),

      ...this.links.map(edge => ({
        group: 'edges',
        data: {
          id: this.#edgeId(edge.source, edge.target),
          source: edge.source,
          target: edge.target
        }
      }))
    ];

    this.cy = cytoscape({
      container: cyHost,
      elements,

      style: [
        {
          selector: 'node',
          style: {
            'shape': 'ellipse',
            'width': ele => ele.data('endpoint') ? 68 : 56,
            'height': ele => ele.data('endpoint') ? 68 : 56,
            'background-color': 'data(color)',
            'border-width': 2,
            'border-color': '#303954',
            'label': 'data(label)',
            'color': '#fff',
            'font-size': ele =>
              ele.data('endpoint') ? 13 : 10,
            'font-weight': 600,
            'text-wrap': 'wrap',
            'text-max-width': 66,
            'text-valign': 'center',
            'text-halign': 'center',
            'text-outline-width': 0,
            'overlay-opacity': 0
          }
        },

        {
          selector: 'node[inAdj]',
          style: {
            'border-color': '#8effa0',
            'border-width': 4
          }
        },

        {
          selector: 'node[endpoint]',
          style: {
            'border-color': '#f5c542',
            'border-width': 3
          }
        },

        {
          selector: 'edge',
          style: {
            'curve-style': 'bezier',
            'width': 2,
            'line-color': '#656d9a',
            'target-arrow-color': '#656d9a',
            'target-arrow-shape': 'triangle',
            'arrow-scale': 1.15,
            'overlay-opacity': 0
          }
        },

        {
          selector: '.dimmed',
          style: { 'opacity': 0.14 }
        },

        {
          selector: 'node.search-match',
          style: {
            'border-color': '#fff',
            'border-width': 5,
            'opacity': 1
          }
        },

        {
          selector: 'edge.hi-in',
          style: {
            'line-color': '#ff7a8a',
            'target-arrow-color': '#ff7a8a',
            'width': 3
          }
        },

        {
          selector: 'edge.hi-out',
          style: {
            'line-color': '#5cf0b8',
            'target-arrow-color': '#5cf0b8',
            'width': 3
          }
        },

        {
          selector: 'edge.hi-path',
          style: {
            'line-color': '#f5c542',
            'target-arrow-color': '#f5c542',
            'width': 4
          }
        },

        {
          selector: 'edge.hi-edge',
          style: {
            'line-color': '#fff',
            'target-arrow-color': '#fff',
            'width': 4
          }
        },

        {
          selector: 'node.pending-source',
          style: {
            'border-color': '#fff',
            'border-width': 5
          }
        },

        {
          selector: 'node.issue-node',
          style: { 'background-blacken': 0.08 }
        }
      ],

      minZoom: 0.15,
      maxZoom: 4,
      wheelSensitivity: 0.2,
      boxSelectionEnabled: false,
      autoungrabify: false
    });

    this.#runLayout(false);
    this.#bindGraphEvents();
    this.#bindPanelEvents();
    this.#bindNodeCreation();
    this.#bindControls();
    this.#applyDomainFilter();

    document.body.classList.remove('edit-mode');

    const editButton = document.getElementById('btn-edit-mode');

    editButton?.setAttribute('aria-pressed', 'false');

    if (editButton) {
      editButton.classList.remove('active');
      editButton.textContent = 'Edit mode';
    }

    this.renderIssueBadges(github);
  }

  #runLayout(fit = true) {
    if (!this.cy) return;

    const layout = this.cy.layout({
      name: 'dagre',
      rankDir: 'LR',
      ranker: 'network-simplex',
      align: 'UL',
      nodeDimensionsIncludeLabels: true,
      rankSep: 150,
      nodeSep: 65,
      edgeSep: 25,
      padding: 35,
      animate: false,
      fit,
      spacingFactor: 1.05
    });

    layout.run();
  }

  #edgeId(source, target) {
    return `${source}->${target}`;
  }

  #id(node) {
    return typeof node === 'string' ? node : node.id;
  }

  #node(id) {
    return this.cy.getElementById(id);
  }

  #bindGraphEvents() {
    this.cy.on('tap', 'node', event => {
      const id = event.target.id();

      if (this.pendingEdgeSource) {
        this.#completeEdgeCreation(id);
      } else {
        this.selectNode({ id });
      }
    });

    this.cy.on('tap', 'edge', event => {
      const edge = event.target;

      this.selectEdge({
        source: edge.data('source'),
        target: edge.data('target')
      });
    });

    this.cy.on('mouseover', 'node', event => {
      const node = this.nodes.find(
        item => item.id === event.target.id()
      ) || { id: event.target.id() };

      this.showNodeTip(event.originalEvent, node);
    });

    this.cy.on('mouseover', 'edge', event => {
      this.showEdgeTip(event.originalEvent, {
        source: event.target.data('source'),
        target: event.target.data('target')
      });
    });

    this.cy.on('mousemove', 'node, edge', event => {
      this.moveTip(event.originalEvent);
    });

    this.cy.on('mouseout', 'node, edge', () => {
      this.hideTip();
    });

    this.cy.on('tap', event => {
      if (event.target !== this.cy) return;

      if (this.pendingEdgeSource) {
        this.#cancelEdgeCreation();
      }

      this.clearSelection();
    });

    // Double-click empty space to create a node.
    let lastTap = 0;

    this.cy.on('tap', event => {
      if (event.target !== this.cy) return;

      const now = Date.now();

      if (now - lastTap < 350 && this.editMode) {
        event.preventDefault();
        this.#openNodeDialog(event.position);
      }

      lastTap = now;
    });

    this.cy.on('dragfree', 'node', event => {
      const item = this.nodes.find(
        node => node.id === event.target.id()
      );

      if (item) {
        const position = event.target.position();
        item.x = position.x;
        item.y = position.y;
      }
    });
  }

  #bindPanelEvents() {
    document.getElementById('close-panel')
      ?.addEventListener('click', () => {
        if (this.pendingEdgeSource) {
          this.#cancelEdgeCreation();
        }

        this.clearSelection();
      });

    document.getElementById('panel-content')
      ?.addEventListener('click', event => {
        const create = event.target.closest(
          '[data-create-edge-from]'
        );

        if (create) {
          this.#startEdgeCreation(
            create.dataset.createEdgeFrom
          );
        }

        const removeNode = event.target.closest(
          '[data-delete-node]'
        );

        if (removeNode) {
          this.#deleteNode(
            removeNode.dataset.deleteNode
          );
        }

        const removeEdge = event.target.closest(
          '[data-remove-edge-source]'
        );

        if (removeEdge) {
          this.#removeEdge(
            removeEdge.dataset.removeEdgeSource,
            removeEdge.dataset.removeEdgeTarget
          );
        }
      });
  }

  #bindNodeCreation() {
    const dialog = document.getElementById('new-node-dialog');
    const form = document.getElementById('new-node-form');
    const nameInput = document.getElementById('new-node-name');
    const roleSelect = document.getElementById('new-node-role');
    const idPreview = document.getElementById('new-node-id');
    const error = document.getElementById('new-node-error');

    if (
      !dialog || !form || !nameInput ||
      !roleSelect || !idPreview || !error
    ) return;

    document.getElementById('cancel-new-node')
      ?.addEventListener('click', () => dialog.close());

    roleSelect.replaceChildren(
      ...Object.keys(this.dag.Roles)
        .filter(role =>
          role !== 'Exposure' && role !== 'Outcome'
        )
        .map(role => new Option(role, role))
    );

    const updatePreview = () => {
      try {
        idPreview.textContent = nameInput.value.trim()
          ? this.dag.generateNodeId(nameInput.value.trim())
          : '—';

        error.textContent = '';
      } catch {
        idPreview.textContent = '—';
        error.textContent =
          'Enter a name containing letters or numbers.';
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

        const position = this.pendingNodePosition ||
          { x: 0, y: 0 };

        const layers = this.dag.getLayers();

        const layer = Math.max(
          0,
          Math.min(
            Math.max(0, layers.length - 1),
            Math.round(
              position.x / Math.max(1, this.layerWidth || 150)
            ) - 1
          )
        );

        this.dag.addNode(id, {
          name,
          display_name:
            document.getElementById('new-node-display-name')
              ?.value.trim() || name,
          role: roleSelect.value,
          layer
        });

        const node = this.dag.getNodes().find(
          item => item.id === id
        );

        this.nodes.push({
          ...node,
          x: position.x,
          y: position.y
        });

        this.cy.add({
          group: 'nodes',
          data: this.#nodeData(node)
        });

        this.#refreshLinks();
        this.#runLayout(true);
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

  #nodeData(node) {
    const info = this.dag.Nodes[node.id] || {};

    return {
      id: node.id,
      label: info.display_name || this.dag.getName(node.id),
      name: info.name || node.name || node.id,
      domain: node.domain || info.domain || '',
      role: info.role || node.role || '',
      description: info.desc || '',
      color: node.color || '#7183b8',
      inAdj: Boolean(
        node.inAdj ??
        node.inAdjustmentSet ??
        info.inAdjustmentSet
      ),
      endpoint: this.dag.isNodeExposureOrOutcome(node.id)
    };
  }

  #openNodeDialog(position) {
    this.pendingNodePosition = {
      x: position.x,
      y: position.y
    };

    const form = document.getElementById('new-node-form');

    form?.reset();

    const error = document.getElementById('new-node-error');
    const preview = document.getElementById('new-node-id');

    if (error) error.textContent = '';
    if (preview) preview.textContent = '—';

    document.getElementById('new-node-dialog')?.showModal();
    document.getElementById('new-node-name')?.focus();
  }

  #startEdgeCreation(source) {
    if (!this.editMode) return;

    this.pendingEdgeSource = source;
    this.#node(source).addClass('pending-source');

    const status = document.getElementById('node-action-status');

    if (status) {
      status.textContent =
        `Click another node to create ${source} → target. ` +
        'Press Esc to cancel.';
    }

    document.querySelectorAll('[data-create-edge-from]')
      .forEach(button => {
        button.classList.toggle(
          'active',
          button.dataset.createEdgeFrom === source
        );
      });
  }

  #completeEdgeCreation(target) {
    const source = this.pendingEdgeSource;

    if (!source) return;

    try {
      const edge = this.dag.addEdge(source, target);

      this.pendingEdgeSource = null;
      this.cy.nodes().removeClass('pending-source');

      this.#refreshLinks();
      this.#syncAdjustmentSet();
      this.#applyDomainFilter();
      this.#runLayout(true);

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

    if (!node || this.dag.isNodeExposureOrOutcome(id)) {
      return;
    }

    if (this.pendingEdgeSource) {
      this.#cancelEdgeCreation();
    }

    if (!window.confirm(
      `Delete "${node.name}" and all of its connected edges?`
    )) return;

    try {
      this.dag.removeNode(id);

      this.nodes = this.nodes.filter(
        item => item.id !== id
      );

      this.cy.getElementById(id).remove();

      this.#refreshLinks();
      this.#syncAdjustmentSet();
      this.#applyDomainFilter();
      this.#runLayout(true);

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

    if (!window.confirm(
      `Remove the edge ${source} → ${target}?`
    )) return;

    try {
      this.dag.removeEdge(source, target);

      this.#refreshLinks();
      this.#syncAdjustmentSet();
      this.#applyDomainFilter();
      this.#runLayout(true);

      this.ui.renderRecommendations(this.dag);

      this.clearSelection();

    } catch (error) {
      const status = document.getElementById('node-action-status');

      if (status) status.textContent = error.message;
    }
  }

  #refreshLinks() {
    this.links = this.dag.getEdges().map(edge => ({
      source: this.#id(edge.source),
      target: this.#id(edge.target)
    }));

    const wanted = new Set(
      this.links.map(edge =>
        this.#edgeId(edge.source, edge.target)
      )
    );

    this.cy.edges().forEach(edge => {
      if (!wanted.has(edge.id())) {
        edge.remove();
      }
    });

    this.links.forEach(edge => {
      const id = this.#edgeId(edge.source, edge.target);

      if (this.cy.getElementById(id).length === 0) {
        this.cy.add({
          group: 'edges',
          data: { id, ...edge }
        });
      }
    });
  }

  #syncAdjustmentSet() {
    this.nodes.forEach(node => {
      const info = this.dag.Nodes[node.id];

      if (!info) return;

      node.inAdj = Boolean(info.inAdjustmentSet);
      node.inAdjustmentSet = node.inAdj;

      this.#node(node.id).data('inAdj', node.inAdj);
    });
  }

  #cancelEdgeCreation() {
    this.pendingEdgeSource = null;

    this.cy?.nodes().removeClass('pending-source');

    document.querySelectorAll('[data-create-edge-from]')
      .forEach(button => button.classList.remove('active'));

    const status = document.getElementById('node-action-status');

    if (status) {
      status.textContent = 'Edge creation cancelled.';
    }
  }

  #reachable(start, links, reverse) {
    const visited = new Set([start]);
    const stack = [start];

    while (stack.length) {
      const current = stack.pop();

      for (const edge of links) {
        const source = this.#id(edge.source);
        const target = this.#id(edge.target);

        if ((reverse ? target : source) !== current) {
          continue;
        }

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
    if (!this.cy) return;

    this.cy.nodes().forEach(node => {
      node.style(
        'display',
        this.hiddenDomains.has(node.data('domain'))
          ? 'none'
          : 'element'
      );
    });

    this.cy.edges().forEach(edge => {
      const source = this.#node(edge.data('source'));
      const target = this.#node(edge.data('target'));

      const hidden =
        !source.length ||
        !target.length ||
        this.hiddenDomains.has(source.data('domain')) ||
        this.hiddenDomains.has(target.data('domain'));

      edge.style('display', hidden ? 'none' : 'element');
    });
  }

  #bindControls() {
    document.getElementById('btn-edit-mode')
      ?.addEventListener('click', event => {
        this.editMode = !this.editMode;

        document.body.classList.toggle(
          'edit-mode',
          this.editMode
        );

        event.currentTarget.classList.toggle(
          'active',
          this.editMode
        );

        event.currentTarget.setAttribute(
          'aria-pressed',
          String(this.editMode)
        );

        event.currentTarget.textContent =
          this.editMode ? 'Exit edit mode' : 'Edit mode';

        if (!this.editMode && this.pendingEdgeSource) {
          this.#cancelEdgeCreation();
        }
      });

    document.getElementById('btn-adj')
      ?.addEventListener('click', event => {
        const active = event.currentTarget.classList.toggle('active');

        document.getElementById('btn-paths')
          ?.classList.remove('active');

        if (!active) return this.clearSelection();

        this.clearSelection();

        this.cy.nodes().forEach(node => {
          node.toggleClass(
            'dimmed',
            !node.data('inAdj') &&
            !this.dag.isNodeExposureOrOutcome(node.id())
          );
        });

        this.cy.edges().forEach(edge => {
          const source = edge.data('source');
          const target = edge.data('target');

          const keep =
            this.dag.AdjustmentSet.has(source) ||
            this.dag.AdjustmentSet.has(target) ||
            source === this.dag.ExposureNode ||
            target === this.dag.OutcomeNode;

          edge.toggleClass('dimmed', !keep);
        });
      });

    document.getElementById('btn-paths')
      ?.addEventListener('click', event => {
        const active = event.currentTarget.classList.toggle('active');

        document.getElementById('btn-adj')
          ?.classList.remove('active');

        if (!active) return this.clearSelection();

        this.clearSelection();

        const forward = this.#reachable(
          this.dag.ExposureNode,
          this.links,
          false
        );

        const backward = this.#reachable(
          this.dag.OutcomeNode,
          this.links,
          true
        );

        const pathNodes = new Set(
          [...forward].filter(id => backward.has(id))
        );

        this.cy.nodes().forEach(node => {
          node.toggleClass(
            'dimmed',
            !pathNodes.has(node.id())
          );
        });

        this.cy.edges().forEach(edge => {
          const onPath =
            pathNodes.has(edge.data('source')) &&
            pathNodes.has(edge.data('target'));

          edge
            .toggleClass('dimmed', !onPath)
            .toggleClass('hi-path', onPath);
        });
      });

    this.ui.renderDomainButtons(
      this.dag,
      (domain, active) => {
        if (active) {
          this.hiddenDomains.delete(domain);
        } else {
          this.hiddenDomains.add(domain);
        }

        this.#applyDomainFilter();
      }
    );

    document.getElementById('btn-reset')
      ?.addEventListener('click', () => {
        this.clearSelection();

        document.getElementById('btn-adj')
          ?.classList.remove('active');

        document.getElementById('btn-paths')
          ?.classList.remove('active');

        const search = document.getElementById('search');

        if (search) search.value = '';

        this.cy.nodes().removeClass('search-match');

        this.#runLayout(true);
      });

    const search = document.getElementById('search');

    search?.addEventListener('input', () => {
      const query = search.value.trim().toLowerCase();

      this.cy.nodes().forEach(node => {
        const match = Boolean(query) && (
          this.dag.getName(node.id()).toLowerCase().includes(query) ||
          node.id().toLowerCase().includes(query)
        );

        node.toggleClass('search-match', match);
      });
    });

    document.getElementById('zoom-in')
      ?.addEventListener('click', () => {
        this.cy.zoom({
          level: this.cy.zoom() * 1.3,
          renderedPosition: {
            x: this.cy.width() / 2,
            y: this.cy.height() / 2
          }
        });
      });

    document.getElementById('zoom-out')
      ?.addEventListener('click', () => {
        this.cy.zoom({
          level: this.cy.zoom() / 1.3,
          renderedPosition: {
            x: this.cy.width() / 2,
            y: this.cy.height() / 2
          }
        });
      });

    document.getElementById('zoom-fit')
      ?.addEventListener('click', () => this.#fitToView());

    document.getElementById('btn-export')
      ?.addEventListener('click', () => this.#exportDAG());

    document.getElementById('legend-header')
      ?.addEventListener('click', () => {
        document.getElementById('legend')
          ?.classList.toggle('collapsed');
      });

    document.addEventListener('keydown', event => {
      if (
        event.key === '/' &&
        document.activeElement !== search
      ) {
        event.preventDefault();
        search?.focus();
        search?.select();

      } else if (event.key === 'Escape') {
        if (document.activeElement === search) {
          search.value = '';
          this.cy.nodes().removeClass('search-match');
          search.blur();
        } else {
          if (this.pendingEdgeSource) {
            this.#cancelEdgeCreation();
          }

          this.clearSelection();
        }
      }
    });
  }

  #fitToView() {
    this.cy?.fit(undefined, 35);
  }

  #exportDAG() {
    const blob = new Blob(
      [`${JSON.stringify(this.dag.toExportData(), null, 2)}\n`],
      { type: 'application/json' }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = 'dag-data.json';

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  }

  selectNode(node) {
    if (this.activeNode === node.id) {
      return this.clearSelection();
    }

    this.activeNode = node.id;
    this.activeEdge = null;

    const parents = this.links
      .filter(edge => this.#id(edge.target) === node.id)
      .map(edge => this.#id(edge.source));

    const children = this.links
      .filter(edge => this.#id(edge.source) === node.id)
      .map(edge => this.#id(edge.target));

    const related = new Set([
      node.id,
      ...parents,
      ...children
    ]);

    this.cy.nodes().forEach(item => {
      item.toggleClass('dimmed', !related.has(item.id()));
    });

    this.cy.edges().forEach(edge => {
      const source = edge.data('source');
      const target = edge.data('target');

      edge
        .toggleClass(
          'dimmed',
          source !== node.id && target !== node.id
        )
        .toggleClass('hi-in', target === node.id)
        .toggleClass('hi-out', source === node.id)
        .removeClass('hi-path hi-edge');
    });

    this.ui.renderNodePanel(
      this.dag,
      this.github,
      node.id,
      parents,
      children
    );
  }

  selectEdge(link) {
    const source = this.#id(link.source);
    const target = this.#id(link.target);
    const key = `${source}->${target}`;

    if (this.activeEdge === key) {
      return this.clearSelection();
    }

    this.activeEdge = key;
    this.activeNode = null;

    this.cy.nodes().forEach(node => {
      node.toggleClass(
        'dimmed',
        node.id() !== source && node.id() !== target
      );
    });

    this.cy.edges().forEach(edge => {
      const selected =
        edge.data('source') === source &&
        edge.data('target') === target;

      edge
        .toggleClass('dimmed', !selected)
        .toggleClass('hi-edge', selected)
        .removeClass('hi-in hi-out hi-path');
    });

    this.ui.renderEdgePanel(
      this.dag,
      this.github,
      source,
      target
    );
  }

  clearSelection() {
    this.activeNode = null;
    this.activeEdge = null;

    this.cy?.elements().removeClass(
      'dimmed hi-in hi-out hi-path hi-edge pending-source'
    );

    document.getElementById('panel')
      ?.classList.remove('on');
  }

  #escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[c]);
  }

  showNodeTip(event, node) {
    if (!this.tip) return;

    const incoming = this.links.filter(
      edge => this.#id(edge.target) === node.id
    ).length;

    const outgoing = this.links.filter(
      edge => this.#id(edge.source) === node.id
    ).length;

    const info = this.dag.Nodes[node.id];

    if (!info) return;

    this.tip.innerHTML = `
      <div class="name">
        ${this.#escape(info.name)}
      </div>

      <div class="domain">
        ${this.#escape(info.domain)}
        &nbsp;·&nbsp;
        <i>${this.#escape(info.role)}</i>
      </div>

      <div class="node-tip-def">
        ${this.#escape(info.desc)}
      </div>

      <div class="stats">
        In: ${incoming}
        &nbsp;·&nbsp;
        Out: ${outgoing}
        ${info.inAdjustmentSet
          ? ' &nbsp;·&nbsp; <b style="color:#8effa0">Adjustment set</b>'
          : ''}
      </div>
    `;

    this.tip.classList.add('on');
    this.moveTip(event);
  }

  showEdgeTip(event, link) {
    if (!this.tip) return;

    const source = this.#id(link.source);
    const target = this.#id(link.target);

    const rationale = this.dag.Edges[`${source}->${target}`];

    this.tip.innerHTML = `
      <div class="edge-label">
        ${this.#escape(this.dag.getName(source))}
        →
        ${this.#escape(this.dag.getName(target))}
      </div>

      <div class="edge-blurb">
        ${this.#escape(
          rationale
            ? rationale.split(/\.\s+/)[0] + '.'
            : 'No rationale recorded.'
        )}
      </div>

      <div class="edge-hint">
        Click for full rationale
      </div>
    `;

    this.tip.classList.add('on');
    this.moveTip(event);
  }

  moveTip(event) {
    if (!this.tip || !event) return;

    this.tip.style.left = `${event.clientX + 14}px`;
    this.tip.style.top = `${event.clientY - 10}px`;
  }

  hideTip() {
    this.tip?.classList.remove('on');
  }

  renderIssueBadges(github) {
    if (!this.cy || !github?.loaded) return;

    this.cy.nodes().forEach(node => {
      const old = this.cyHost.querySelector(
        `[data-issue-for="${CSS.escape(node.id())}"]`
      );

      old?.remove();

      const issues =
        github.nodes?.[node.id()]?.issues || [];

      node.toggleClass('issue-node', issues.length > 0);

      if (!issues.length) return;

      const badge = document.createElement('span');

      badge.dataset.issueFor = node.id();
      badge.textContent = String(issues.length);

      Object.assign(badge.style, {
        position: 'absolute',
        width: '17px',
        height: '17px',
        borderRadius: '50%',
        background: '#e05b65',
        color: '#fff',
        fontSize: '10px',
        fontWeight: '700',
        lineHeight: '17px',
        textAlign: 'center',
        pointerEvents: 'none',
        zIndex: '10'
      });

      this.cyHost.appendChild(badge);

      const update = () => {
        const position = node.renderedPosition();

        badge.style.left = `${position.x + 17}px`;
        badge.style.top = `${position.y - 25}px`;
      };

      update();

      node.on('position', update);
      this.cy.on('pan zoom resize', update);
    });
  }
}
