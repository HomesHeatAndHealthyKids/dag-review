# DAG Review 

This repository hosts an interactive Directed Acyclic Graph (DAG) for expert review of the assumed causal structure linking home energy efficiency (HEE) to Childhood (<5>) Respiratory Infections at the Household level in Scotland.

Visit the live DAG: **https://homesheatandhealthykids.github.io/dag-review/**

Expert feedback is collected through GitHub Issues. This document explains how to contribute. The DAG is stored in the JSON file [**dag-data.json**](https://github.com/HomesHeatAndHealthyKids/dag-review/blob/main/dag-data.json). All changes to this file are reflected on the main site.
The DAG JSON file is validated when code is pushed to the repository. Markdown easy-to-read versions of the DAG are maintained in the [**docs**](https://github.com/HomesHeatAndHealthyKids/dag-review/blob/main/docs/graph-documentation.md) and are pushed when the DAG is changed/. 

Version history and per-release notes are published on the [**Releases**](https://github.com/homesheatandhealthykids/dag-review/releases) page. 
---

## Application architecture

The browser application uses ES modules with separate responsibilities:

- `CausalDAG` owns graph data and calculates a minimal backdoor adjustment set using d-separation in the backdoor graph. It excludes descendants of the exposure and stores the selected nodes in `inAdjustmentSet`.
- `CausalDAG` also derives one minimal d-separating conditioning set for each non-adjacent node pair as a basis of testable conditional independencies.
- `DataManager` fetches the JSON graph; `GitHubParams` fetches and groups GitHub issue feedback.
- `UIRenderer` generates panels and supporting page content, while `Visualizer` owns D3 rendering and graph interactions.
- `App` initializes these objects and coordinates feedback updates and page controls.

The **Recommendations** view lists the calculated adjustment set and the DAG-implied testable conditional independencies. The implications initially focus on pairs containing the exposure or outcome; reviewers can show all rows or filter by a node appearing in either the pair or conditioning set. These implications describe testable consequences of the graph, not proof that the DAG's causal assumptions hold.

The adjustment-set result is calculated from `edgeInfo`; the legacy `adj` array in `dag-data.json` is not used for visualization.

Clicking blank space on the DAG opens a form to add a node to the current browser session. Its three-letter ID is generated from the name, and its role, name, and display name are included in the live graph and Definitions view. The static site does not write changes back to `dag-data.json`, so these additions are not shared or retained after reloading.

Switch on **Edit mode** in the toolbar to enable graph editing. With editing enabled, double-click blank space to add a node; click a node and choose **Create new edge**, then click the target node to add a directed edge. Self-edges, duplicates, and edges that create a cycle are rejected. Select an edge and choose **Remove edge** to delete it. Added and removed graph data is temporary and is not written back to `dag-data.json`.

The node panel's **Delete node** button removes that node and its connected edges after confirmation. Exposure and Outcome nodes cannot be deleted. Edge creation, edge removal, and node deletion recalculate the adjustment set and update its highlighting. Edits that would leave no valid adjustment set are rolled back.

Choose **Export DAG JSON** to download the current graph, including session additions. The exported `edgeInfo` uses `Rationale: To be determined` for every edge.

## For expert reviewers

You can leave feedback in two ways, depending on the type of contribution.

### 1. React to existing suggestions

Each open issue represents a suggested change to the DAG (add an edge, remove an edge, reverse a direction, or general discussion). You can support or decline a suggestion by reacting on the issue body:

- 👍 if you support the proposed change
- 👎 if you decline (i.e. you think the DAG should stay as it is, or the proposal is wrong)

These reactions are counted automatically. The visualisation displays the running tally inside the side panel when you click a node or edge.

If you wish to elaborate on your vote, please add a comment below the issue. Reactions alone are recorded as anonymous tallies; comments are signed and useful for the workshop discussion.

### 2. File a new suggestion

Click any node or edge in the visualisation, then use the buttons in the side panel:

- **Comment on node / Comment** — open a general discussion about a node or edge.
- **Propose new edge** (node panel) — suggest a new directed edge involving this node.
- **Propose removal** (edge panel) — suggest that an edge be removed.
- **Propose reversal** (edge panel) — suggest that an edge be reversed in direction.

Each button opens a pre-filled GitHub Issue in a new tab. Please:

1. Complete the title where it ends in `: ` with a one-line summary.
2. Fill in the body sections (justification, mechanism, citation if you have one).
3. Submit the issue.

You'll need a GitHub account. Creating one takes about 60 seconds. Once signed in, you can react and comment on others' issues too.

### What happens to your feedback

All issues are reviewed by the project team before the in-person workshop. The workshop session functions as a final sign-off; the issues are intended to surface contested edges in advance so the limited workshop time can focus on them. The final DAG, together with a record of how each substantive comment was addressed, will appear in the methods section of the resulting paper.


---

## For the project maintainer

### Deploying

1. Replace the placeholders in `dag-data.json`:
   ```js
    githubParams:
    {
    "Owner" : "YOUR_GITHUB_USERNAME",
    "Repo"  : "dag-review",            
    "Label" : "dag-review"             
   }
   ```
2. Push to a public repository on GitHub.
3. In the repository settings, enable **Pages** with source `main` branch, root folder.
4. Set up a fine-grained access token with read-write access to the contents of the repo, and store it as the secret GH_PAT in the repo settings
5. After a minute or two, the site will be available at `https://<owner>.github.io/<repo>/`.

### Issue labels

Create the following labels in the **Issues → Labels** tab (or accept the auto-assignment when issues are filed via the in-app buttons):

| Label          | Purpose                                              |
|----------------|------------------------------------------------------|
| `dag-review`   | Master label; required for the page to find an issue |
| `edge`         | Issue relates to a specific edge                     |
| `node`         | Issue relates to a specific node                     |
| `general`      | Issue is not tied to a specific node/edge            |
| `add-edge`     | Proposes adding an edge                              |
| `remove-edge`  | Proposes removing an edge                            |
| `reverse-edge` | Proposes reversing an edge direction                 |

The page lists every issue labelled `dag-review` regardless of state (open or closed), so resolved discussions remain visible as part of the audit trail.

### Issue title conventions

The page parses issue titles to associate them with nodes and edges. The required formats are:

- `[edge] <SOURCE> -> <TARGET>: <free text>` — for example `[edge] EC -> HEE: weak mechanism in UK context`
- `[node] <ID>: <free text>` — for example `[node] HEE: consider splitting into installation vs ongoing efficiency`
- `[general]: <free text>` — for issues not tied to a specific element

Node and edge IDs must match those used in the visualisation (e.g. `HEE`, `EC`, `MH`). Issues with titles that do not match these patterns will not be aggregated into the panel and will appear only in the GitHub issue list.

### Rate limits

The visualisation calls the GitHub public REST API without authentication. This is limited to 60 requests per IP per hour, which is comfortably above what a typical reviewer session generates (one request on page load). If the limit is exceeded, the page will show `feedback: offline` in the header but the rest of the visualisation will continue to work.

### Getting Started
Getting started requires data to be entered in `dag-data.json`. If you already have a causal graph set up in Daggity, you can copy the model code from Daggity to sample-dag.dag in the subdirectory daggity-sample. If the GitHub Actions for the repo are set up and working, you should find a sample-dag.json file created in the same directory. Copy the contents of that file to `dag-data.json` and make any changes you want and your causal graph editor should be live.

### GitHub Permissions

The code uses GitHub Actions to convert a file from Daggity format to the JSON format required by the visualisation. It also uses GitHub Actions to generate static documentation of the Causal Graph. The GitHub Actions require a fine-grain access token to be setup which has read and write access to the Contents of the repository. The repository should allow pull and push requests so that updates to the static documentation can be created. The token should be setup as a secret with the name GH_PAT for the actions to work (see validate-data.yml in the .github\workflows folder). 

### How feedback is recorded for the paper

For the methods section, the audit trail can be reconstructed from:

- The list of all `dag-review` issues at submission time (downloadable via the GitHub API or `gh` CLI as JSON);
- The git history of any commits that modified `rawEdges` in `index.html` in response to feedback;
- A short summary table linking each substantive issue to the decision taken (accepted / accepted with modification / declined, with brief rationale).

A suggested aggregation query, using the `gh` CLI:

```bash
gh issue list --label dag-review --state all --limit 200 \
  --json number,title,state,reactions,createdAt,closedAt,labels \
  > dag-review-export.json
```

This produces a JSON file that can be cited as supplementary material and analysed in R.
