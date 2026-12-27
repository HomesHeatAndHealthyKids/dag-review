export class UIRenderer {
  #escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
  }

  renderStaticViews(dag, github) {
    this.#renderDefinitions(dag);
    this.#renderEdgeDecisions(dag);
    this.renderRecommendations(dag);
    this.#renderLegend(dag);
    this.#renderHeader(dag);
    this.#renderAbout(github);
  }

  renderDefinitions(dag) {
    this.#renderDefinitions(dag);
  }

  renderNodePanel(dag, github, nodeId, parents, children) {
    const node = dag.Nodes[nodeId];
    const parentBadges = parents.map(id => `<span class="badge">${this.#escape(dag.Nodes[id].display_name.replace('\n', ' '))}</span>`).join('');
    const childBadges = children.map(id => `<span class="badge">${this.#escape(dag.Nodes[id].display_name.replace('\n', ' '))}</span>`).join('');
    const adjustmentTag = node.inAdjustmentSet ? '<span class="adj-tag">✓ Adjustment set</span>' : '';
    document.getElementById('panel-content').innerHTML = `
      <h3 style="color:${this.#escape(dag.Roles[node.role])}">${this.#escape(node.name)}</h3>
      <div class="sub">${this.#escape(node.role)}</div>${adjustmentTag}
      <div class="node-def">${this.#escape(node.desc)}</div>
      <div class="node-role"><span class="node-role-label">Hypothesised role</span> ${this.#escape(node.role)}</div>
      <div class="sec">Direct causes (${parents.length})</div>
      <div>${parentBadges || '<span style="color:#444">—</span>'}</div>
      <div class="sec">Direct effects (${children.length})</div>
      <div>${childBadges || '<span style="color:#444">—</span>'}</div>
      ${this.#feedback(github, github.nodes[nodeId], this.#nodeActions(dag, nodeId))}`;
    document.getElementById('panel').classList.add('on');
  }

  renderEdgePanel(dag, github, source, target) {
    const key = `${source}-${target}`;
    document.getElementById('panel-content').innerHTML = `
      <div class="edge-arrow">${this.#escape(dag.getName(source))} → ${this.#escape(dag.getName(target))}</div>
      <div class="sub">${this.#escape(dag.Nodes[source].role)} → ${this.#escape(dag.Nodes[target].role)}</div>
      <div class="edge-body">${this.#escape(dag.Edges[`${source}->${target}`] || 'No rationale recorded for this edge.')}</div>
      ${this.#feedback(github, github.edges[key], this.#edgeActions(dag, source, target))}`;
    document.getElementById('panel').classList.add('on');
  }

  renderFeedbackStatus(github) {
    const status = document.getElementById('fb-status');
    const text = status?.querySelector('.txt');
    if (!text) return;
    status.classList.remove('ok', 'err');
    if (github.error) {
      status.classList.add('err');
      text.textContent = 'feedback: offline';
    } else if (github.loaded) {
      status.classList.add('ok');
      const count = Object.values(github.nodes).reduce((sum, group) => sum + group.issues.length, 0)
        + Object.values(github.edges).reduce((sum, group) => sum + group.issues.length, 0)
        + github.general.length;
      text.textContent = `feedback: ${count} issue${count === 1 ? '' : 's'}`;
    } else {
      text.textContent = 'feedback: loading…';
    }
  }

  renderTabs() {
    const tabButtons = document.querySelectorAll('#tabs .tab');
    const views = {
      dag: document.getElementById('svg-container'),
      definitions: document.getElementById('definitions-view'),
      assumptions: document.getElementById('assumptions-view'),
      recommendations: document.getElementById('recommendations-view'),
      edges: document.getElementById('edges-view'),
      about: document.getElementById('about-view')
    };
    const toolbar = document.getElementById('toolbar');
    tabButtons.forEach(button => button.addEventListener('click', () => {
      const view = button.dataset.view;
      tabButtons.forEach(tab => tab.classList.toggle('active', tab === button));
      views.dag.style.display = view === 'dag' ? 'block' : 'none';
      toolbar.style.display = view === 'dag' ? 'flex' : 'none';
      for (const [name, element] of Object.entries(views)) {
        if (name !== 'dag') element.classList.toggle('on', name === view);
      }
    }));
  }

  renderRecommendations(dag) {
    const adjustmentBody = document.querySelector('#adjustment-set-table tbody');
    adjustmentBody.replaceChildren();
    const adjustmentIds = [...dag.AdjustmentSet];
    const adjustmentNames = adjustmentIds.map(id => dag.getName(id));
    const showAdjustmentFormula = () => {
      const exposureName = dag.getName(dag.ExposureNode);
      const outcomeName = dag.getName(dag.OutcomeNode);
      const adjustmentDescription = adjustmentNames.length ? adjustmentNames.join(', ') : 'none';
      this.#showAssumptionFormula(
        dag,
        dag.OutcomeNode,
        dag.ExposureNode,
        adjustmentIds,
        'Exposure-outcome model',
        'Adjustment set',
        `Regression specification for the effect of ${exposureName} on ${outcomeName}, adjusted for ${adjustmentDescription}.`
      );
    };
    for (const id of adjustmentIds) {
      const row = document.createElement('tr');
      const node = document.createElement('td');
      node.textContent = `${dag.getName(id)} (${id})`;
      const role = document.createElement('td');
      role.textContent = dag.Nodes[id].role;
      const action = document.createElement('td');
      action.append(this.#formulaButton(showAdjustmentFormula));
      row.append(node, role, action);
      adjustmentBody.append(row);
    }
    if (!adjustmentIds.length) {
      const row = document.createElement('tr');
      const message = document.createElement('td');
      message.colSpan = 2;
      message.textContent = 'No adjustment required for this DAG.';
      const action = document.createElement('td');
      action.append(this.#formulaButton(showAdjustmentFormula));
      row.append(message, action);
      adjustmentBody.append(row);
    }

    const nodeOptions = document.getElementById('recommendation-node-options');
    nodeOptions.replaceChildren();
    for (const [id, node] of Object.entries(dag.Nodes)) {
      const option = document.createElement('option');
      option.value = id;
      option.label = `${node.name} (${id})`;
      nodeOptions.append(option);
    }

    const assumptionsBody = document.querySelector('#testable-assumptions-table tbody');
    assumptionsBody.replaceChildren();
    for (const { left, right, conditionedOn } of dag.getTestableAssumptions()) {
      const row = document.createElement('tr');
      const relatedIds = [left, right, ...conditionedOn];
      row.dataset.endpoints = `${left} ${right}`;
      row.dataset.searchable = relatedIds.map(id => (
        `${id} ${dag.Nodes[id].name} ${dag.Nodes[id].display_name}`
      )).join(' ').toLowerCase();

      const pair = document.createElement('td');
      pair.innerHTML = `${dag.getName(left)} (${left})   <span style="display:inline-block; line-height:1;">
    &#8869;<span style="margin-left:-0.6em;">&#8869;</span>
  </span>  ${dag.getName(right)} (${right})`;
      const conditioning = document.createElement('td');
      conditioning.textContent = conditionedOn.length
        ? conditionedOn.map(id => `${dag.getName(id)} (${id})`).join(', ')
        : 'None';
      const actionCell = document.createElement('td');
      actionCell.append(this.#formulaButton(() => {
        const conditioningNames = conditionedOn.map(id => dag.getName(id)).join(', ');
        const condition = conditioningNames ? `, conditional on ${conditioningNames}` : '';
        this.#showAssumptionFormula(
          dag,
          right,
          left,
          conditionedOn,
          `${dag.getName(left)} ⫫ ${dag.getName(right)}`,
          'Conditional independence',
          `${dag.getName(left)} is independent of ${dag.getName(right)}${condition}.`
        );
      }));
      row.append(pair, conditioning, actionCell);
      assumptionsBody.append(row);
    }

    const search = document.getElementById('recommendation-node-search');
    const showAll = document.getElementById('recommendation-show-all');
    if (search.dataset.bound !== 'true') {
      search.addEventListener('input', () => this.#filterRecommendations(dag));
      showAll.addEventListener('change', () => this.#filterRecommendations(dag));
      search.dataset.bound = 'true';
    }
    this.#filterRecommendations(dag);
  }

  #showAssumptionFormula(dag, outcomeId, exposureId, adjustmentIds, titleText, contextHeading, contextText) {
    const result = dag.generateAssumptionFormula(outcomeId, exposureId, adjustmentIds);
    const dialog = document.getElementById('assumption-formula-dialog');
    const title = document.getElementById('assumption-formula-title');
    const content = document.getElementById('assumption-formula-content');
    title.textContent = titleText;
    content.replaceChildren();

    const addSection = heading => {
      const section = document.createElement('section');
      section.className = 'assumption-formula-section';
      const sectionHeading = document.createElement('h3');
      sectionHeading.textContent = heading;
      section.append(sectionHeading);
      content.append(section);
      return section;
    };
    const addDetail = (container, label, value) => {
      const detail = document.createElement('div');
      detail.className = 'assumption-formula-detail';
      const name = document.createElement('dt');
      name.textContent = label;
      const description = document.createElement('dd');
      description.textContent = value;
      detail.append(name, description);
      container.append(detail);
    };

    const context = addSection(contextHeading);
    const statement = document.createElement('p');
    statement.textContent = contextText;
    context.append(statement);

    const model = result.modelSpecification;
    const regression = addSection('Regression specification');
    const formula = document.createElement('code');
    formula.className = 'assumption-formula-code';
    formula.textContent = result.formula;
    regression.append(formula);
    const modelDetails = document.createElement('dl');
    modelDetails.className = 'assumption-formula-details';
    addDetail(modelDetails, 'Model family', model.family);
    addDetail(modelDetails, 'Link function', model.link);
    addDetail(
      modelDetails,
      'Outcome',
      `${dag.getName(outcomeId)} (${model.outcome.field}${model.outcome.type ? `; ${model.outcome.type}` : ''})`
    );
    regression.append(modelDetails);

    const predictors = addSection('Predictors');
    const predictorList = document.createElement('ul');
    predictorList.className = 'assumption-formula-predictors';
    for (const [index, predictor] of model.predictors.entries()) {
      const nodeId = [exposureId, ...adjustmentIds][index];
      const item = document.createElement('li');
      item.textContent = `${dag.getName(nodeId)} (${predictor.field}) — ${predictor.termType}`
        + `${predictor.coding ? `, ${predictor.coding}` : ''}`;
      predictorList.append(item);
    }
    predictors.append(predictorList);

    const hypothesis = addSection('Hypothesis and interpretation');
    const hypothesisDetails = document.createElement('dl');
    hypothesisDetails.className = 'assumption-formula-details';
    addDetail(hypothesisDetails, 'Null', result.hypothesis.null);
    addDetail(hypothesisDetails, 'Alternative', result.hypothesis.alternative);
    hypothesis.append(hypothesisDetails);
    const interpretation = document.createElement('p');
    interpretation.textContent = result.hypothesis.interpretation;
    hypothesis.append(interpretation);

    dialog.showModal();
  }

  #formulaButton(onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'assumption-formula-btn';
    button.textContent = 'View formula';
    button.addEventListener('click', onClick);
    return button;
  }

  renderDomainButtons(dag, onToggle) {
    const toolbar = document.getElementById('toolbar');
    for (const [domain, color] of Object.entries(dag.Roles)) {
      const button = document.createElement('button');
      button.className = 'btn domain-btn active';
      button.style.borderLeftColor = color;
      button.textContent = domain;
      button.addEventListener('click', () => {
        button.classList.toggle('active');
        onToggle(domain, button.classList.contains('active'));
      });
      toolbar.appendChild(button);
    }
  }

  #appendTextRow(body, values, colSpan = 1) {
    const row = document.createElement('tr');
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      if (values.length === 1) cell.colSpan = colSpan;
      row.append(cell);
    }
    body.append(row);
  }

  #renderDefinitions(dag) {
    const groups = document.getElementById('def-groups');
    groups.replaceChildren();
    for (const [domain, info] of Object.entries(dag.getDomains())) {
      const cards = info.nodes.map(id => {
        const node = dag.Nodes[id];
        const description = node.desc.replace(/^[^:]+:\s*/, '');
        return `<div class="def-card" style="--accent:${this.#escape(info.color)}">
          <div class="def-head"><span class="def-name">${this.#escape(node.name)}</span>
          <span class="def-abbr">${this.#escape(id)}</span><span class="def-role">${this.#escape(node.role)}</span></div>
          <div class="def-desc">${this.#escape(description.charAt(0).toUpperCase() + description.slice(1))}</div>
        </div>`;
      }).join('');
      groups.insertAdjacentHTML('beforeend', `<div class="def-group" style="--accent:${this.#escape(info.color)}">
        <h2><span class="dot"></span>${this.#escape(domain)}</h2><div class="def-list">${cards}</div></div>`);
    }
  }

  #filterRecommendations(dag) {
    const query = document.getElementById('recommendation-node-search').value.trim().toLowerCase();
    const showAll = document.getElementById('recommendation-show-all').checked;
    const rows = [...document.querySelectorAll('#testable-assumptions-table tbody tr')];
    let visible = 0;
    for (const row of rows) {
      const endpoints = row.dataset.endpoints.split(' ');
      const isExposureOrOutcome = endpoints.some(id => dag.isNodeExposureOrOutcome(id));
      const matches = query
        ? row.dataset.searchable.includes(query)
        : showAll || isExposureOrOutcome;
      row.hidden = !matches;
      if (matches) visible++;
    }
    document.getElementById('recommendation-count').textContent =
      `${visible} of ${rows.length} implications`;
  }

  #renderEdgeDecisions(dag) {
    const excluded = document.getElementById('edg-excluded-group');
    excluded.replaceChildren();
    for (const [key, rationale] of Object.entries(dag.ExcludedEdges)) {
      const [source, target] = key.split(/->|[–—-]/);
      const card = document.createElement('div');
      card.className = 'edg-card';
      const name = document.createElement('div');
      name.className = 'edg-name';
      name.textContent = `${dag.Nodes[source]?.desc || source} (${source}) → ${dag.Nodes[target]?.desc || target} (${target})`;
      const reason = document.createElement('div');
      reason.className = 'edg-desc';
      reason.textContent = rationale.replace(/^Rationale:\s*/, '');
      card.append(name, reason);
      excluded.append(card);
    }

    const body = document.querySelector('table.edg-table tbody');
    body.replaceChildren();
    for (const [key, data] of Object.entries(dag.PlausibleBidirectionalEdges)) {
      const [source, target] = key.split('-');
      this.#appendTextRow(body, [
        `${dag.getName(source)} — ${dag.getName(target)}`,
        `${source} → ${target}`,
        dag.Nodes[source].role,
        (data.effect || '').replace(/^Rationale:\s*/, ''),
        data.resolution || ''
      ]);
    }
  }

  #renderLegend(dag) {
    const legend = document.getElementById('legend-body-text');
    const domains = Object.entries(dag.getDomains()).map(([name, data]) => {
      const title = name === 'Exposure' ? dag.ExposureTitle : name === 'Outcome' ? dag.OutcomeTitle : null;
      return `<div class="li"><div class="sw" style="background:${this.#escape(data.color)}"></div>${this.#escape(name)}${title ? ` (${this.#escape(title)})` : ''}</div>`;
    }).join('');
    const existingSymbols = legend.innerHTML.slice(legend.innerHTML.indexOf('<hr'));
    legend.innerHTML = `${domains}${existingSymbols}`;
  }

  #renderHeader(dag) {
    document.getElementById('txt_header').innerHTML =
      `${this.#escape(dag.ChartParams.Title)}<span class="arrow">·</span>${this.#escape(dag.ExposureTitle)}<span class="arrow">→</span>${this.#escape(dag.OutcomeTitle)}`;
    const paths = document.getElementById('btn-paths');
    paths.textContent = `${dag.ExposureNode} → ${dag.OutcomeNode} paths`;
    paths.title = `Show all causal paths from ${dag.ExposureNode} to ${dag.OutcomeNode}`;
    document.getElementById('asm-intro-change').innerHTML =
      `The causal interpretation of this Directed Acyclic Graph (DAG) rests on a set of identifying assumptions. <strong>Validating these assumptions is a critical prerequisite before proceeding with any causal analysis.</strong> These conditions must hold for the estimated effect of the <span class="em">${this.#escape(dag.ExposureTitle)} (Exposure)</span> on the <span class="em">${this.#escape(dag.OutcomeTitle)} (Outcome)</span> to be interpreted causally rather than as a mere statistical association.`;
  }

  #renderAbout(github) {
    document.getElementById('about_txt').innerHTML =
      `This version of their DAG code uses a JSON file to store all elements of the DAG. Updating the JSON will update the DAG. DAG source code is available at <a href="${this.#escape(github.repoUrl())}" target="_blank" rel="noopener">GitHub</a>. A static version of the documentation can be found at <a href="${this.#escape(github.graphDocUrl('graph-documentation.md'))}" target="_blank" rel="noopener">Graph Documentation</a>`;
  }

  #feedback(github, data, actions) {
    const issues = data?.issues || [];
    let summary;
    if (!github.loaded && !github.error) {
      summary = '<span class="fb-loading">Loading…</span>';
    } else if (github.error) {
      summary = '<span class="fb-error">Cannot reach GitHub. Try again later.</span>';
    } else if (issues.length) {
      summary = `<span class="up">👍 ${data.up}</span><span class="down">👎 ${data.down}</span><span style="color:#8a92b8">· ${issues.length} thread${issues.length === 1 ? '' : 's'}</span>`;
    } else {
      summary = '<span class="none">No feedback yet.</span>';
    }
    const issueLinks = (github.loaded ? issues : []).slice(0, 5).map(issue =>
      `<a class="fb-issue" href="${this.#escape(issue.url)}" target="_blank" rel="noopener"><span class="ttl">#${issue.number} · ${this.#escape(issue.title)}</span><span class="meta"><span class="u">👍 ${issue.up}</span><span class="d">👎 ${issue.down}</span>${issue.state === 'closed' ? '<span style="color:#8a92b8">closed</span>' : ''}</span></a>`
    ).join('');
    const actionLinks = actions.map(action => {
      if (action.type === 'create-edge') {
        return `<button class="fb-btn dag-edit-action" type="button" data-create-edge-from="${this.#escape(action.nodeId)}">${this.#escape(action.text)}</button>`;
      }
      if (action.type === 'delete-node') {
        const disabled = action.disabled ? ' disabled title="Exposure and Outcome nodes cannot be deleted."' : '';
        return `<button class="fb-btn dag-edit-action" type="button" data-delete-node="${this.#escape(action.nodeId)}"${disabled}>${this.#escape(action.text)}</button>`;
      }
      if (action.type === 'remove-edge') {
        return `<button class="fb-btn dag-edit-action" type="button" data-remove-edge-source="${this.#escape(action.source)}" data-remove-edge-target="${this.#escape(action.target)}">${this.#escape(action.text)}</button>`;
      }
      return `<a class="fb-btn${action.primary ? ' primary' : ''}" target="_blank" rel="noopener" href="${this.#escape(github.newIssueUrl(action))}">${this.#escape(action.text)}</a>`;
    }).join('');
    return `<div class="fb-sec">Expert feedback</div><div class="fb-summary">${summary}</div>${issueLinks}<div class="fb-actions">${actionLinks}</div><div id="node-action-status" role="status" aria-live="polite"></div>`;
  }

  #nodeActions(dag, id) {
    const name = dag.getName(id);
    const footer = '\n\n---\n*Please react with 👍 to support, 👎 to decline once the discussion has settled.*\n';
    return [
      { title: `[node] ${id}: `, body: `**Node:** ${name} (\`${id}\`)\n\n**Your comment:**\n\n${footer}`, labels: ['node'], text: 'Comment on node', primary: true },
      { title: `[node] ${id}: propose new edge involving this node`, body: `**Propose a new edge involving:** ${name} (\`${id}\`)\n\n**Direction (X → Y):**\n\n**Justification (mechanism, citation if any):**\n\n${footer}`, labels: ['node', 'add-edge'], text: 'Propose new edge' },
      { type: 'create-edge', nodeId: id, text: 'Create new edge' },
      {
        type: 'delete-node',
        nodeId: id,
        text: 'Delete node',
        disabled: dag.isNodeExposureOrOutcome(id)
      }
    ];
  }

  #edgeActions(dag, source, target) {
    const sourceName = dag.getName(source);
    const targetName = dag.getName(target);
    const signature = `\`${source} → ${target}\``;
    const footer = '\n\n---\n*Please react with 👍 to support, 👎 to decline once the discussion has settled.*\n';
    return [
      { title: `[edge] ${source} -> ${target}: `, body: `**Edge:** ${sourceName} → ${targetName} (${signature})\n\n**Your comment:**\n\n${footer}`, labels: ['edge'], text: 'Comment', primary: true },
      { title: `[edge] ${source} -> ${target}: propose removal`, body: `**Edge proposed for removal:** ${sourceName} → ${targetName} (${signature})\n\n**Reason this edge should be removed:**\n\n${footer}`, labels: ['edge', 'remove-edge'], text: 'Propose removal' },
      { title: `[edge] ${source} -> ${target}: propose reversal`, body: `**Edge proposed for reversal:** currently ${sourceName} → ${targetName}; propose ${targetName} → ${sourceName}\n\n**Reason the direction should be reversed:**\n\n${footer}`, labels: ['edge', 'reverse-edge'], text: 'Propose reversal' },
      { type: 'remove-edge', source, target, text: 'Remove edge' }
    ];
  }
}
