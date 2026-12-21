import os
import re
import json
from datetime import datetime
import itertools
from pathlib import Path
from collections import deque
import networkx as nx
import matplotlib.pyplot as plt


# ============================================================
# Configuration
# ============================================================
script_dir = Path(os.path.dirname(os.path.abspath(__file__)))
JSON_DIR = Path(os.path.join(script_dir, '..')) # Go up one level
OUTPUT_DIR = JSON_DIR / Path("docs")
EXAMPLE_DIR = JSON_DIR / Path("daggity-sample")
INPUT_FILE = JSON_DIR / Path("dag-data.json")
OUTPUT_CHART = "causal-dag"
SAMPLE_DAG = "sample-dag"
OUTPUT_MD = OUTPUT_DIR / Path("graph-documentation.md")
OUTPUT_PNG = OUTPUT_DIR / Path(f"{OUTPUT_CHART}.png")
OUTPUT_SVG = OUTPUT_DIR / Path(f"{OUTPUT_CHART}.svg")
OUTPUT_DAGGITY = OUTPUT_DIR / Path(f"{OUTPUT_CHART}.dag")
EXAMPLE_DAGGITY = EXAMPLE_DIR / Path(f"{SAMPLE_DAG}.dag")
EXAMPLE_JSON = EXAMPLE_DIR / Path(f"{SAMPLE_DAG}.json")


# ============================================================
# Load and validate data
# ============================================================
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

def get_testable_assumptions(nodes, edges, exposure=None, outcome=None, node_info=None):
    """
    Identifies testable conditional independence assumptions (d-separation statements)
    in a causal DAG using NetworkX.
    
    Args:
        nodes (list): List of node identifiers (strings).
        edges (list): List of tuples representing directed edges [(u, v), ...].
        exposure (str, optional): Identifier for the exposure node. If provided, 
                                  prioritizes assumptions involving the exposure.
        outcome (str, optional): Identifier for the outcome node. If provided, 
                                 prioritizes assumptions involving the outcome.
        
    Returns:
        list: A list of dictionaries containing:
              - 'node_a': First variable
              - 'node_b': Second variable
              - 'conditioning_set': Tuple of variables that d-separates A and B
              - 'statement': Human-readable string (e.g., "A ⊥ B | C, D")
    """
    
    # 1. Build the Directed Graph
    G = nx.DiGraph()
    G.add_nodes_from(nodes)
    G.add_edges_from(edges)
    
    # Validate DAG
    if not nx.is_directed_acyclic_graph(G):
        raise ValueError("The provided graph contains cycles. A causal DAG must be acyclic.")

    assumptions = []
    all_nodes = set(nodes)
    
    # 2. Iterate over all unique pairs of nodes (A, B)
    # We only test pairs that are NOT directly connected (no edge A->B or B->A).
    # If they are connected, they are not independent by definition in the graph.
    for u, v in itertools.combinations(nodes, 2):
        if G.has_edge(u, v) or G.has_edge(v, u):
            continue
        
        # Potential conditioning sets are subsets of all other nodes
        other_nodes = list(all_nodes - {u, v})
        
        found_separator = False
        
        # Check conditioning sets of increasing size (0, 1, 2, ...)
        # We stop at the first minimal set we find for this pair to keep it simple
        for r in range(len(other_nodes) + 1):
            if found_separator:
                break
                
            for subset in itertools.combinations(other_nodes, r):
                # Check d-separation
                if d_separated(G, u, v, subset):
                    
                    # Optional: Filter for relevance if exposure/outcome provided
                    # E.g., only show assumptions involving Exposure or Outcome to reduce noise
                    if exposure or outcome:
                        if exposure and exposure not in [u, v] and not any(x in subset for x in [exposure]):
                             # Skip if neither node is exposure and exposure isn't in conditioning set? 
                             # Actually, usually we want ANY testable implication, but for presentations
                             # we often care most about: Exposure ⊥ Confounder | Other Confounders
                             pass 
                    if node_info is not None:    
                        subset_names = [node_info[x]['name'] for x in subset]
                        assumptions.append({
                            'node_a': u,
                            'node_b': v,
                            'conditioning_set': subset_names,
                            'statement': f"{ node_info[u]['name']} ⊥ {node_info[v]['name']} | {', '.join(subset_names) if subset else '∅'}"
                        })                    
                    else:
                        assumptions.append({
                            'node_a': u,
                            'node_b': v,
                            'conditioning_set': subset,
                            'statement': f"{u} ⊥ {v} | {', '.join(subset) if subset else '∅'}"
                        })
                        found_separator = True
                    break # Found a minimal set for this pair, move to next pair
    
    # Sort results: 
    # 1. Prioritize pairs involving Exposure or Outcome if specified
    # 2. Then by size of conditioning set (simpler is better)
    def sort_key(item):
        score = 0
        if exposure and (exposure in [item['node_a'], item['node_b']] or exposure in item['conditioning_set']):
            score -= 1
        if outcome and (outcome in [item['node_a'], item['node_b']] or outcome in item['conditioning_set']):
            score -= 1
        return (score, len(item['conditioning_set']), item['statement'])

    assumptions.sort(key=sort_key)
    
    return assumptions

def load_data():

    with INPUT_FILE.open(encoding="utf-8") as f:
        data = json.load(f)

    nodeInfo = data.get('nodeInfo', {})
    nodes = list(nodeInfo)
    exposure = outcome = ''
    for node in nodes:
        # Determine outcome and Exposure
        node_role = nodeInfo[node]['role']
        if node_role == "Exposure":
            exposure = node
        elif node_role == "Outcome":
            outcome = node

    edges = [
        tuple(edge)
        for edge in get_edge_list(data["edgeInfo"])
    ]

    graph = nx.DiGraph()
    graph.add_nodes_from(nodes)
    graph.add_edges_from(edges)

    if not nx.is_directed_acyclic_graph(graph):
        raise ValueError("The original graph is not a DAG.")

    return data, graph, exposure, outcome

def convert_json_to_daggity(data, output_file):
    """
    Converts a specific JSON DAG structure to a Daggity compatible text file.
    
    Args:
        data (JSON): JSON structure.
        output_file (str): Path to the output .txt file for Daggity.
    """
    


    # Extract necessary components
    domains = build_domain_dict(data.get('roles', {}), data.get('nodeInfo', {}))
    raw_edges = get_edge_list(data.get('edgeInfo', {}))
    full_names = {node: elem['name'] for node, elem in data.get('nodeInfo', {}).items()}
    
    # Map nodes to their types based on the 'domains' dictionary
    node_types = {}
    for role, info in domains.items():
        for node in info.get('nodes', []):
            node_types[node] = role

    # Build the Daggity content string
    daggity_lines = []
    daggity_lines.append("dag {")
    
    # Define nodes with their types and labels (full names)
    # Daggity syntax: [type] "ID" "Label"
    for node, role in node_types.items():
        label = full_names.get(node, node)
        # Ensure the role is lowercase for standard daggity types if needed, 
        # but Daggity usually accepts custom types or maps them. 
        # Standard types are exposure, outcome, adjusted, unmeasured.
        # We will map the custom roles to standard Daggity types where possible 
        # or keep them as comments if strict mapping isn't required.
        # However, to be most useful, let's map:
        # Exposure -> exposure
        # Outcome -> outcome
        # Confounder -> adjusted (since they are in the adjustment set in your JSON 'adj')
        # Mediator -> (usually left as default or unmeasured if not observed, but here we treat as standard nodes)
        
        dag_type = "default"
        if role == "Exposure":
            dag_type = "exposure"
        elif role == "Outcome":
            dag_type = "outcome"
        elif role == "Confounder":
            dag_type = "adjusted" 
        elif role == "Mediator":
            dag_type = "default" # Mediators are usually just nodes in the path
        elif role == "Latent":
             dag_type = "Latent" # Mediators are usually just nodes in the path
              
        daggity_lines.append(f' "{label}" [{dag_type}] ')

    daggity_lines.append("")

    # Define edges
    # Daggity syntax: "Source" -> "Target"
    for edge in raw_edges:
        if len(edge) == 2:
            source, target = edge
            source_label = full_names.get(source, source)
            target_label = full_names.get(target, target)
            daggity_lines.append(f' "{source_label}" -> "{target_label}"')

    daggity_lines.append("}")

    # Write to output file
    try:
        with open(output_file, 'w') as f:
            f.write('\n'.join(daggity_lines))
        print(f"Successfully converted {INPUT_FILE} to Daggity format at {output_file}")
    except IOError:
        print(f"Error: Could not write to {output_file}")

def d_separated(graph, x, y, conditioned):
    """
    Test d-separation using ancestral moralisation.

    1. Find ancestors of X, Y and conditioned variables.
    2. Construct the ancestral subgraph.
    3. Moralise the graph.
    4. Remove conditioned nodes.
    5. Test connectivity between X and Y.
    """

    conditioned = set(conditioned)
    relevant = {x, y} | conditioned

    # Find all ancestors of relevant nodes.
    ancestors = set(relevant)

    for node in list(relevant):
        ancestors.update(nx.ancestors(graph, node))

    # Construct undirected moral graph.
    moral = nx.Graph()
    moral.add_nodes_from(ancestors)

    # Retain directed edges as undirected edges.
    for source, target in graph.edges:
        if source in ancestors and target in ancestors:
            moral.add_edge(source, target)

    # Connect all parents of each node (marry the parents).
    for node in ancestors:
        parents = set(graph.predecessors(node)) & ancestors

        for a, b in itertools.combinations(parents, 2):
            moral.add_edge(a, b)

    # Remove conditioned variables.
    moral.remove_nodes_from(conditioned)

    # Test connectivity.
    if x not in moral or y not in moral:
        return True

    return not nx.has_path(moral, x, y)


def minimal_adjustment_sets(
    nodes,
    edges,
    exposure,
    outcome
):
    """
    Calculate all inclusion-minimal back-door adjustment sets.

    Does not require causalgraphicalmodels.
    Uses NetworkX and ancestral moralisation.
    """

    graph = nx.DiGraph()
    graph.add_nodes_from(nodes)
    graph.add_edges_from(edges)

    if not nx.is_directed_acyclic_graph(graph):
        raise ValueError(
            "Cannot calculate adjustment sets: graph contains a cycle."
        )

    # Descendants cannot be included in adjustment sets.
    descendants = nx.descendants(graph, exposure)

    eligible = sorted(
        set(nodes)
        - descendants
        - {exposure, outcome}
    )

    # Construct the back-door graph by removing all
    # outgoing edges from the exposure.
    backdoor_graph = graph.copy()
    backdoor_graph.remove_edges_from(
        list(backdoor_graph.out_edges(exposure))
    )

    minimal_sets = []

    # Enumerate candidates in increasing order of size.
    for size in range(len(eligible) + 1):

        for candidate in itertools.combinations(
            eligible, size
        ):

            candidate = frozenset(candidate)

            # Skip candidates containing an already identified
            # minimal adjustment set.
            if any(
                existing.issubset(candidate)
                for existing in minimal_sets
            ):
                continue

            if d_separated(
                backdoor_graph,
                exposure,
                outcome,
                candidate
            ):
                minimal_sets.append(candidate)

    return sorted(
        minimal_sets,
        key=lambda s: (len(s), sorted(s))
    )


def convert_to_layers_list(node_info):
    if not node_info:
        return []

    # Find the maximum layer index to determine the size of the list
    max_layer = max(data['layer'] for data in node_info.values() if 'layer' in data)
    
    # Initialize a list of empty lists for each layer (0 to max_layer)
    layers_list = [[] for _ in range(max_layer + 1)]
    
    # Populate the lists
    for node_id, data in node_info.items():
        if 'layer' in data:
            layer_index = data['layer']
            layers_list[layer_index].append(node_id)
            
    return layers_list

# ============================================================
# NetworkX graph drawing
# ============================================================

def make_positions(data):
    """
    Generate positions using the layer definitions in JSON.

    Each layer is positioned horizontally, with earlier
    causal layers towards the top of the figure.
    """

    positions = {}

    layers = convert_to_layers_list(data.get('nodeInfo', {}))

    for layer_number, layer in enumerate(layers):

        n = len(layer)

        # Spread nodes evenly across the horizontal axis.
        if n == 1:
            xs = [0]
        else:
            xs = [
                -1 + 2 * i / (n - 1)
                for i in range(n)
            ]

        y = len(layers) - layer_number

        for node, x in zip(layer, xs):
            positions[node] = (x, y)

    return positions

def build_domain_dict(roles, node_info):
    """
    Builds a domain dictionary grouping node IDs by their role.
    
    Args:
        roles (dict): A dictionary mapping role names to color codes.
                      e.g., {"Confounder": "#2C6E8C", "Exposure": "#E08E2A"}
        node_info (dict): A dictionary where keys are node IDs and values 
                          are dicts containing at least a 'role' key.
                          
    Returns:
        dict: A dictionary where keys are role names, and values are dicts 
              containing 'color' and a list of 'nodes'.
    """
    # Initialize the result dictionary with keys from roles
    domain_dict = {}
    
    for role_name, color in roles.items():
        domain_dict[role_name] = {
            "color": color,
            "nodes": []
        }
    
    # Iterate over each node in node_info to populate the nodes lists
    for node_id, data in node_info.items():
        role = data.get("role")
        
        # Only add if the role exists in our roles dictionary
        if role in domain_dict:
            domain_dict[role]["nodes"].append(node_id)
            
    return domain_dict

def draw_graph(data, graph):

    full_names = data["nodeInfo"]
    display = {node: elem['name'] for node, elem in data.get("display", {}).items()} 
    domains = build_domain_dict(data["roles"], data["nodeInfo"])

    positions = make_positions(data)

    # Map each node to its domain and colour.
    node_colours = {}

    for domain in domains.values():
        for node in domain["nodes"]:
            node_colours[node] = domain["color"]

    # Multi-line labels.
    labels = {
        node: display.get(node, full_names[node])
        for node in graph.nodes
    }

    # Figure size.
    fig, ax = plt.subplots(figsize=(19, 11))

    # Draw edges first, so nodes sit above them.
    nx.draw_networkx_edges(
        graph,
        positions,
        ax=ax,
        arrows=True,
        arrowstyle="-|>",
        arrowsize=19,
        edge_color="#65717C",
        width=1.5,
        connectionstyle="arc3,rad=0.04",
        min_source_margin=18,
        min_target_margin=20
    )

    # Draw nodes.
    nx.draw_networkx_nodes(
        graph,
        positions,
        ax=ax,
        node_size=4400,
        node_color=[
            node_colours.get(node, "#CCCCCC")
            for node in graph.nodes
        ],
        edgecolors="#263238",
        linewidths=1.5,
        node_shape="s"
    )

    # Draw labels.
    nx.draw_networkx_labels(
        graph,
        positions,
        labels=labels,
        ax=ax,
        font_size=9,
        font_weight="bold",
        font_color="white"
    )

    # Add domain legend.
    handles = []

    for name, domain in domains.items():

        handles.append(
            plt.Line2D(
                [0],
                [0],
                marker="s",
                linestyle="",
                markersize=12,
                markerfacecolor=domain["color"],
                markeredgecolor="#263238",
                label=name
            )
        )

    ax.legend(
        handles=handles,
        loc="upper center",
        bbox_to_anchor=(0.5, -0.03),
        ncol=len(handles),
        frameon=False
    )

    ax.set_title(
        "Homes, Heat and Healthy Kids: Causal DAG",
        fontsize=17,
        fontweight="bold",
        pad=25
    )

    ax.set_axis_off()

    plt.tight_layout()

    fig.savefig(
        OUTPUT_PNG,
        dpi=300,
        bbox_inches="tight"
    )

    fig.savefig(
        OUTPUT_SVG,
        bbox_inches="tight"
    )

    plt.close(fig)


# ============================================================
# Markdown utilities
# ============================================================

def md_table(headers, rows):

    result = [
        "| " + " | ".join(headers) + " |",
        "| " + " | ".join(["---"] * len(headers)) + " |"
    ]

    for row in rows:

        values = [
            str(v).replace("|", r"\|").replace("\n", " ")
            for v in row
        ]

        result.append("| " + " | ".join(values) + " |")

    return "\n".join(result)


def format_sets(sets, node_info):

    if not sets:
        return "*No valid adjustment sets found.*"

    lines = []

    for i, s in enumerate(sets, 1):

        if s:
            s_list = [node_info[x]['name'] for x in s]
            contents = ", ".join(sorted(s_list))
        else:
            contents = "Empty set"

        lines.append(f"{i}. {{{contents}}}")

    return "\n".join(lines)


def set_comparison(a, b):
    return {
        frozenset(s) for s in a
    } == {
        frozenset(s) for s in b
    }


# ============================================================
# Mermaid diagram
# ============================================================

def make_mermaid(data, edges):

    lines = [
        "```mermaid",
        "flowchart TB"
    ]

    full_names = {node: elem['name'] for node, elem in data.get('nodeInfo', {}).items()}
    display_names = {node: elem['display_name'] for node, elem in data.get('nodeInfo', {}).items()}
    domains = build_domain_dict(data.get('roles', {}), data.get('nodeInfo', {}))

    for node, name in full_names.items():

        label = display_names.get(node, name)
        label = label.replace("\n", "<br/>")
        label = label.replace('"', "'")

        lines.append(f'    {node}(("{label}"))')

    for source, target in edges:
        lines.append(f"    {source} --> {target}")

    for domain_name, domain in domains.items():

        class_name = domain_name.lower()
        colour = domain["color"]

        lines.append(
            f"    classDef {class_name} "
            f"fill:{colour},color:white,stroke:#333"
        )

        for node in domain["nodes"]:
            lines.append(
                f"    class {node} {class_name}"
            )

    lines.append("```")

    return "\n".join(lines)


# ============================================================
# Sensitivity analysis
# ============================================================

def sensitivity_analysis(data, baseline_sets, exposure, outcome):

    nodes = list(data["nodeInfo"])
    original_edges = [
        tuple(edge)
        for edge in get_edge_list(data["edgeInfo"])
    ]

    possible_edges = data.get(
        "plausibleBidirectionalEdges", {}
    )

    keys = list(possible_edges)

    results = []

    for orientations in itertools.product(
        [0, 1],
        repeat=len(keys)
    ):

        scenario_edges = list(original_edges)
        descriptions = []

        for key, orientation in zip(keys, orientations):

            source, target = key.split("-")

            # Remove the original orientation.
            scenario_edges = [
                edge for edge in scenario_edges
                if set(edge) != {source, target}
            ]

            if orientation == 0:
                scenario_edges.append((source, target))
                descriptions.append(f"{source} → {target}")
            else:
                scenario_edges.append((target, source))
                descriptions.append(f"{target} → {source}")

        scenario_graph = nx.DiGraph()
        scenario_graph.add_nodes_from(nodes)
        scenario_graph.add_edges_from(scenario_edges)

        if not nx.is_directed_acyclic_graph(scenario_graph):
            results.append({
                "scenario": ", ".join(descriptions),
                "sets": None,
                "status": "Invalid: creates a directed cycle"
            })
            continue

        scenario_sets = minimal_adjustment_sets(
            nodes,
            scenario_edges,
            exposure,
            outcome
        )

        unchanged = set_comparison(
            baseline_sets,
            scenario_sets
        )

        results.append({
            "scenario": ", ".join(descriptions),
            "sets": scenario_sets,
            "status": (
                "Unchanged"
                if unchanged
                else "CHANGED"
            )
        })

    return results


# ============================================================
# Generate Markdown report
# ============================================================

def generate_markdown(data, graph, exposure, outcome, baseline_sets, scenarios, testable_assumptions):

    node_info = data["nodeInfo"]

    # Nodes.
    node_rows = [
        [
            node,
            node_info[node]["name"],
            node_info[node]["role"],
            node_info[node]["desc"]
        ]
        for node in graph.nodes
    ]

    nodes_md = md_table(
        ["ID", "Name", "Role", "Description"],
        node_rows
    )

    # Edges.
    edge_rows = []

    for source, target in graph.edges:

        rationale = data["edgeInfo"].get(
            f"{source}->{target}",
            "No rationale supplied."
        )

        edge_rows.append([
            source,
            target,
            node_info[source]["name"],
            node_info[target]["name"],
            rationale
        ])

    edges_md = md_table(
        ["Source", "Target", "Source Name", "Target Name", "Rationale"],
        edge_rows
    )

    # Excluded edges.
    excluded_rows = []

    for key, reason in data.get("excludedEdges", {}).items():

        source, target = key.split("-")

        excluded_rows.append([
            source,
            target,
            reason
        ])

    excluded_md = md_table(
        ["Source", "Target", "Rationale"],
        excluded_rows
    )

    # Bidirectional edges.
    bidirectional_rows = []

    for key, info in data.get(
        "plausibleBidirectionalEdges", {}
    ).items():

        source, target = key.split("-")

        bidirectional_rows.append([
            source,
            target,
            info["effect"],
            info["resolution"]
        ])

    bidirectional_md = md_table(
        ["Node 1", "Node 2", "Rationale", "Resolution"],
        bidirectional_rows
    )

    # Sensitivity.
    sensitivity_sections = []

    for i, result in enumerate(scenarios, 1):

        if result["sets"] is None:
            sets_md = "*Not calculated: graph contains a cycle.*"
        else:
            sets_md = format_sets(result["sets"], node_info)

        sensitivity_sections.append(
            f"""
### Scenario {i}: {result['scenario']}

**Adjustment sets**

{sets_md}

**Comparison with baseline:** {result['status']}
"""
        )

    sensitivity_md = "\n".join(sensitivity_sections)

    mermaid = make_mermaid(
        data,
        list(graph.edges)
    )
    testable_sections = []
    for i, result in enumerate(testable_assumptions, 1):
        testable_sections.append(f"{i}. {result['statement']}")
    testable_assumptions_md = "\n".join(testable_sections)
    report = f""" 
# Causal DAG Review - {data['chartParams']['Title']}
## Owner: {data['githubParams']['Owner']} 
## Date: {datetime.today().strftime('%Y-%m-%d')}


Automatically generated from `dag-data.json`. Do not edit this file manually. Changes to `dag-data.json` will generate changes to this file automatically.

A causal graph is useful for causal inference and helps to identify which variables to control for. The causal graph tells us which variables are independent, dependent, or conditionally independent, and can be used to derive non-parametric causal effect estimators.
The causal graph makes these assumptions about the data explicit.

## 1. Overview

Exposure: **{exposure} – {node_info[exposure]["name"]}**

Outcome: **{outcome} – {node_info[outcome]["name"]}**

Nodes: {graph.number_of_nodes()}

Edges: {graph.number_of_edges()}

## 2. Causal Graph

{mermaid}

[**{OUTPUT_CHART}**]({OUTPUT_CHART}.png) shows the same chart as an image file created using networkX.


## 3. Nodes

{nodes_md}

## 4. Directed Edges

{edges_md}

## 5. Minimal Adjustment Sets

Calculated using the 'minimal_adjustment_sets' function. This identifies the smallest set of variables (*X*) required to satisfy the [Ignorability Assumption](https://en.wikipedia.org/wiki/Ignorability) (also known as Conditional Exchangeability).

This assumption posits that within strata of *X*, the assignment of the exposure is 'as good as random.' Mathematically, this means the potential outcomes ($Y^a$) are independent of the actual treatment ($A$) conditional on $X$: 

$Y^a ⊥ A∣X$.

By adjusting for this minimal set, we block all non-causal 'backdoor' paths between the exposure and the outcome, allowing us to interpret the remaining association as the causal effect."

{format_sets(baseline_sets, node_info)}

Number of minimal adjustment sets: **{len(baseline_sets)}**

## 6. Excluded Edges

{excluded_md}

## 7. Possible Bidirectional Edges

{bidirectional_md}

## 8. Sensitivity Analysis

All combinations of the unresolved edge orientations were tested.

The original graph is used as the baseline.

{ sensitivity_md }

## 9. Testable Assumptions

These are sets of variables that are conditionally independent. So, regressing one of the variables against the other should result in a regression coefficient of 0 for the conditionally independent variable.
{ testable_assumptions_md }

## 10. Interpretation

Adjustment sets are inclusion-minimal sets satisfying
the back-door criterion. Different minimal sets may
contain different numbers of variables.

Sensitivity results indicate whether the full collection
of minimal adjustment sets changes under alternative
causal assumptions.

The causal graph represents assumptions, not empirical
proof of causal relationships.

---

*Generated automatically from dag-data.json.*
"""

    OUTPUT_MD.write_text(report, encoding="utf-8")


# ============================================================
# Main
# ============================================================

def main():

    data, graph, exposure, outcome= load_data()
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    os.makedirs(EXAMPLE_DIR, exist_ok=True)

    nodes = list(data["nodeInfo"])
    edges = list(graph.edges)

    print("Calculating baseline adjustment sets...")

    baseline_sets = minimal_adjustment_sets(
        nodes,
        edges,
        exposure,
        outcome
    )

    print("Drawing causal graph...")

    draw_graph(data, graph)

    print("Testing bidirectional edge orientations...")

    scenarios = sensitivity_analysis(
        data,
        baseline_sets,
        exposure, 
        outcome
    )

    print("Getting Testable Assumptions...")
    testable_assumptions = get_testable_assumptions(
        nodes, 
        edges, 
        exposure, 
        outcome,
        data["nodeInfo"]
    )
    print("Generating Markdown report...")

    generate_markdown(
        data,
        graph,
        exposure,
        outcome,
        baseline_sets,
        scenarios,
        testable_assumptions
    )

    print("Generating Daggity file from JSON...")

    convert_json_to_daggity(
        data,
        OUTPUT_DAGGITY
    )

    print("Generating Example JSON file from Daggity File...")

    convert_daggity_to_json(
        EXAMPLE_DAGGITY,
        EXAMPLE_JSON
    )

    print("\nCompleted.")

    print(f"Markdown: {OUTPUT_MD.resolve()}")
    print(f"PNG:      {OUTPUT_PNG.resolve()}")
    print(f"SVG:      {OUTPUT_SVG.resolve()}")

    print("\nBaseline adjustment sets:")

    for s in baseline_sets:
        print("  ", sorted(s))

    print("\nSensitivity results:")

    for result in scenarios:
        print(
            result["scenario"],
            "=>",
            result["status"]
        )

def convert_daggity_to_json(input_file, output_file):
    """
    Converts a Daggity text file back into the specific JSON structure with generated acronyms.
    
    Args:
        input_file (str): Path to the input .dag file from Daggity.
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
            elif "latent" in attrs:
                node_type = "Latent"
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
    edge_pattern = r'"([^"]+)"\s*->\s*"([^"]+)"|(\S+)\s*->\s*(\S+)'
    raw_edges = []
    
    for line in lines:
        line = line.strip()
        if '->' not in line:
            continue
        
        match = re.search(edge_pattern, line)
        if match:
            if match.group(1):
                src_label = match.group(1).strip('"')
                tgt_label = match.group(2).strip('"')
            elif match.group(3): # Unquoted string
                src_label = match.group(3).strip('"')
                tgt_label = match.group(4).strip('"')
            else:
                src_label = tgt_label = None

            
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

    # 3. Display (Line breaks for long names)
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
    
    # 4. Node Info
    node_info = {}
    for acro, info in nodes_data.items():
        role = info["type"]
        desc = ""
        layer = 0
        if role == "Exposure": 
            desc = f"Exposure: {info['label']}."
            layer = 0
        elif role == "Outcome": 
            desc = f"Outcome: {info['label']}."
            layer = 3
        elif role == "Confounder": 
            desc = f"Confounder: {info['label']}."
            layer = 1
        else: 
            desc = f"Mediator: {info['label']}."
            layer = 2
        
        node_info[acro] = {
            "name": full_names[acro],
            "display_name" : display[acro],
            "desc": desc,
            "role": role,
            "layer": layer
        }


    

    # 5. Edges Rationale (Placeholder as we can't infer rationale from Daggity file)
    edge_rationale = {}
    for edge in raw_edges:
        key = f"{edge[0]}->{edge[1]}"
        edge_rationale[key] = "Rationale: Inferred from Daggity model structure."

    # 6. Adj (Adjustment set)
    adj = sorted([n for n, i in nodes_data.items() if i["type"] == "Confounder"])

    # Construct Final JSON
    output_json = {
        "edgeInfo": edge_rationale,
        "domains": domains,
        "nodeInfo": node_info,
        "adj": adj,
        "excludedEdges": {}, # Cannot infer exclusions from a valid DAG file
        "plausibleBidirectionalEdges": {}, # Cannot infer ambiguity from a resolved DAG file
        "githubParams": {
            "Owner": "<REPO_OWNER>",
            "Repo": "<REPO_NAME>",
            "Label": "dag-review"
        },
        "chartParams": {
            "Title": "Causal DAG"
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




if __name__ == "__main__":
    main()
