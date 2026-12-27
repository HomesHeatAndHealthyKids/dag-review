export class CausalDAG {
  constructor(rawData) {
    this.Nodes = Object.fromEntries(
      Object.entries(rawData.nodeInfo).map(([id, node]) => [id, { ...node, inAdjustmentSet: false }])
    );
    this.Edges = { ...rawData.edgeInfo };
    this.Roles = { ...rawData.roles };
    this.ExcludedEdges = { ...rawData.excludedEdges };
    this.PlausibleBidirectionalEdges = { ...rawData.plausibleBidirectionalEdges };
    this.GitHubParams = { ...(rawData.githubParams || {}) };
    this.ChartParams = { ...rawData.chartParams };
    this.AdjustmentSet = new Set();

    this.#domains = this.#buildDomainDict();
    this.ExposureNode = this.#domains.Exposure?.nodes[0];
    this.OutcomeNode = this.#domains.Outcome?.nodes[0];
    if (!this.ExposureNode || !this.OutcomeNode) {
      throw new Error('DAG data must define one Exposure and one Outcome node.');
    }
    this.ExposureTitle = this.getName(this.ExposureNode);
    this.OutcomeTitle = this.getName(this.OutcomeNode);
    this.calculateAdjustmentSet(this.ExposureNode, this.OutcomeNode);
  }

  #domains;

  #buildDomainDict() {
    const domains = Object.fromEntries(
      Object.entries(this.Roles).map(([role, color]) => [role, { color, nodes: [] }])
    );
    for (const [id, node] of Object.entries(this.Nodes)) {
      domains[node.role]?.nodes.push(id);
    }
    return domains;
  }

  #parseEdges() {
    return Object.keys(this.Edges).map(key => {
      const match = key.match(/^(.+?)(?:->|[–—-])(.+)$/);
      if (!match) throw new Error(`Invalid edge key: ${key}`);
      const [, source, target] = match;
      if (!this.Nodes[source] || !this.Nodes[target]) {
        throw new Error(`Edge references an unknown node: ${key}`);
      }
      return [source, target];
    });
  }

  #childrenMap(edges) {
    const children = new Map(Object.keys(this.Nodes).map(id => [id, []]));
    for (const [source, target] of edges) children.get(source).push(target);
    return children;
  }

  #ancestors(nodes, parents) {
    const ancestors = new Set(nodes);
    const stack = [...nodes];
    while (stack.length) {
      for (const parent of parents.get(stack.pop()) || []) {
        if (!ancestors.has(parent)) {
          ancestors.add(parent);
          stack.push(parent);
        }
      }
    }
    return ancestors;
  }

  #dSeparated(source, target, conditioned, edges) {
    const parents = new Map(Object.keys(this.Nodes).map(id => [id, []]));
    for (const [from, to] of edges) parents.get(to).push(from);

    const ancestral = this.#ancestors([source, target, ...conditioned], parents);
    const moral = new Map([...ancestral].map(id => [id, new Set()]));
    const connect = (a, b) => {
      moral.get(a)?.add(b);
      moral.get(b)?.add(a);
    };

    for (const child of ancestral) {
      const childParents = (parents.get(child) || []).filter(parent => ancestral.has(parent));
      for (const parent of childParents) connect(parent, child);
      for (let i = 0; i < childParents.length; i++) {
        for (let j = i + 1; j < childParents.length; j++) {
          connect(childParents[i], childParents[j]);
        }
      }
    }

    const visited = new Set(conditioned);
    const stack = [source];
    while (stack.length) {
      const node = stack.pop();
      if (node === target) return false;
      if (visited.has(node)) continue;
      visited.add(node);
      for (const neighbor of moral.get(node) || []) {
        if (!conditioned.has(neighbor) && !visited.has(neighbor)) stack.push(neighbor);
      }
    }
    return true;
  }

  #findAdjustment(candidates, size, edges, exposureId, outcomeId, start = 0, prefix = []) {
    if (prefix.length === size) {
      return this.#dSeparated(exposureId, outcomeId, new Set(prefix), edges) ? [...prefix] : null;
    }
    for (let i = start; i <= candidates.length - (size - prefix.length); i++) {
      prefix.push(candidates[i]);
      const result = this.#findAdjustment(candidates, size, edges, exposureId, outcomeId, i + 1, prefix);
      prefix.pop();
      if (result !== null) return result;
    }
    return null;
  }

  calculateAdjustmentSet(exposureId, outcomeId) {
    if (!this.Nodes[exposureId] || !this.Nodes[outcomeId] || exposureId === outcomeId) {
      throw new Error('Exposure and outcome must be distinct node IDs in the DAG.');
    }
    this.AdjustmentSet = new Set();
    for (const node of Object.values(this.Nodes)) node.inAdjustmentSet = false;

    const edges = this.#parseEdges();
    const children = this.#childrenMap(edges);
    const descendants = new Set();
    const stack = [...(children.get(exposureId) || [])];
    while (stack.length) {
      const node = stack.pop();
      if (descendants.has(node)) continue;
      descendants.add(node);
      stack.push(...children.get(node));
    }

    // The backdoor graph removes all arrows leaving the exposure.
    const backdoorEdges = edges.filter(([source]) => source !== exposureId);
    const candidates = Object.keys(this.Nodes).filter(
      id => id !== exposureId && id !== outcomeId && !descendants.has(id)
        && this.Nodes[id].role !== 'Latent'
    );

    let adjustment = null;
    for (let size = 0; size <= candidates.length; size++) {
      adjustment = this.#findAdjustment(candidates, size, backdoorEdges, exposureId, outcomeId);
      if (adjustment !== null) {
        break;
      }
    }
    if (adjustment === null) {
      throw new Error(`No valid backdoor adjustment set exists for ${exposureId} and ${outcomeId}.`);
    }

    this.AdjustmentSet = new Set(adjustment);
    for (const [id, node] of Object.entries(this.Nodes)) {
      node.inAdjustmentSet = this.AdjustmentSet.has(id);
    }
    return new Set(this.AdjustmentSet);
  }

  getTestableAssumptions() {
    const nodes = Object.keys(this.Nodes);
    const edges = this.#parseEdges();
    const adjacent = new Set(edges.flatMap(([source, target]) => [
      `${source}|${target}`,
      `${target}|${source}`
    ]));
    const assumptions = [];

    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const left = nodes[i];
        const right = nodes[j];
        if (adjacent.has(`${left}|${right}`)) continue;

        const candidates = nodes.filter(id => id !== left && id !== right);
        let conditionedOn = null;
        for (let size = 0; size <= candidates.length; size++) {
          conditionedOn = this.#findAdjustment(candidates, size, edges, left, right);
          if (conditionedOn !== null) break;
        }
        if (conditionedOn === null) {
          throw new Error(`No d-separating set exists for ${left} and ${right}.`);
        }
        assumptions.push({ left, right, conditionedOn });
      }
    }
    return assumptions;
  }

  /**
   * Generates a testable assumption formula and regression specification for a specific relationship.
   * 
   * @param {string} outcomeId - The ID of the outcome node.
   * @param {string} exposureId - The ID of the exposure node.
   * @param {Array<string>} adjustmentIds - Array of node IDs in the adjustment set.
   * @returns {Object} An object containing the formula string and model specifications.
   */
  generateAssumptionFormula(outcomeId, exposureId, adjustmentIds = []) {
    const outcomeNode = this.Nodes[outcomeId];
    const exposureNode = this.Nodes[exposureId];

    if (!outcomeNode || !exposureNode) {
      throw new Error('Outcome and Exposure nodes must exist in the DAG.');
    }

    // Validate adjustment IDs and fetch nodes
    const adjustmentNodes = adjustmentIds.map(id => {
      const node = this.Nodes[id];
      if (!node) throw new Error(`Adjustment node ID ${id} not found in DAG.`);
      return node;
    });

    // 1. Construct the Formula String: "y ~ 1 + x + z + d"
    const yVar = outcomeNode.data_field;
    const xVar = exposureNode.data_field;

    if (!yVar || !xVar) {
      throw new Error('Outcome and Exposure nodes must have a "data_field" property.');
    }

    const adjustmentVars = adjustmentNodes.map(node => {
      if (!node.data_field) {
        return node.name;
        //       throw new Error(`Adjustment node ${node.name || id} missing "data_field".`);
      }
      return node.data_field;
    });

    const predictors = [xVar, ...adjustmentVars];
    const formula = `${yVar} ~ 1 + ${predictors.join(' + ')}`;

    // 2. Determine Model Family based on Outcome Data Type
    let modelFamily = 'gaussian';
    let linkFunction = 'identity';
    let interpretation = "Linear regression coefficient for x represents the change in y per unit change in x.";

    const outcome_data_type = null;
    if (!outcomeNode.data_type){
      outcome_data_type = modelFamily;
    }
    else
    {
      outcome_data_type = outcomeNode.data_type;
    }

    switch (outcome_data_type) {
      case 'binary':
        modelFamily = 'binomial';
        linkFunction = 'logit';
        interpretation = "Logistic regression: exp(coef) is the Odds Ratio for x affecting the probability of y=1.";
        break;
      case 'count':
        modelFamily = 'poisson';
        linkFunction = 'log';
        interpretation = "Poisson regression: exp(coef) is the Incidence Rate Ratio for x.";
        break;
      case 'ordinal':
        modelFamily = 'ordinal_logistic';
        linkFunction = 'logit';
        interpretation = "Proportional Odds Model: exp(coef) is the Odds Ratio for being in a higher category of y.";
        break;
      case 'categorical':
        modelFamily = 'multinomial';
        linkFunction = 'logit';
        interpretation = "Multinomial regression: Coefficients represent log-odds relative to the baseline category.";
        break;
      case 'continuous':
      default:
        modelFamily = 'gaussian';
        linkFunction = 'identity';
        break;
    }

    // 3. Construct Variable Specifications
    const variableSpecs = predictors.map(varName => {
      // Find the node object associated with this variable name
      let node;
      if (varName === xVar) node = exposureNode;
      else node = adjustmentNodes.find(n => n.data_field === varName);

      let termType = 'continuous';
      let coding = null;

      if (node && node.data_type) {
        if (node.data_type){
          switch (node.data_type) {
            case 'categorical':
            case 'ordinal':
              termType = 'factor';
              coding = 'treatment_contrasts';
              break;
            case 'binary':
              termType = 'binary';
              coding = '0/1 indicator';
              break;
            case 'count':
            case 'continuous':
              termType = 'numeric';
              break;
            default:
              termType = 'unknown';
          }
      }
      else
      {
          termType = 'numeric';
      }
      }

      return {
        field: varName,
        type: node ? node.data_type : 'unknown',
        termType,
        coding
      };
    });

    return {
      formula: formula,
      hypothesis: {
        null: `Coefficient of ${xVar} = 0`,
        alternative: `Coefficient of ${xVar} ≠ 0`,
        interpretation: interpretation
      },
      modelSpecification: {
        family: modelFamily,
        link: linkFunction,
        outcome: {
          field: yVar,
          type: outcomeNode.data_type
        },
        predictors: variableSpecs
      }
    };
  }

  isNodeExposureOrOutcome(id) {
    return id === this.ExposureNode || id === this.OutcomeNode;
  }

  getName(id) {
    return this.Nodes[id]?.name;
  }

  generateNodeId(name) {
    const words = String(name).toUpperCase().match(/[A-Z0-9]+/g) || [];
    if (!words.length) throw new Error('Node name must contain at least one letter or number.');

    const initials = words.map(word => word[0]).join('');
    let base = initials;
    for (const character of words.join('')) {
      if (base.length === 3) break;
      if (!base.includes(character)) base += character;
    }
    base = base.slice(0, 3).padEnd(3, 'X');

    const toNumber = id => [...id].reduce((value, character) => value * 26 + character.charCodeAt(0) - 65, 0);
    const toId = value => String.fromCharCode(
      65 + Math.floor(value / 676) % 26,
      65 + Math.floor(value / 26) % 26,
      65 + value % 26
    );
    const start = toNumber(base);
    for (let offset = 0; offset < 26 ** 3; offset++) {
      const candidate = toId((start + offset) % (26 ** 3));
      if (!this.Nodes[candidate]) return candidate;
    }
    throw new Error('No unused three-letter node IDs remain.');
  }

  addNode(id, { name, display_name, role, layer = 0 }) {
    if (!/^[A-Z]{3}$/.test(id) || this.Nodes[id]) {
      throw new Error(`Invalid or duplicate node ID: ${id}`);
    }
    if (!name?.trim() || !display_name?.trim()) {
      throw new Error('Node name and display name are required.');
    }
    if (!this.Roles[role] || role === 'Exposure' || role === 'Outcome') {
      throw new Error(`Invalid node role: ${role}`);
    }

    this.Nodes[id] = {
      name: name.trim(),
      display_name: display_name.trim(),
      desc: name.trim(),
      role,
      layer,
      inAdjustmentSet: false
    };
    this.#domains[role].nodes.push(id);
    this.calculateAdjustmentSet(this.ExposureNode, this.OutcomeNode);
    return this.Nodes[id];
  }

  addEdge(source, target) {
    if (!this.Nodes[source] || !this.Nodes[target]) {
      throw new Error('Both edge endpoints must be existing nodes.');
    }
    if (source === target) throw new Error('A node cannot cause itself.');

    const key = `${source}->${target}`;
    if (Object.hasOwn(this.Edges, key)) throw new Error(`The edge ${source} → ${target} already exists.`);

    const children = this.#childrenMap(this.#parseEdges());
    const visited = new Set();
    const stack = [target];
    while (stack.length) {
      const current = stack.pop();
      if (current === source) {
        throw new Error(`The edge ${source} → ${target} would create a cycle.`);
      }
      if (visited.has(current)) continue;
      visited.add(current);
      stack.push(...children.get(current));
    }

    const previousAdjustment = new Set(this.AdjustmentSet);
    this.Edges[key] = '';
    try {
      this.calculateAdjustmentSet(this.ExposureNode, this.OutcomeNode);
    } catch (error) {
      delete this.Edges[key];
      this.AdjustmentSet = previousAdjustment;
      for (const [id, node] of Object.entries(this.Nodes)) {
        node.inAdjustmentSet = previousAdjustment.has(id);
      }
      throw error;
    }
    return { source, target };
  }

  removeEdge(source, target) {
    const key = `${source}->${target}`;
    if (!Object.hasOwn(this.Edges, key)) throw new Error(`Unknown edge: ${source} → ${target}`);

    const rationale = this.Edges[key];
    const previousAdjustment = new Set(this.AdjustmentSet);
    delete this.Edges[key];
    try {
      this.calculateAdjustmentSet(this.ExposureNode, this.OutcomeNode);
    } catch (error) {
      this.Edges[key] = rationale;
      this.AdjustmentSet = previousAdjustment;
      for (const [id, node] of Object.entries(this.Nodes)) {
        node.inAdjustmentSet = previousAdjustment.has(id);
      }
      throw error;
    }
    return { source, target };
  }

  removeNode(id) {
    const node = this.Nodes[id];
    if (!node) throw new Error(`Unknown node: ${id}`);
    if (this.isNodeExposureOrOutcome(id)) {
      throw new Error('The Exposure and Outcome nodes cannot be deleted.');
    }

    const previousNodes = this.Nodes;
    const previousEdges = this.Edges;
    const previousExcludedEdges = this.ExcludedEdges;
    const previousBidirectionalEdges = this.PlausibleBidirectionalEdges;
    const previousRoleNodes = [...this.#domains[node.role].nodes];
    const previousAdjustment = new Set(this.AdjustmentSet);
    const edgeEntries = Object.entries(this.Edges);
    const withoutNode = entries => Object.fromEntries(entries.filter(([key]) => {
      const match = key.match(/^(.+?)(?:->|[–—-])(.+)$/);
      return !match || (match[1] !== id && match[2] !== id);
    }));

    this.Nodes = { ...this.Nodes };
    delete this.Nodes[id];
    this.Edges = withoutNode(edgeEntries);
    this.ExcludedEdges = withoutNode(Object.entries(this.ExcludedEdges));
    this.PlausibleBidirectionalEdges = withoutNode(Object.entries(this.PlausibleBidirectionalEdges));
    this.#domains[node.role].nodes = previousRoleNodes.filter(nodeId => nodeId !== id);

    try {
      this.calculateAdjustmentSet(this.ExposureNode, this.OutcomeNode);
    } catch (error) {
      this.Nodes = previousNodes;
      this.Edges = previousEdges;
      this.ExcludedEdges = previousExcludedEdges;
      this.PlausibleBidirectionalEdges = previousBidirectionalEdges;
      this.#domains[node.role].nodes = previousRoleNodes;
      this.AdjustmentSet = previousAdjustment;
      for (const [nodeId, existingNode] of Object.entries(this.Nodes)) {
        existingNode.inAdjustmentSet = previousAdjustment.has(nodeId);
      }
      throw error;
    }

    return node;
  }

  toExportData() {
    const edgeInfo = Object.fromEntries(
      this.#parseEdges().map(([source, target]) => [`${source}->${target}`, 'Rationale: To be determined'])
    );
    const nodeInfo = Object.fromEntries(
      Object.entries(this.Nodes).map(([id, node]) => [id, {
        name: node.name,
        display_name: node.display_name,
        desc: node.desc,
        role: node.role,
        layer: node.layer
      }])
    );

    return {
      edgeInfo,
      roles: { ...this.Roles },
      nodeInfo,
      adj: [...this.AdjustmentSet],
      excludedEdges: { ...this.ExcludedEdges },
      plausibleBidirectionalEdges: { ...this.PlausibleBidirectionalEdges },
      githubParams: { ...this.GitHubParams },
      chartParams: { ...this.ChartParams }
    };
  }

  getNodes() {
    return Object.entries(this.Nodes).map(([id, node]) => ({
      id,
      ...node,
      color: this.Roles[node.role],
      domain: node.role,
      inAdj: node.inAdjustmentSet
    }));
  }

  getEdges() {
    return this.#parseEdges().map(([source, target]) => ({ source, target }));
  }

  getEdgeList() {
    return this.#parseEdges();
  }

  getDomains() {
    return Object.fromEntries(
      Object.entries(this.#domains).map(([name, domain]) => [name, { ...domain, nodes: [...domain.nodes] }])
    );
  }

  getLayers() {
    const layers = [];
    for (const [id, node] of Object.entries(this.Nodes)) {
      (layers[node.layer] ||= []).push(id);
    }
    return layers;
  }
}
