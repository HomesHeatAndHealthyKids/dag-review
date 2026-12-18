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

def validate_layer_structure(node_info):
    """
    Validates the 'layer' structure within node_info:
    1. Checks that every node has a 'layer' key.
    2. Checks that all layer values are integers.
    3. Checks that the layer indices form a continuous sequence starting from 0.
    
    Args:
        node_info (dict): Dictionary where values are expected to contain a 'layer' integer.
        
    Returns:
        dict: A result dictionary containing:
            - 'valid' (bool): True if all checks pass.
            - 'missing_keys' (list): List of node IDs missing the 'layer' key.
            - 'invalid_types' (list): List of node IDs where 'layer' is not an integer.
            - 'missing_layers' (list): List of missing layer indices (gaps).
            - 'found_layers' (list): Sorted list of unique layer indices found.
    """
    missing_keys = []
    invalid_types = []
    found_layers = []

    # Step 1 & 2: Iterate through nodes to check for key existence and type
    for node_id, data in node_info.items():
        if 'layer' not in data:
            missing_keys.append(node_id)
        else:
            layer_val = data['layer']
            if not isinstance(layer_val, int):
                invalid_types.append(node_id)
            else:
                found_layers.append(layer_val)

    # If we have missing keys or invalid types, we can't reliably check continuity
    if missing_keys or invalid_types:
        return {
            'valid': False,
            'missing_keys': missing_keys,
            'invalid_types': invalid_types,
            'missing_layers': [],
            'found_layers': sorted(list(set(found_layers)))
        }

    # Step 3: Check for continuity if all keys exist and are integers
    unique_layers = sorted(list(set(found_layers)))
    
    if not unique_layers:
        return {
            'valid': True,
            'missing_keys': [],
            'invalid_types': [],
            'missing_layers': [],
            'found_layers': []
        }

    # Check if starts at 0
    if unique_layers[0] != 0:
        missing_seq = list(range(0, unique_layers[0]))
        return {
            'valid': False,
            'missing_keys': [],
            'invalid_types': [],
            'missing_layers': missing_seq,
            'found_layers': unique_layers
        }

    # Check for gaps
    expected_seq = list(range(unique_layers[0], unique_layers[-1] + 1))
    missing_seq = [x for x in expected_seq if x not in unique_layers]

    is_continuous = len(missing_seq) == 0

    return {
        'valid': is_continuous and len(missing_keys) == 0 and len(invalid_types) == 0,
        'missing_keys': missing_keys,
        'invalid_types': invalid_types,
        'missing_layers': missing_seq,
        'found_layers': unique_layers
    }

def get_edge_list(edge_info):
    """
    Converts a dictionary of edge rationales into a list of [source, target] pairs.
    
    Args:
        edge_info (dict): Dictionary where keys are strings like "A->B" or "A-B".
        
    Returns:
        list: A list of lists, e.g., [["A", "B"], ["C", "D"]]
    """
    edges = []
    
    for key in edge_info.keys():
        # Normalize the separator: 
        # 1. Replace '->' with a pipe '|'
        # 2. Replace any remaining single '-' with '|' (to catch typos like "UHH-HCA")
        normalized_key = key.replace('->', '|').replace('-', '|')
        
        parts = normalized_key.split('|')
        
        if len(parts) == 2:
            # Strip whitespace just in case and append
            edges.append([parts[0].strip(), parts[1].strip()])
        else:
            print(f"Warning: Could not parse edge key '{key}'")
            
    return edges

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

# --- 3. Validate domains ---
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

# ---5. Logic Constraints: Mediators must have incoming edges ---
if isinstance(data.get('edgeInfo'), dict):
    in_degree = {node: 0 for node in valid_nodes}
        
    for edge in data['edgeInfo']:
        WRITE FUNCTION TO PARSE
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
