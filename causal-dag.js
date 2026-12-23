export class CausalDAG {
 // Class for managing a Causal Dag
  Nodes = null;
  Roles = null;
  ExcludedEdges = null;
  ChartParams = null;
  ExposureNode = null;
  ExposureTitle = null;
  PlausibleBidirectionalEdges = null;
  OutcomeNode = null;
  OutcomeTitle = null;
  AdjustmentSet = null;
  #NameMap = null;
  #domains = null;
  XS = null;
  HSVG = null;

  constructor(data){
    this.Nodes =  data.nodeInfo;;   
    this.Edges  = data.edgeInfo;             
    this.Roles = data.roles;   
    this.ExcludedEdges = data.excludedEdges;
    this.ChartParams = data.chartParams;  
    this.PlausibleBidirectionalEdges = data.plausibleBidirectionalEdges;
     // Convert the array back to a Set if your logic depends on it being a Set
    this.AdjustmentSet = new Set(data.adj); 
    
    this.#NameMap = this.#createNodeNameMap();
    this.#domains = this.#buildDomainDict();
  };
  
  #createNodeNameMap() {
    return Object.entries(this.Nodes).reduce((accumulator, [nodeKey, nodeValue]) => {
      accumulator[nodeKey] = nodeValue.name;
      return accumulator;
    }, {});
  };

  // build a list of domains with the nodes that satisfy that role
  #buildDomainDict() {
      // Initialize the result object with keys from the roles dictionary
      const domainDict = {};
  
      for (const [roleName, color] of Object.entries(this.Roles)) {
        domainDict[roleName] = {
          color: color,
          nodes: []
        };
      }

      // Iterate over each node in nodeInfo to populate the nodes arrays
      for (const [nodeId, nodeData] of Object.entries(this.Nodes)) {
        const role = nodeData.role;
        
        // Only add if the role exists in our roles dictionary
        if (domainDict.hasOwnProperty(role)) {
          domainDict[role].nodes.push(nodeId);
        }
      }
      this.ExposureNode = domainDict.Exposure.nodes[0];
      this.ExposureTitle = this.getName(this.ExposureNode);
      this.OutcomeNode = domainDict.Outcome.nodes[0];
      this.OutcomeTitle = this.getName(this.OutcomeNode);
      return domainDict;
  };

  isNodeExposureOrOutcome(id){
    return (id===this.ExposureNode || id===this.OutcomeNode);
  }

 
  getName(id)
  {
    return this.#NameMap[id];
  }

  getEdgeList() {
    return Object.keys(this.Edges).map(key => {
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

  createLayersList() {
  // Create an object to hold arrays for each layer index
  const layersMap = {};

  // Iterate over each node in the nodeInfo dictionary
  for (const [nodeId, data] of Object.entries(this.Nodes)) {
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

  getD3Nodes(){

      const map_layers = this.createLayersList();
      
      const contElem = document.getElementById('svg-container');
      const W    = contElem.clientWidth;
      this.HSVG = contElem.clientHeight;
      this.XS   = W    / (map_layers.length + 1);
      const YS   = this.HSVG / 8;

      const nodes = Object.entries(this.#NameMap).map(id => {
        let lx = 0, lyRel = 0;
        for (let i = 0; i < map_layers.length; i++) {
          const idx = map_layers[i].indexOf(id);
          if (idx !== -1) { lx = i; lyRel = idx - (map_layers[i].length - 1) / 2; break; }
        }
        let node_role = this.Nodes[id[0]].role;
        let id_str = id[0];
        const obj = { id: id_str , x: (lx + 1) * this.XS, y: this.HSVG / 2 + lyRel * YS,
                      color: this.Roles[node_role], domain: node_role, inAdj: this.AdjustmentSet.has(id_str) };
        return obj;
      });
      return nodes;

  };

  buildEdgeDecisions(){
    this.buildExcludedEdges();
    this.buildBidirectionalEdges();
  }

  // Build the text on the Excluded Edges part of the "Edge Decisions" page
  buildExcludedEdges() {
    // Ensure the target container exists
    const container = document.getElementById('edg-excluded-group');
    if (!container) {
      console.warn("ELM: Target div 'edg-excluded-group' not found.");
      return;
    }

    // Clear existing content if any
    container.innerHTML = '';

    // Check if global variables are available
    if (typeof this.ExcludedEdges === 'undefined' || typeof this.Nodes === 'undefined') {
      console.error("ELM: EXCLUDED_EDGES or NODE_INFO is not defined in the global scope.");
      return;
    }

    // Iterate over each entry in EXCLUDED_EDGES
    for (const [edgeKey, rationale] of Object.entries(this.ExcludedEdges)) {
      // Split the key (e.g., "CLR-CIF") into two nodes
      const parts = edgeKey.replace('->','|').split('|');

      if (parts.length !== 2) {
        console.warn(`ELM: Invalid edge format found: ${edgeKey}`);
        continue;
      }

      const node1Code = parts[0];
      const node2Code = parts[1];

      // Retrieve node details for display (optional enhancement for clarity)
      const node1Info = this.Nodes[node1Code];
      const node2Info = this.Nodes[node2Code];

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
  };

  buildBidirectionalEdges() {
    // Target the tbody specifically inside the .edg-table
    const tableBody = document.querySelector('table.edg-table tbody');
    
    if (!tableBody) {
      console.warn("ELM: Could not find <tbody> inside <table class='edg-table'>.");
      return;
    }

    // Validate global data existence
    if (typeof this.PlausibleBidirectionalEdges === 'undefined' || typeof this.Nodes === 'undefined') {
      console.error("ELM: Required data objects (PLAUSIBLE_BIDIRECTIONAL_EDGES or NODE_INFO) are missing.");
      return;
    }

    // Clear existing content in the tbody
    tableBody.innerHTML = '';

    // Iterate over each edge entry
    for (const [edgeKey, edgeData] of Object.entries(this.PlausibleBidirectionalEdges)) {
      const parts = edgeKey.split('-');
      
      if (parts.length !== 2) {
        console.warn(`ELM: Invalid edge format found: ${edgeKey}`);
        continue;
      }

      const node1 = parts[0];
      const node2 = parts[1];

      // Retrieve node information
      const info1 = this.Nodes[node1] || {};
      const info2 = this.Nodes[node2] || {};

      // Determine which node is the confounder for the "Class" column
      let confounderCode = info1.role;

      // Clean the effect string (remove "Rationale: " prefix)
      let effectText = edgeData.effect;
      if (effectText && effectText.startsWith("Rationale: ")) {
        effectText = effectText.substring(11);
      }
      const full_name1 = this.getName(node1) || {}
      const full_name2 = this.getName(node2) || {}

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
  };


  buildDefinitions() {
    const groups = document.getElementById('def-groups');
    if (!groups) return;
    for (const [dom, info] of Object.entries(this.#domains)) {
      const cards = info.nodes.map(id => {
        const ni = this.Nodes[id];
        if (!ni) return '';
        // Description text drops the leading "Name: " prefix already shown as the heading.
        const desc = ni.desc.replace(/^[^:]+:\s*/, '');
        return `<div class="def-card" style="--accent:${info.color}">
          <div class="def-head">
            <span class="def-name">${this.getName(id)}</span>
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
  };
  
  buildAssumptions() {
    const asmIntro = document.getElementById('asm-intro-change');
    if (!asmIntro) return;
    asmIntro.innerHTML = `The causal interpretation of this Directed Acyclic Graph (DAG) rests on a set of identifying assumptions. <strong>Validating these assumptions is a critical prerequisite before proceeding with any causal analysis.</strong> 
    These conditions must hold for the estimated effect of the <span class="em">${this.ExposureTitle} (Exposure)</span> on the <span class="em">${this.OutcomeTitle} (Outcome)</span> 
    to be interpreted causally rather than as a mere statistical association. `
  };
  
  setLegendText() {
    const legendBody = document.getElementById('legend-body-text');
    
    if (!legendBody) {
      console.error("Element with ID 'legend-body-text' not found.");
      return;
    }

    let htmlContent = '';

    // 1. Generate rows for each domain in the DOMAINS constant
    for (const [label, data] of Object.entries(this.#domains)) {
      if (label=="Exposure")
      {
        htmlContent += `
          <div class="li">
            <div class="sw" style="background:${data.color}"></div>
            ${label} (${this.ExposureTitle})
          </div>`

      }
      else{
          if (label == "Outcome")
          {
            htmlContent += `
              <div class="li">
                <div class="sw" style="background:${data.color}"></div>
                ${label} (${this.OutcomeTitle})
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
  };

  setExposureOutcomePaths(){
   // 2. Select the button element
      const btn = document.getElementById('btn-paths');

      // 3. Update the text content
      if (btn) {
        btn.textContent = `${this.ExposureNode} → ${this.OutcomeNode} paths`;
        // Optional: Add a title tooltip
        btn.title = `Show all causal paths from ${this.ExposureNode} to ${this.OutcomeNode}`;
      } else {
        console.error("Button wit ID 'btn-paths' not found.");
      };

      const txtElem = document.getElementById('txt_header');
      if (txtElem)
      {
        txtElem.innerHTML  = `${this.ChartParams.Title}<span class="arrow">·</span>${this.ExposureTitle}<span class="arrow">→</span>${this.OutcomeTitle}`      
      }
      else 
      {
        console.error("Header text element not founds")
      }
    };
};
