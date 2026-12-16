import os
import json
import itertools
from pathlib import Path
from collections import deque
import networkx as nx
import matplotlib.pyplot as plt


# ============================================================
# Configuration
# ============================================================
OUTPUT_DIR = Path("docs")
INPUT_FILE = Path("dag-data.json")
OUTPUT_CHART = "causal-dag"
OUTPUT_MD = OUTPUT_DIR / Path("graph-documentation.md")
OUTPUT_PNG = OUTPUT_DIR / Path(f"{OUTPUT_CHART}.png")
OUTPUT_SVG = OUTPUT_DIR / Path(f"{OUTPUT_CHART}.svg")
OUTPUT_DAGGITY = OUTPUT_DIR / Path(f"{OUTPUT_CHART}.dag")

EXPOSURE = "UHH"
OUTCOME = "HCA"


EXPOSURE = "UHH"
OUTCOME = "HCA"


# ============================================================
# Load and validate data
# ============================================================

def load_data():

    with INPUT_FILE.open(encoding="utf-8") as f:
        data = json.load(f)

    nodes = list(data["fullNames"])

    edges = [
        tuple(edge)
        for edge in data["rawEdges"]
    ]

    graph = nx.DiGraph()
    graph.add_nodes_from(nodes)
    graph.add_edges_from(edges)

    if not nx.is_directed_acyclic_graph(graph):
        raise ValueError("The original graph is not a DAG.")

    return data, graph

def convert_json_to_daggity(data, output_file):
    """
    Converts a specific JSON DAG structure to a Daggity compatible text file.
    
    Args:
        data (JSON): JSON structure.
        output_file (str): Path to the output .txt file for Daggity.
    """
    


    # Extract necessary components
    domains = data.get('domains', {})
    raw_edges = data.get('rawEdges', [])
    full_names = data.get('fullNames', {})
    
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
            
        daggity_lines.append(f' "{label}" [{dag_type}] ')

    # Define edges
    # Daggity syntax: "Source" -> "Target"
    for edge in raw_edges:
        if len(edge) == 2:
            source, target = edge
            source_label = full_names.get(source, node)
            target_label = full_names.get(target, node)
            daggity_lines.append(f'  "{source_label}" -> "{target_label}"')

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

    layers = data["layers"]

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


def draw_graph(data, graph):

    full_names = data["fullNames"]
    display = data.get("display", {})
    domains = data["domains"]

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


def format_sets(sets):

    if not sets:
        return "*No valid adjustment sets found.*"

    lines = []

    for i, s in enumerate(sets, 1):

        if s:
            contents = ", ".join(sorted(s))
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

    for node, name in data["fullNames"].items():

        label = data.get("display", {}).get(node, name)
        label = label.replace("\n", "<br/>")
        label = label.replace('"', "'")

        lines.append(f'    {node}(("{label}"))')

    for source, target in edges:
        lines.append(f"    {source} --> {target}")

    for domain_name, domain in data["domains"].items():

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

def sensitivity_analysis(data, baseline_sets):

    nodes = list(data["fullNames"])
    original_edges = [
        tuple(edge)
        for edge in data["rawEdges"]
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
            EXPOSURE,
            OUTCOME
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

def generate_markdown(data, graph, baseline_sets, scenarios):

    full_names = data["fullNames"]
    node_info = data["nodeInfo"]

    # Nodes.
    node_rows = [
        [
            node,
            full_names[node],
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

        rationale = data["edgeRationale"].get(
            f"{source}-{target}",
            "No rationale supplied."
        )

        edge_rows.append([
            source,
            target,
            full_names[source],
            full_names[target],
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
            sets_md = format_sets(result["sets"])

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

    report = f"""# Homes, Heat and Healthy Kids
# Causal DAG Review

Automatically generated from `dag-data.json`. Do not edit this file manually. Changes to `dag-data.json1` will generate changes to this file automatically.

## 1. Overview

Exposure: **{EXPOSURE} – {full_names[EXPOSURE]}**

Outcome: **{OUTCOME} – {full_names[OUTCOME]}**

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

Calculated using `minimal_adjustment_sets` function.

{format_sets(baseline_sets)}

Number of minimal adjustment sets: **{len(baseline_sets)}**

## 6. Excluded Edges

{excluded_md}

## 7. Possible Bidirectional Edges

{bidirectional_md}

## 8. Sensitivity Analysis

All combinations of the unresolved edge orientations were tested.

The original graph is used as the baseline.

{ sensitivity_md }

## 9. Interpretation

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

    data, graph = load_data()
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    nodes = list(data["fullNames"])
    edges = list(graph.edges)

    print("Calculating baseline adjustment sets...")

    baseline_sets = minimal_adjustment_sets(
        nodes,
        edges,
        EXPOSURE,
        OUTCOME
    )

    print("Drawing causal graph...")

    draw_graph(data, graph)

    print("Testing bidirectional edge orientations...")

    scenarios = sensitivity_analysis(
        data,
        baseline_sets
    )

    print("Generating Markdown report...")

    generate_markdown(
        data,
        graph,
        baseline_sets,
        scenarios
    )

    print("Generating Daggity file...")

    convert_json_to_daggity(
        data,
        OUTPUT_DAGGITY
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


if __name__ == "__main__":
    main()
