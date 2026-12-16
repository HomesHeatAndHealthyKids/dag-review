import re
import json

def convert_daggity_to_json(input_file, output_file):
    """
    Converts a Daggity text file back into the specific JSON structure with generated acronyms.
    
    Args:
        input_file (str): Path to the input .txt file from Daggity.
        output_file (str): Path to the output JSON file.
    """
    
    # Read the Daggity file
    try:
        with open(input_file, 'r') as f:
            content = f.read()
    except FileNotFoundError:
        print(f"Error: The file {input_file} was not found.")
        return

    # Helper to generate 3-letter acronym
    def generate_acronym(label):
        # Remove non-alphanumeric characters
        clean_label = re.sub(r'[^a-zA-Z0-9\s]', '', label)
        words = clean_label.split()
        
        # Strategy: Take first letter of each word. If < 3 words, pad with next letters.
        acronym = ""
        for word in words:
            if word:
                acronym += word[0].upper()
        
        # If we have enough letters, truncate to 3
        if len(acronym) >= 3:
            return acronym[:3]
        
        # If not enough words, take first 3 letters of the whole string (ignoring spaces)
        flat = clean_label.replace(" ", "")
        if len(flat) >= 3:
            return flat[:3].upper()
        
        # Fallback (unlikely for these labels)
        return (flat + "XXX")[:3].upper()

    # Parse Nodes
    # Regex to match: "Label" [type,pos="x,y"] OR "Label" [pos="x,y",type]
    # Also handles unquoted labels like 'Ethnicity' if they exist, though Daggity usually quotes multi-word.
    node_pattern = r'"?([^"\[]+)"?\s*\[([^\]]+)\]'
    
    nodes_data = {}
    acronym_map = {} # Maps Acronym -> Full Label
    label_to_acronym = {} # Maps Full Label -> Acronym
    
    # Find all node definitions
    # We need to be careful not to match edges. Edges look like "A" -> "B"
    # Nodes look like "A" [...]
    lines = content.split('\n')
    
    for line in lines:
        line = line.strip()
        if '->' in line or line.startswith('dag') or line.startswith('bb=') or line == '}':
            continue
            
        match = re.search(r'"?([^"\[]+)"?\s*\[([^\]]+)\]', line)
        if match:
            label_raw = match.group(1).strip()
            # Clean up label if it was quoted in the regex capture but shouldn't be
            label = label_raw.strip('"')
            attrs = match.group(2)
            
            # Extract position
            pos_match = re.search(r'pos="([^"]+)"', attrs)
            pos = pos_match.group(1) if pos_match else "0,0"
            
            # Extract type (exposure, outcome, adjusted, default)
            node_type = "default"
            if "exposure" in attrs:
                node_type = "Exposure"
            elif "outcome" in attrs:
                node_type = "Outcome"
            elif "adjusted" in attrs:
                node_type = "Confounder"
            else:
                node_type = "Mediator" # Defaulting mediators based on your schema logic
            
            acronym = generate_acronym(label)
            
            # Handle potential acronym collisions simply by appending a number if needed
            base_acronym = acronym
            counter = 1
            while acronym in acronym_map:
                acronym = f"{base_acronym[:-1]}{counter}" # Simple collision handling
                counter += 1
            
            acronym_map[acronym] = label
            label_to_acronym[label] = acronym
            
            nodes_data[acronym] = {
                "label": label,
                "type": node_type,
                "pos": pos
            }

    # Parse Edges
    edge_pattern = r'"?([^"\s]+)"?\s*->\s*"?([^"\s]+)"?'
    raw_edges = []
    
    for line in lines:
        line = line.strip()
        if '->' not in line:
            continue
        
        match = re.search(edge_pattern, line)
        if match:
            src_label = match.group(1).strip('"')
            tgt_label = match.group(2).strip('"')
            
            src_acro = label_to_acronym.get(src_label)
            tgt_acro = label_to_acronym.get(tgt_label)
            
            if src_acro and tgt_acro:
                raw_edges.append([src_acro, tgt_acro])
            else:
                print(f"Warning: Could not map edge {src_label} -> {tgt_label} to acronyms.")

    # Reconstruct JSON Structure
    
    # 1. Domains
    domains = {
        "Exposure": {"color": "#E08E2A", "nodes": []},
        "Outcome": {"color": "#103A36", "nodes": []},
        "Confounder": {"color": "#2C6E8C", "nodes": []},
        "Mediator": {"color": "#4FA06A", "nodes": []}
    }
    
    for acro, info in nodes_data.items():
        role = info["type"]
        if role in domains:
            domains[role]["nodes"].append(acro)
            
    # Sort nodes in domains to match original style (optional but nice)
    for role in domains:
        domains[role]["nodes"].sort()

    # 2. Full Names
    full_names = {acro: info["label"] for acro, info in nodes_data.items()}

    # 3. Node Info
    node_info = {}
    for acro, info in nodes_data.items():
        role = info["type"]
        desc = ""
        if role == "Exposure": desc = f"Exposure: {info['label']}."
        elif role == "Outcome": desc = f"Outcome: {info['label']}."
        elif role == "Confounder": desc = f"Confounder: {info['label']}."
        else: desc = f"Mediator: {info['label']}."
        
        node_info[acro] = {
            "desc": desc,
            "role": role
        }

    # 4. Layers (Heuristic reconstruction based on types)
    # Original: Confounders -> Mediators/Exposure -> More Mediators -> Outcome
    # We will group by type to approximate layers since position data is available but 'layers' is categorical
    layer_1 = [n for n, i in nodes_data.items() if i["type"] == "Confounder"]
    layer_2 = [n for n, i in nodes_data.items() if i["type"] in ["Exposure", "Mediator"]]
    # Try to separate outcome
    layer_outcome = [n for n, i in nodes_data.items() if i["type"] == "Outcome"]
    layer_mid = [n for n in layer_2 if n not in layer_outcome]
    
    # Splitting mediators/exposure into two layers heuristically based on original structure
    # Original had EEH, UHH, DAM, OAP, ITE, HTR in layer 2 and IAQ, CIF in layer 3
    # Without specific logic, we'll put Exposure + some mediators in 2, rest in 3.
    # To keep it simple and robust, we'll just do 3 layers: Confounders, Intermediates, Outcome.
    # Or mimic the original 4-layer structure if possible. 
    # Let's stick to a safe 3-layer approximation: Confounders, All Non-Outcomes, Outcome.
    # Actually, let's just put everything non-confounder/non-outcome in layer 2 and 3 arbitrarily 
    # or combine them. The prompt asked to generate the *above* JSON structure.
    # We will create a simplified layer structure: [Confounders], [Mediators+Exposure], [Outcome]
    layers = [sorted(layer_1), sorted(layer_mid), sorted(layer_outcome)]
    if not layer_1: layers.pop(0)
    if not layer_mid: layers.pop(1) if len(layers)>1 else None
    if not layer_outcome: layers.pop() if len(layers)>0 else None
    
    # Better heuristic: Use the Y-coordinate from pos to sort into layers?
    # The original JSON had specific manual layering. We can't perfectly guess the manual grouping 
    # without more rules, so we will group by role depth.
    # Let's try to infer depth from edges? Too complex for this snippet.
    # We will default to: [Confounders], [Exposure + Mediators], [Outcome]
    # If the user needs exact original layering, they might need to manual tweak, 
    # but this generates a valid structure.
    
    # Refining layers to match the 4-layer look if possible:
    # Layer 1: Confounders
    # Layer 2: Exposure + Physical Mediators (Damp, Temp, Efficiency, Outdoor)
    # Layer 3: Biological/Immediate Mediators (IAQ, Immune, Transmission)
    # Layer 4: Outcome
    # This is hard to automate perfectly. We will fallback to Role-based grouping.
    layers = [
        sorted([n for n, i in nodes_data.items() if i["type"] == "Confounder"]),
        sorted([n for n, i in nodes_data.items() if i["type"] in ["Exposure", "Mediator"]]),
        sorted([n for n, i in nodes_data.items() if i["type"] == "Outcome"])
    ]
    # Remove empty layers
    layers = [l for l in layers if l]

    # 5. Display (Line breaks for long names)
    display = {}
    for acro, label in full_names.items():
        words = label.split()
        if len(words) > 2:
            # Insert newline every 2 words roughly
            new_label = ""
            for i, w in enumerate(words):
                if i > 0 and i % 2 == 0:
                    new_label += "\n"
                new_label += w + (" " if i < len(words)-1 else "")
            display[acro] = new_label
        else:
            display[acro] = label

    # 6. Edges Rationale (Placeholder as we can't infer rationale from Daggity file)
    edge_rationale = {}
    for edge in raw_edges:
        key = f"{edge[0]}-{edge[1]}"
        edge_rationale[key] = "Rationale: Inferred from Daggity model structure."

    # 7. Adj (Adjustment set)
    adj = sorted([n for n, i in nodes_data.items() if i["type"] == "Confounder"])

    # Construct Final JSON
    output_json = {
        "edgeRationale": edge_rationale,
        "domains": domains,
        "fullNames": full_names,
        "nodeInfo": node_info,
        "layers": layers,
        "display": display,
        "adj": adj,
        "rawEdges": raw_edges,
        "excludedEdges": {}, # Cannot infer exclusions from a valid DAG file
        "plausibleBidirectionalEdges": {}, # Cannot infer ambiguity from a resolved DAG file
        "githubParams": {
            "Owner": "HomesHeatAndHealthyKids",
            "Repo": "dag-review",
            "Label": "dag-review"
        }
    }

    # Write JSON
    try:
        with open(output_file, 'w') as f:
            json.dump(output_json, f, indent=2)
        print(f"Successfully converted {input_file} to JSON at {output_file}")
        print(f"Generated acronyms: {acronym_map}")
    except IOError:
        print(f"Error: Could not write to {output_file}")

# Example usage:
# convert_daggity_to_json('dag_from_daggity.txt', 'reconstructed_dag.json')
