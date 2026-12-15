// validate-graph.js
const fs = require('fs');
const path = require('path');

const JSON_FILE_PATH = path.join(__dirname, 'dag-data.json');

console.log(`🔍 Validating ${JSON_FILE_PATH}...`);

let data;
try {
  const fileContent = fs.readFileSync(JSON_FILE_PATH, 'utf8');
  data = JSON.parse(fileContent);
} catch (err) {
  console.error(`❌ CRITICAL ERROR: Failed to read or parse JSON file.`);
  console.error(err.message);
  process.exit(1);
}

let errors = [];
let warnings = [];

// --- 0. Establish Master Node List ---
if (!data.nodeInfo || typeof data.nodeInfo !== 'object') {
  errors.push("Missing or invalid 'nodeInfo' object. This is the master list of nodes.");
  process.exit(1); // Cannot proceed without nodes
}
const validNodes = new Set(Object.keys(data.nodeInfo));
console.log(`   Found ${validNodes.size} valid nodes.`);

// --- 1. Validate rawEdges ---
if (!Array.isArray(data.rawEdges)) {
  errors.push("'rawEdges' must be an array.");
} else {
  const rawEdgeSet = new Set(); // To check for duplicates and consistency later
  
  data.rawEdges.forEach((edge, index) => {
    if (!Array.isArray(edge) || edge.length !== 2) {
      errors.push(`rawEdges[#${index}]: Must be an array of two strings [source, target].`);
      return;
    }
    
    const [source, target] = edge;
    const edgeKey = `${source}-${target}`;

    // Check for duplicates
    if (rawEdgeSet.has(edgeKey)) {
      warnings.push(`rawEdges[#${index}]: Duplicate edge detected (${edgeKey}).`);
    }
    rawEdgeSet.add(edgeKey);

    // Check node existence
    if (!validNodes.has(source)) {
      errors.push(`rawEdges[#${index}]: Source node '${source}' does not exist in nodeInfo.`);
    }
    if (!validNodes.has(target)) {
      errors.push(`rawEdges[#${index}]: Target node '${target}' does not exist in nodeInfo.`);
    }

    // Check self-loops
    if (source === target) {
      warnings.push(`rawEdges[#${index}]: Self-loop detected (${source} -> ${target}).`);
    }
  });

  // Store for cross-reference
  data._rawEdgeSet = rawEdgeSet; 
}

// --- 2. Validate edgeRationale ---
if (!data.edgeRationale || typeof data.edgeRationale !== 'object') {
  errors.push("Missing 'edgeRationale' object.");
} else {
  Object.keys(data.edgeRationale).forEach((key) => {
    const parts = key.split('-');
    
    if (parts.length !== 2) {
      errors.push(`edgeRationale['${key}']: Invalid format. Expected 'SOURCE-TARGET'.`);
      return;
    }

    const [source, target] = parts;

    // Check if nodes exist
    if (!validNodes.has(source)) {
      errors.push(`edgeRationale['${key}']: Source node '${source}' is NOT a valid node.`);
    }
    if (!validNodes.has(target)) {
      errors.push(`edgeRationale['${key}']: Target node '${target}' is NOT a valid node.`);
    }

    // Check consistency: Must exist in rawEdges
    if (!data._rawEdgeSet || !data._rawEdgeSet.has(key)) {
      errors.push(`edgeRationale['${key}']: Defined here but MISSING from 'rawEdges' array.`);
    }
  });
}

// --- 3. Validate display ---
if (data.display && typeof data.display === 'object') {
  Object.keys(data.display).forEach((key) => {
    if (!validNodes.has(key)) {
      errors.push(`display['${key}']: Key does not exist in nodeInfo.`);
    }
  });
} else {
  warnings.push("Missing 'display' object. Node labels may fall back to IDs.");
}

// --- 4. Validate layers ---
if (!Array.isArray(data.layers)) {
  errors.push("'layers' must be an array.");
} else {
  data.layers.forEach((layer, lIndex) => {
    if (!Array.isArray(layer)) {
      errors.push(`layers[#${lIndex}]: Must be an array of node IDs.`);
      return;
    }
    layer.forEach((nodeId, nIndex) => {
      if (!validNodes.has(nodeId)) {
        errors.push(`layers[#${lIndex}][#${nIndex}]: Node '${nodeId}' does not exist in nodeInfo.`);
      }
    });
  });
  
  // Optional: Check if all nodes are represented in layers? 
  // (Uncomment if you require every node to be in a layer)
  /*
  const layeredNodes = new Set(data.layers.flat());
  validNodes.forEach(node => {
    if (!layeredNodes.has(node)) {
      warnings.push(`Node '${node}' is defined but not included in any layer.`);
    }
  });
  */
}

// --- 5. Validate domains ---
if (data.domains && typeof data.domains === 'object') {
  const hexRegex = /^#[0-9A-F]{6}$/i;
  Object.entries(data.domains).forEach(([domainName, config]) => {
    if (!config.color) {
      errors.push(`domains['${domainName}']: Missing 'color' property.`);
    } else if (!hexRegex.test(config.color)) {
      errors.push(`domains['${domainName}']: Invalid color format '${config.color}'. Expected Hex (e.g., #FFFFFF).`);
    }

    if (Array.isArray(config.nodes)) {
      config.nodes.forEach((nodeId) => {
        if (!validNodes.has(nodeId)) {
          errors.push(`domains['${domainName}'].nodes: Node '${nodeId}' does not exist in nodeInfo.`);
        }
      });
    }
  });
} else {
  warnings.push("Missing 'domains' object. Node coloring may be default.");
}

// --- 6. Logic Constraints: Mediators must have incoming edges ---
if (data.rawEdges) {
  const inDegree = {};
  validNodes.forEach(node => inDegree[node] = 0);
  
  data.rawEdges.forEach(([source, target]) => {
    if (validNodes.has(target)) {
      inDegree[target]++;
    }
  });

  const mediators = Object.entries(data.nodeInfo)
    .filter(([id, info]) => info.role === 'Mediator')
    .map(([id]) => id);

  mediators.forEach(nodeId => {
    if (inDegree[nodeId] === 0) {
      errors.push(`LOGIC ERROR: Mediator '${nodeId}' has 0 incoming edges. Every mediator must be influenced by at least one other node.`);
    }
  });
}

// --- Final Report ---
console.log("\n" + "=".repeat(50));

if (errors.length > 0) {
  console.error(`❌ VALIDATION FAILED with ${errors.length} error(s):`);
  errors.forEach(err => console.error(`   - ${err}`));
  console.error("=".repeat(50));
  console.error("Fix these errors in dag-data.json before committing.");
  process.exit(1); 
}

if (warnings.length > 0) {
  console.warn(`⚠️  PASSED with ${warnings.length} warning(s):`);
  warnings.forEach(w => console.warn(`   - ${w}`));
  console.warn("=".repeat(50));
} else {
  console.log("✅ VALIDATION SUCCESSFUL! All constraints met.");
  console.log("=".repeat(50));
}

process.exit(0);
