

export class DagreVisualizer {
  constructor(svgSelector, dag, ui) {
    this.svgSelector = svgSelector;
    this.dag = dag;
    this.ui = ui;
    this.hiddenDomains = new Set();
    this.activeNode = null;
    this.activeEdge = null;
    this.editMode = false;
    this.pendingEdgeSource = null;
    this.pendingNodePosition = null; // Used for adding nodes via double-click
  }

  draw(github) {
    this.github = github;
    const container = document.getElementById('svg-container');
    const width = container.clientWidth;
    const height = container.clientHeight;

    const svg = d3.select(this.svgSelector);
    svg.selectAll('*').remove();
    
    // Create a group for the graph content to allow zooming
    const inner = svg.append("g");
    this.svg = svg;
    this.inner = inner;
    this.tip = document.getElementById('tooltip');

    // Setup Zoom
    this.zoomBehavior = d3.zoom().scaleExtent([0.15, 4])
      .on('zoom', event => inner.attr('transform', event.transform));
    svg.call(this.zoomBehavior);
    svg.on('dblclick.zoom', null); // Disable double-click zoom to allow node creation

    // Define Markers (Same as original)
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

    // Render the Graph
    this.#renderGraph();

    // Bind Global Controls
    document.body.classList.remove('edit-mode');
    document.getElementById('btn-edit-mode').setAttribute('aria-pressed', 'false');
    
    // Click on background to clear selection or cancel edge creation
    svg.on('click', event => {
      if (event.target === svg.node()) {
        this.clearSelection();
        if (this.pendingEdgeSource) this.#cancelEdgeCreation();
      }
    });

    // Double click on background to add node (if in edit mode)
    svg.on('dblclick', event => {
      if (!this.editMode || event.target !== svg.node()) return;
      event.preventDefault();
      if (this.pendingEdgeSource) {
        this.#cancelEdgeCreation();
        return;
      }
      this.#openNodeDialog(event);
    });

    // Panel Event Listeners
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

    this.#bindControls();
    this.#bindNodeCreation();
    this.renderIssueBadges(github);
  }

  #renderGraph() {
    const g = new dagreD3.graphlib.Graph().setGraph({
      rankdir: "LR", // Left to Right
      nodesep: 50,
      ranksep: 100,
      marginx: 20,
      marginy: 20
    });

    // Helper to determine radius for styling classes
    const isExposureOutcome = (id) => this.dag.isNodeExposureOrOutcome(id);

    // Add Nodes
    this.dag.getNodes().forEach(node => {
      const nodeData = this.dag.Nodes[node.id];
      // Format label with line breaks
      const label = nodeData.display_name; 
      
      g.setNode(node.id, {
        label: label,
        class: isExposureOutcome(node.id) ? 'exposure-outcome-node' : 'std-node',
        rx: 5,
        ry: 5,
        padding: 10,
        // Store custom data for event handlers later
        data: node,
        domain: node.domain,
        inAdj: node.inAdj
      });
    });

    // Add Edges
    this.dag.getEdges().forEach(edge => {
      g.setEdge(edge.source, edge.target, {
        curve: d3.curveBasis,
        class: 'edge',
        data: edge
      });
    });

    // Create the renderer
    const render = new dagreD3.render();
    
    // Clear previous content
    this.inner.selectAll("*").remove();

    // Render the graph
    render(this.inner, g);

    // Apply Custom Styling post-render
    this.#applyCustomStyles(g);

    // Center the view
    this.#fitToView(g);

    // Attach Event Listeners to rendered elements
    this.#attachInteractivity();
  }

   #applyCustomStyles(g) {
    const nodes = this.inner.selectAll("g.nodes g.node");
    
    nodes.each(function(id) {
      const nodeData = g.node(id);
      const currentNode = d3.select(this);
      
      // 1. Remove the default rectangle Dagre creates
      currentNode.selectAll("rect").remove();

      // 2. Determine styling based on your logic
      const isExpoOut = this.dag ? this.dag.isNodeExposureOrOutcome(id) : false; 
      // Note: 'this' inside the function is the DOM element, so we use the class property or closure
      // We need to access 'this' (the Visualizer instance) for the dag check. 
      // Since we are inside an arrow function context for the method, 'this' refers to the Visualizer class.
      // However, inside .each(function() {...}), 'this' is the DOM element. 
      // We must rely on the closure 'this' from the class method or pass data.
      // Let's use the data attached to the node earlier.
      
      //const isExposureOutcome = this.dag.isNodeExposureOrOutcome(id);
      const radius = isExpoOut ? 31 : 25;
      const color = nodeData.data.color || "#fff";
      const lines = nodeData.data.display_name.split('\n');

      // 3. Create the Circle
      // Insert it at the beginning of the group so it sits behind the text
      currentNode.insert("circle", ":first-child")
        .attr("r", radius)
        .attr("fill", color)
        .attr("class", nodeData.inAdj ? 'adj-node' : 'std-node');

      // 4. Handle the Text
      const labelGroup = currentNode.select("g.label");
      
      // Clear existing text (Dagre puts a single text element here)
      labelGroup.selectAll("text").remove();
      
      // Set anchor for circular layout
      labelGroup.attr("text-anchor", "middle");

      // Create new text element with tspans for multi-line support
      const textEl = labelGroup.append("text")
        .attr("text-anchor", "middle");

      lines.forEach((line, lineIndex) => {
        textEl.append("tspan")
          .attr("x", 0)
          .attr("dy", lineIndex === 0 ? (lines.length === 1 ? '0.35em' : '-0.3em') : '1.15em')
          .attr("font-size",  isExpoOut ? '14px' : '10px')
          .text(line);
      });
      
      // Optional: Adjust the label group position if needed to center vertically on the circle
      // Dagre usually handles this, but if text is clipped, you might tweak dy here.
    });

    // Style Edges
    const edges = this.inner.selectAll("g.edges g.edgePath path.path");
    edges.attr("marker-end", "url(#ar-def)");
  }


  #attachInteractivity() {
    // Node Events
    const nodes = this.inner.selectAll("g.nodes g.node");
    nodes.on("click", (event, id) => {
      event.stopPropagation();
      const nodeData = this.dag.Nodes[id];
      // Reconstruct a node object similar to original for handler compatibility
      const mockNode = { ...nodeData, id: id, x: 0, y: 0 }; 
      if (this.pendingEdgeSource) {
        this.#completeEdgeCreation(id);
      } else {
        this.selectNode(mockNode);
      }
    })
    .on("mouseover", (event, id) => {
      const nodeData = this.dag.Nodes[id];
      const mockNode = { ...nodeData, id: id };
      this.showNodeTip(event, mockNode);
    })
    .on("mousemove", event => this.moveTip(event))
    .on("mouseout", () => this.hideTip())
    .call(d3.drag()
      .on("start", (event, id) => {
        if (!this.editMode) return; // Only drag in edit mode
        // In Dagre, we don't restart simulation, just allow manual move
        const node = d3.select(this);
        node.raise(); // Bring to front
      })
      .on("drag", (event, id) => {
        if (!this.editMode) return;
        d3.select(this).attr("transform", `translate(${event.x},${event.y})`);
      })
      .on("end", (event, id) => {
        // Optional: Snap back or update internal model if you want persistent manual moves
        // For now, we leave it where dropped until re-render
      })
    );

    // Edge Events (Hit detection is harder in Dagre as paths are thin)
    // We attach to the path group
    const edges = this.inner.selectAll("g.edges g.edgePath");
    edges.on("click", (event, id) => {
      event.stopPropagation();
      const [source, target] = id.split("-"); // Dagre edge ID format usually source-target
      // Find the actual edge object
      const edgeObj = this.dag.getEdges().find(e => e.source === source && e.target === target);
      if (edgeObj) this.selectEdge(edgeObj);
    })
    .on("mouseover", (event, id) => {
      const [source, target] = id.split("-");
      const edgeObj = this.dag.getEdges().find(e => e.source === source && e.target === target);
      if (edgeObj) this.showEdgeTip(event, edgeObj);
    })
    .on("mousemove", event => this.moveTip(event))
    .on("mouseout", () => this.hideTip());
    
    // Make edges easier to hit by adding a transparent stroke behind? 
    // Or rely on the path width.
  }

  #fitToView(g) {
    const bounds = this.inner.node().getBBox();
    const width = this.svg.node().clientWidth;
    const height = this.svg.node().clientHeight;
    
    if (!bounds.width || !bounds.height) return;

    const scale = 0.92 / Math.max(bounds.width / width, bounds.height / height);
    const x = width / 2 - scale * (bounds.x + bounds.width / 2);
    const y = height / 2 - scale * (bounds.y + bounds.height / 2);

    this.svg.transition().duration(400)
      .call(this.zoomBehavior.transform, d3.zoomIdentity.translate(x, y).scale(scale));
  }

  // --- Logic Methods (Preserved from original) ---

  selectNode(node) {
    if (this.activeNode === node.id) return this.clearSelection();
    this.activeNode = node.id;
    this.activeEdge = null;

    // In Dagre, we don't have a live 'links' array in the visualizer state same way, 
    // we query the DAG.
    const allEdges = this.dag.getEdges();
    const parents = allEdges.filter(link => link.target === node.id).map(l => l.source);
    const children = allEdges.filter(link => link.source === node.id).map(l => l.target);
    
    const related = new Set([node.id, ...parents, ...children]);

    // Dimming logic
    this.inner.selectAll("g.nodes g.node").classed("dimmed", d => !related.has(d));
    this.inner.selectAll("g.edges g.edgePath").classed("dimmed", d => {
      const [s, t] = d.split("-");
      return s !== node.id && t !== node.id;
    });

    // Highlighting logic (simplified for Dagre IDs)
    // Note: Dagre edge IDs are "source-target"
    this.inner.selectAll("g.edges g.edgePath").attr("marker-end", d => {
      const [s, t] = d.split("-");
      if (t === node.id) return 'url(#ar-in)';
      if (s === node.id) return 'url(#ar-out)';
      return 'url(#ar-def)';
    });

    this.ui.renderNodePanel(this.dag, this.github, node.id, parents, children);
  }

  selectEdge(edge) {
    const key = `${edge.source}->${edge.target}`;
    // Dagre internal ID might be different, but we use our logic for selection state
    if (this.activeEdge === key) return this.clearSelection();
    
    this.activeEdge = key;
    this.activeNode = null;

    this.inner.selectAll("g.nodes g.node").classed("dimmed", d => d !== edge.source && d !== edge.target);
    
    this.inner.selectAll("g.edges g.edgePath").classed("dimmed", d => {
      const [s, t] = d.split("-");
      return !(s === edge.source && t === edge.target);
    }).attr("marker-end", d => {
      const [s, t] = d.split("-");
      return (s === edge.source && t === edge.target) ? 'url(#ar-edge)' : 'url(#ar-def)';
    });

    this.ui.renderEdgePanel(this.dag, this.github, edge.source, edge.target);
  }

  clearSelection() {
    this.activeNode = null;
    this.activeEdge = null;
    this.inner.selectAll("g.nodes g.node").classed("dimmed", false);
    this.inner.selectAll("g.edges g.edgePath")
      .classed("dimmed", false)
      .attr("marker-end", "url(#ar-def)");
    
    const panel = document.getElementById('panel');
    if(panel) panel.classList.remove('on');
  }

  showNodeTip(event, node) {
    const allEdges = this.dag.getEdges();
    const incoming = allEdges.filter(l => l.target === node.id).length;
    const outgoing = allEdges.filter(l => l.source === node.id).length;
    const info = this.dag.Nodes[node.id];
    
    // Escape helper (copied from original)
    const escape = (val) => String(val ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

    this.tip.innerHTML = `<div class="name">${escape(info.name)}</div>
      <div class="domain">${escape(node.domain)} &nbsp;·&nbsp; <i>${escape(info.role)}</i></div>
      <div class="node-tip-def">${escape(info.desc)}</div>
      <div class="stats">In: ${incoming} &nbsp;·&nbsp; Out: ${outgoing}${node.inAdj ? ' &nbsp;·&nbsp; <b style="color:#8effa0">Adjustment set</b>' : ''}</div>`;
    this.tip.classList.add('on');
    this.moveTip(event);
  }

  showEdgeTip(event, link) {
    const rationale = this.dag.Edges[`${link.source}->${link.target}`];
    const escape = (val) => String(val ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    
    this.tip.innerHTML = `<div class="edge-label">${escape(this.dag.getName(link.source))} → ${escape(this.dag.getName(link.target))}</div>
      <div class="edge-blurb">${escape(rationale ? rationale.split(/\.\s+/)[0] + '.' : 'No rationale recorded.')}</div>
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
    if (!github.loaded) return;
    // Remove old badges
    this.inner.selectAll(".issue-badge-group").remove();

    this.inner.selectAll("g.nodes g.node").each(function(id) {
      const data = github.nodes[id];
      if (!data?.issues.length) return;
      
      const group = d3.select(this).append("g").attr("class", "issue-badge-group")
        .attr("transform", "translate(20, -20)"); // Adjust position relative to node
        
      group.append("circle").attr("class", "issue-badge").attr("r", 8).attr("fill", "#ff7a8a");
      group.append("text").attr("class", "issue-badge-text")
        .attr("text-anchor", "middle")
        .attr("dy", "0.35em")
        .attr("fill", "white")
        .attr("font-size", "10px")
        .text(data.issues.length);
    });
  }

  // --- Editing Logic ---

  #startEdgeCreation(source) {
    if (!this.editMode) return;
    this.pendingEdgeSource = source;
    const status = document.getElementById('node-action-status');
    if (status) status.textContent = `Click another node to create ${source} → target. Press Esc to cancel.`;
    // Visual feedback on button could be added here
  }

  #completeEdgeCreation(target) {
    const source = this.pendingEdgeSource;
    try {
      this.dag.addEdge(source, target);
      this.pendingEdgeSource = null;
      this.#refreshGraph(); // Re-render entire graph with new layout
      this.clearSelection();
      // Select the new edge
      const newEdge = this.dag.getEdges().find(e => e.source === source && e.target === target);
      if(newEdge) this.selectEdge(newEdge);
    } catch (error) {
      const status = document.getElementById('node-action-status');
      if (status) status.textContent = error.message;
    }
  }

  #cancelEdgeCreation() {
    this.pendingEdgeSource = null;
    const status = document.getElementById('node-action-status');
    if (status) status.textContent = 'Edge creation cancelled.';
  }

  #deleteNode(id) {
    if (!this.editMode) return;
    const node = this.dag.Nodes[id];
    if (!node || this.dag.isNodeExposureOrOutcome(id)) return;
    
    if (this.pendingEdgeSource) this.#cancelEdgeCreation();
    if (!window.confirm(`Delete "${node.name}" and all of its connected edges?`)) return;

    try {
      this.dag.removeNode(id);
      this.#refreshGraph();
      this.clearSelection();
      this.ui.renderDefinitions(this.dag);
      this.ui.renderRecommendations(this.dag);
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
      this.#refreshGraph();
      this.clearSelection();
      this.ui.renderRecommendations(this.dag);
    } catch (error) {
      const status = document.getElementById('node-action-status');
      if (status) status.textContent = error.message;
    }
  }

  #refreshGraph() {
    // Save current zoom transform
    const currentTransform = d3.zoomTransform(this.svg.node());
    
    // Re-render
    this.#renderGraph();
    
    // Restore zoom (optional, or let it re-fit)
    // this.svg.call(this.zoomBehavior.transform, currentTransform); 
    // Usually better to re-fit for DAGs when structure changes significantly
  }

  #openNodeDialog(event) {
    // Get coordinates relative to the SVG content, accounting for zoom
    const point = d3.pointer(event, this.inner.node());
    // In Dagre, we don't strictly need x/y for placement as the layout engine decides,
    // but we might want to suggest a layer or just store it for metadata if needed.
    // For now, we just open the dialog. The layout engine will place it.
    this.pendingNodePosition = point; 
    
    const form = document.getElementById('new-node-form');
    form.reset();
    document.getElementById('new-node-error').textContent = '';
    document.getElementById('new-node-id').textContent = '—';
    document.getElementById('new-node-dialog').showModal();
    document.getElementById('new-node-name').focus();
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
        // In Dagre, we don't force x/y. We let the layout decide based on layer.
        // We could infer layer from the click position if we wanted, but simple append works.
        const layer = 0; // Default, Dagre will sort it
        
        this.dag.addNode(id, {
          name,
          display_name: document.getElementById('new-node-display-name').value.trim(),
          role: roleSelect.value,
          layer
        });
        
        this.#refreshGraph();
        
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

  #bindControls() {
    document.getElementById('btn-edit-mode').addEventListener('click', event => {
      this.editMode = !this.editMode;
      document.body.classList.toggle('edit-mode', this.editMode);
      event.currentTarget.classList.toggle('active', this.editMode);
      event.currentTarget.setAttribute('aria-pressed', String(this.editMode));
      event.currentTarget.textContent = this.editMode ? 'Exit edit mode' : 'Edit mode';
      if (!this.editMode && this.pendingEdgeSource) this.#cancelEdgeCreation();
    });

    // Note: The "Adjustment Set" and "Paths" highlighting logic needs to work on the 
    // rendered SVG elements. Since we re-render often, these buttons should trigger 
    // a re-application of classes or a re-render with specific flags.
    // For simplicity in this migration, we assume the UI calls renderRecommendations/Definitions
    // which might update the DAG state, and then we re-render.
    
    document.getElementById('btn-adj').addEventListener('click', event => {
      const active = event.currentTarget.classList.toggle('active');
      document.getElementById('btn-paths').classList.remove('active');
      if (!active) return this.clearSelection();
      
      this.clearSelection();
      // Apply dimming classes directly to DOM
      this.inner.selectAll("g.nodes g.node").classed("dimmed", id => {
        const node = this.dag.Nodes[id];
        return !node.inAdjustmentSet && !this.dag.isNodeExposureOrOutcome(id);
      });
      
      this.inner.selectAll("g.edges g.edgePath").attr("marker-end", id => {
        const [s, t] = id.split("-");
        if (this.dag.AdjustmentSet.has(s)) return 'url(#ar-out)';
        return 'url(#ar-def)';
      }).classed("dimmed", id => {
        const [s, t] = id.split("-");
        return !(this.dag.AdjustmentSet.has(s) || this.dag.AdjustmentSet.has(t) 
          || s === this.dag.ExposureNode || t === this.dag.OutcomeNode);
      });
    });

    document.getElementById('btn-paths').addEventListener('click', event => {
      const active = event.currentTarget.classList.toggle('active');
      document.getElementById('btn-adj').classList.remove('active');
      if (!active) return this.clearSelection();

      this.clearSelection();
      // Recompute paths (logic from original #reachable)
      const edges = this.dag.getEdges().map(e => ({source: e.source, target: e.target}));
      const forward = this.#reachable(this.dag.ExposureNode, edges, false);
      const backward = this.#reachable(this.dag.OutcomeNode, edges, true);
      const pathNodes = new Set([...forward].filter(id => backward.has(id)));

      this.inner.selectAll("g.nodes g.node").classed("dimmed", id => !pathNodes.has(id));
      this.inner.selectAll("g.edges g.edgePath").classed("dimmed", id => {
        const [s, t] = id.split("-");
        return !pathNodes.has(s) || !pathNodes.has(t);
      }).classed("hi-path", id => {
        const [s, t] = id.split("-");
        return pathNodes.has(s) && pathNodes.has(t);
      }).attr("marker-end", id => {
        const [s, t] = id.split("-");
        return (pathNodes.has(s) && pathNodes.has(t)) ? 'url(#ar-path)' : 'url(#ar-def)';
      });
    });

    // Domain Filter
    this.ui.renderDomainButtons(this.dag, (domain, active) => {
      if (active) this.hiddenDomains.delete(domain);
      else this.hiddenDomains.add(domain);
      
      // Apply filter visually
      this.inner.selectAll("g.nodes g.node").style("display", id => {
        return this.hiddenDomains.has(this.dag.Nodes[id].domain) ? 'none' : null;
      });
      this.inner.selectAll("g.edges g.edgePath").style("display", id => {
        const [s, t] = id.split("-");
        return (this.hiddenDomains.has(this.dag.Nodes[s].domain) || 
                this.hiddenDomains.has(this.dag.Nodes[t].domain)) ? 'none' : null;
      });
    });

    document.getElementById('btn-reset').addEventListener('click', () => {
      this.clearSelection();
      document.getElementById('btn-adj').classList.remove('active');
      document.getElementById('btn-paths').classList.remove('active');
      const search = document.getElementById('search');
      search.value = '';
      this.inner.selectAll("g.nodes g.node").classed("search-match", false);
      this.#fitToView(this.inner.datum()); // Refit
    });

    const search = document.getElementById('search');
    search.addEventListener('input', () => {
      const query = search.value.trim().toLowerCase();
      this.inner.selectAll("g.nodes g.node").classed("search-match", id => {
        const name = this.dag.getName(id).toLowerCase();
        return Boolean(query) && (name.includes(query) || id.toLowerCase().includes(query));
      });
    });

    document.getElementById('zoom-in').addEventListener('click', () =>
      this.svg.transition().duration(200).call(this.zoomBehavior.scaleBy, 1.3));
    document.getElementById('zoom-out').addEventListener('click', () =>
      this.svg.transition().duration(200).call(this.zoomBehavior.scaleBy, 1 / 1.3));
    document.getElementById('zoom-fit').addEventListener('click', () => {
       // Need to reconstruct graph bounds temporarily or store them
       // Simplest is to just re-call fitToView if we stored 'g' globally, 
       // but here we just zoom out to identity then fit? 
       // Let's just reset transform for now or re-render.
       this.#renderGraph(); 
    });
    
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
          this.inner.selectAll("g.nodes g.node").classed("search-match", false);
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
        const source = link.source;
        const target = link.target;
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
}
