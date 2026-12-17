# validate_graph.py
import os
import json
import sys
import re
from pathlib import Path

# Determine the directory where the script is located
script_dir = os.path.dirname(os.path.abspath(__file__))
JSON_DIR = Path(os.path.join(script_dir, '..')) # Go up one level
JSON_FILE_PATH = JSON_DIR / Path('dag-data.json')

print(f"🔍 Validating {JSON_FILE_PATH}...")

data = None
try:
    with open(JSON_FILE_PATH, 'r', encoding='utf-8') as f:
        file_content = f.read()
        data = json.loads(file_content)
except (FileNotFoundError, json.JSONDecodeError) as err:
    print(f"❌ CRITICAL ERROR: Failed to read or parse JSON file.")
    print(str(err))
    sys.exit(1)

errors = []
warnings = []

# --- 0. Establish Master Node List ---
if not isinstance(data.get('nodeInfo'), dict):
    errors.append("Missing or invalid 'nodeInfo' object. This is the master list of nodes.")
    print("\n" + "=" * 50)
    print(f"❌ VALIDATION FAILED with {len(errors)} error(s):")
    for err in errors:
        print(f"   - {err}")
    print("=" * 50)
    print("Fix these errors in dag-data.json before committing.")
    sys.exit(1)

valid_nodes = set(data['nodeInfo'].keys())
print(f"   Found {len(valid_nodes)} valid nodes.")

# --- 1. Validate rawEdges ---
raw_edge_set = set()

if not isinstance(data.get('rawEdges'), list):
    errors.append("'rawEdges' must be an array.")
else:
    for index, edge in enumerate(data['rawEdges']):
        if not isinstance(edge, list) or len(edge) != 2:
            errors.append(f"rawEdges[#{index}]: Must be an array of two strings [source, target].")
            continue
        
        source, target = edge
        edge_key = f"{source}-{target}"

        # Check for duplicates
        if edge_key in raw_edge_set:
            warnings.append(f"rawEdges[#{index}]: Duplicate edge detected ({edge_key}).")
        raw_edge_set.add(edge_key)

        # Check node existence
        if source not in valid_nodes:
            errors.append(f"rawEdges[#{index}]: Source node '{source}' does not exist in nodeInfo.")
        if target not in valid_nodes:
            errors.append(f"rawEdges[#{index}]: Target node '{target}' does not exist in nodeInfo.")

        # Check self-loops
        if source == target:
            warnings.append(f"rawEdges[#{index}]: Self-loop detected ({source} -> {target}).")

    # Store for cross-reference (using a private key convention similar to JS)
    data['_rawEdgeSet'] = raw_edge_set

# --- 2. Validate edgeRationale ---
if not isinstance(data.get('edgeRationale'), dict):
    errors.append("Missing 'edgeRationale' object.")
else:
    for key in data['edgeRationale']:
        parts = key.split('-')
        
        if len(parts) != 2:
            errors.append(f"edgeRationale['{key}']: Invalid format. Expected 'SOURCE-TARGET'.")
            continue

        source, target = parts

        # Check if nodes exist
        if source not in valid_nodes:
            errors.append(f"edgeRationale['{key}']: Source node '{source}' is NOT a valid node.")
        if target not in valid_nodes:
            errors.append(f"edgeRationale['{key}']: Target node '{target}' is NOT a valid node.")

        # Check consistency: Must exist in rawEdges
        if '_rawEdgeSet' not in data or key not in data['_rawEdgeSet']:
            errors.append(f"edgeRationale['{key}']: Defined here but MISSING from 'rawEdges' array.")

# --- 3. Validate display ---
if isinstance(data.get('display'), dict):
    for key in data['display']:
        if key not in valid_nodes:
            errors.append(f"display['{key}']: Key does not exist in nodeInfo.")
else:
    warnings.append("Missing 'display' object. Node labels may fall back to IDs.")

# --- 4. Validate layers ---
if not isinstance(data.get('layers'), list):
    errors.append("'layers' must be an array.")
else:
    for l_index, layer in enumerate(data['layers']):
        if not isinstance(layer, list):
            errors.append(f"layers[#{l_index}]: Must be an array of node IDs.")
            continue
        
        for n_index, node_id in enumerate(layer):
            if node_id not in valid_nodes:
                errors.append(f"layers[#{l_index}][#{n_index}]: Node '{node_id}' does not exist in nodeInfo.")
    
    # Optional: Check if all nodes are represented in layers? 
    # (Uncomment if you require every node to be in a layer)
    """
    layered_nodes = set()
    for layer in data['layers']:
        if isinstance(layer, list):
            layered_nodes.update(layer)
            
    for node in valid_nodes:
        if node not in layered_nodes:
            warnings.append(f"Node '{node}' is defined but not included in any layer.")
    """

# --- 5. Validate domains ---
hex_regex = re.compile(r'^#[0-9A-F]{6}$', re.IGNORECASE)

if isinstance(data.get('domains'), dict):
    for domain_name, config in data['domains'].items():
        if not isinstance(config, dict):
            errors.append(f"domains['{domain_name}']: Invalid configuration format.")
            continue
            
        if 'color' not in config:
            errors.append(f"domains['{domain_name}']: Missing 'color' property.")
        elif not hex_regex.match(config['color']):
            errors.append(f"domains['{domain_name}']: Invalid color format '{config['color']}'. Expected Hex (e.g., #FFFFFF).")

        if isinstance(config.get('nodes'), list):
            for node_id in config['nodes']:
                if node_id not in valid_nodes:
                    errors.append(f"domains['{domain_name}'].nodes: Node '{node_id}' does not exist in nodeInfo.")
else:
    warnings.append("Missing 'domains' object. Node coloring may be default.")

# --- 6. Logic Constraints: Mediators must have incoming edges ---
if isinstance(data.get('rawEdges'), list):
    in_degree = {node: 0 for node in valid_nodes}
    
    for edge in data['rawEdges']:
        if isinstance(edge, list) and len(edge) == 2:
            _, target = edge
            if target in valid_nodes:
                in_degree[target] += 1

    mediators = [
        node_id for node_id, info in data['nodeInfo'].items() 
        if isinstance(info, dict) and info.get('role') == 'Mediator'
    ]

    for node_id in mediators:
        if in_degree.get(node_id, 0) == 0:
            errors.append(f"LOGIC ERROR: Mediator '{node_id}' has 0 incoming edges. Every mediator must be influenced by at least one other node.")

# --- Final Report ---
print("\n" + "=" * 50)

if len(errors) > 0:
    print(f"❌ VALIDATION FAILED with {len(errors)} error(s):")
    for err in errors:
        print(f"   - {err}")
    print("=" * 50)
    print("Fix these errors in dag-data.json before committing.")
    sys.exit(1)

if len(warnings) > 0:
    print(f"⚠️  PASSED with {len(warnings)} warning(s):")
    for w in warnings:
        print(f"   - {w}")
    print("=" * 50)
else:
    print("✅ VALIDATION SUCCESSFUL! All constraints met.")
    print("=" * 50)

sys.exit(0)
