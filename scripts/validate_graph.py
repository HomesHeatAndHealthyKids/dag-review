# validate_graph.py
import os
import json
import sys
import re
from pathlib import Path
from graph_validation import validate_layer_structure

# Determine the directory where the script is located
script_dir = os.path.dirname(os.path.abspath(__file__))
JSON_DIR = Path(os.path.join(script_dir, '..')) # Go up one level
JSON_FILE_PATH = JSON_DIR / Path('dag-data.json')

def split_edge_key(key: str):
    """
    Split a key for the edge of the form ABC -> DEF into ABC and DEF 
    """
    normalized_key = key.replace('->', '|')
        
    parts = normalized_key.split('|')

    source = None
    target = None
    if len(parts) == 2:
        # Strip whitespace just in case and append
        source = parts[0].strip()
        target = parts[1].strip()

    return source, target
            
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

if not isinstance(data.get('edgeInfo'), dict):
    errors.append("'edgeInfo' must be a dictionary.")
else:
    for key, rationale in data['edgeInfo'].items():

        if not isinstance(rationale, str):
            errors.append(f"edgeInfo[#{key}]: Must be a dictionary element key = source -> target, value = rationale.")
            continue

        normalized_key = key.replace('->', '|')
        
        parts = normalized_key.split('|')
        
        if len(parts) == 2:
            # Strip whitespace just in case and append
            source = parts[0].strip()
            target = parts[1].strip()
        else:
            errors.append(f"edgeRationale['{key}']: Invalid format. Expected 'SOURCE->TARGET'.")

        edge_key = f"{source}->{target}"

        # Check for duplicates
        if edge_key in raw_edge_set:
            warnings.append(f"rawEdges[#{key}]: Duplicate edge detected ({edge_key}).")
        raw_edge_set.add(edge_key)

        # Check node existence
        if source not in valid_nodes:
            errors.append(f"rawEdges[#{key}]: Source node '{source}' does not exist in nodeInfo.")
        if target not in valid_nodes:
            errors.append(f"rawEdges[#{key}]: Target node '{target}' does not exist in nodeInfo.")

        # Check self-loops
        if source == target:
            warnings.append(f"rawEdges[#{key}]: Self-loop detected ({source} -> {target}).")

    # Store for cross-reference (using a private key convention similar to JS)
    data['_rawEdgeSet'] = raw_edge_set


# --- 2. Validate layers ---
result = validate_layer_structure(data.get('nodeInfo'))
if result['valid']:
    print("✅ Validation Successful: Layers are continuous and complete.")
else:
    print("❌ Validation Failed: Layers are not continuous or complete")
    if result['missing_keys']:
        errors.append(f"   - Nodes missing 'layer' key: {result['missing_keys']}")
    if result['invalid_types']:
        errors.append(f"   - Nodes with non-integer 'layer': {result['invalid_types']}")
    if result['missing_layers']:
        errors.append(f"   - Missing layer indices (gaps): {result['missing_layers']}")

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

# --- 3. Validate roles ---
hex_regex = re.compile(r'^#[0-9A-F]{6}$', re.IGNORECASE)

if isinstance(data.get('roles'), dict):
    for role_name, colour in data['roles'].items():
            
        if not hex_regex.match(colour):
            errors.append(f"roles['{role_name}']: Invalid color format '{colour}'. Expected Hex (e.g., #FFFFFF).")
else:
    errors.append("Missing 'roles' object.")

# ---4. Logic Constraints: Mediators must have incoming edges ---
if isinstance(data.get('edgeInfo'), dict):
    in_degree = {node: 0 for node in valid_nodes}
        
    for key, rationale in data['edgeInfo'].items():
        source, target = split_edge_key(key)
        if target is not None:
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
