import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CausalDAG } from '../causal-dag.js';

function graph(nodeIds, edges, exposure = 'X', outcome = 'Y') {
  const nodeInfo = Object.fromEntries(nodeIds.map(id => [id, {
    name: id,
    display_name: id,
    desc: id,
    role: id === exposure ? 'Exposure' : id === outcome ? 'Outcome' : 'Confounder',
    layer: 0
  }]));
  return new CausalDAG({
    nodeInfo,
    edgeInfo: Object.fromEntries(edges.map(([from, to]) => [`${from}->${to}`, ''])),
    roles: { Exposure: 'red', Outcome: 'blue', Confounder: 'gray', Mediator: 'green' },
    githubParams: { Owner: 'test-owner', Repo: 'test-repo', Label: 'review' },
    chartParams: {}
  });
}

test('finds a minimal backdoor set without adjusting for mediators or colliders', () => {
  const dag = graph(
    ['X', 'Y', 'C', 'M', 'K'],
    [['C', 'X'], ['C', 'Y'], ['X', 'M'], ['M', 'Y'], ['X', 'K'], ['Y', 'K']]
  );

  assert.deepEqual([...dag.calculateAdjustmentSet('X', 'Y')], ['C']);
  assert.equal(dag.Nodes.C.inAdjustmentSet, true);
  assert.equal(dag.Nodes.M.inAdjustmentSet, false);
  assert.equal(dag.Nodes.K.inAdjustmentSet, false);
});

test('returns an empty set when there are no backdoor paths', () => {
  const dag = graph(['X', 'Y'], [['X', 'Y']]);
  assert.deepEqual([...dag.calculateAdjustmentSet('X', 'Y')], []);
});

test('returns one minimal d-separating set for each non-adjacent pair', () => {
  const dag = graph(['X', 'M', 'Y'], [['X', 'M'], ['M', 'Y']]);

  assert.deepEqual(dag.getTestableAssumptions(), [
    { left: 'X', right: 'Y', conditionedOn: ['M'] }
  ]);
});

test('an unconditioned collider implies an unconditional independence', () => {
  const dag = graph(['X', 'C', 'Y'], [['X', 'C'], ['Y', 'C']]);

  assert.deepEqual(dag.getTestableAssumptions(), [
    { left: 'X', right: 'Y', conditionedOn: [] }
  ]);
});

test('generates a regression specification for testable independencies without data fields', () => {
  const dag = graph(['X', 'M', 'Y'], [['X', 'M'], ['M', 'Y']]);

  assert.deepEqual(dag.generateAssumptionFormula('Y', 'X', ['M']), {
    formula: 'Y ~ 1 + X + M',
    hypothesis: {
      null: 'Coefficient of X = 0',
      alternative: 'Coefficient of X ≠ 0',
      interpretation: 'Linear regression coefficient for x represents the change in y per unit change in x.'
    },
    modelSpecification: {
      family: 'gaussian',
      link: 'identity',
      outcome: { field: 'Y', type: undefined },
      predictors: [
        { field: 'X', type: undefined, termType: 'continuous', coding: null },
        { field: 'M', type: undefined, termType: 'continuous', coding: null }
      ]
    }
  });
});

test('recalculates testable assumptions after graph edits', () => {
  const dag = graph(['X', 'M', 'Y'], [['X', 'M'], ['M', 'Y']]);
  assert.equal(dag.getTestableAssumptions().length, 1);

  dag.addEdge('X', 'Y');
  assert.deepEqual(dag.getTestableAssumptions(), []);

  dag.removeEdge('X', 'Y');
  assert.equal(dag.getTestableAssumptions().length, 1);
});

test('testable assumptions exclude adjacent pairs and endpoints from conditioning sets', () => {
  const dag = graph(
    ['X', 'Y', 'C', 'M'],
    [['C', 'X'], ['C', 'Y'], ['X', 'M'], ['M', 'Y']]
  );
  const assumptions = dag.getTestableAssumptions();

  assert.ok(assumptions.length > 0);
  for (const { left, right, conditionedOn } of assumptions) {
    assert.equal(dag.getEdges().some(edge =>
      (edge.source === left && edge.target === right)
        || (edge.source === right && edge.target === left)
    ), false);
    assert.equal(conditionedOn.includes(left) || conditionedOn.includes(right), false);
  }
});

test('does not treat a latent confounder as an observable adjustment variable', () => {
  const dag = graph(['X', 'Y', 'C'], [['C', 'X'], ['C', 'Y']]);
  dag.Nodes.C.role = 'Latent';
  assert.throws(() => dag.calculateAdjustmentSet('X', 'Y'), /No valid backdoor adjustment set/);
  assert.equal(dag.Nodes.C.inAdjustmentSet, false);
});

test('calculates the adjustment set for the repository DAG from its edge data', async () => {
  const rawData = JSON.parse(await readFile(new URL('../dag-data.json', import.meta.url), 'utf8'));
  const dag = new CausalDAG(rawData);
  assert.deepEqual([...dag.AdjustmentSet], ['ETH', 'SES', 'CLR', 'HCO', 'EEH']);
  assert.equal(dag.Nodes.UHH.inAdjustmentSet, false);
});

test('generates unique three-letter IDs from node names', () => {
  const dag = graph(['X', 'Y'], [['X', 'Y']]);

  assert.equal(dag.generateNodeId('Temperature'), 'TEM');
  assert.equal(dag.generateNodeId('Temperature').length, 3);
  dag.addNode('TEM', {
    name: 'Temperature',
    display_name: 'Temperature',
    role: 'Confounder'
  });
  assert.notEqual(dag.generateNodeId('Temperature'), 'TEM');
  assert.throws(() => dag.generateNodeId('東京'), /at least one letter or number/);
});

test('adds a node with its selected role to the DAG domains', () => {
  const dag = graph(['X', 'Y'], [['X', 'Y']]);
  const nodeId = dag.generateNodeId('Indoor Air Quality');

  dag.addNode(nodeId, {
    name: 'Indoor Air Quality',
    display_name: 'Indoor Air Quality',
    role: 'Mediator',
    layer: 1
  });

  assert.equal(dag.Nodes[nodeId].name, 'Indoor Air Quality');
  assert.equal(dag.Nodes[nodeId].role, 'Mediator');
  assert.ok(dag.getDomains().Mediator.nodes.includes(nodeId));
  assert.equal(dag.getEdges().length, 1);
});

test('adds directed edges and recalculates the adjustment set', () => {
  const dag = graph(['X', 'Y', 'C'], [['X', 'Y']]);

  dag.addEdge('C', 'X');
  dag.addEdge('C', 'Y');

  assert.ok(dag.Edges['C->Y'] === '');
  assert.deepEqual([...dag.AdjustmentSet], ['C']);
  assert.throws(() => dag.addEdge('C', 'Y'), /already exists/);
});

test('removes an edge and recalculates the adjustment set', () => {
  const dag = graph(['X', 'Y', 'C'], [['C', 'X'], ['C', 'Y'], ['X', 'Y']]);

  assert.deepEqual([...dag.AdjustmentSet], ['C']);
  dag.removeEdge('C', 'Y');

  assert.equal(Object.hasOwn(dag.Edges, 'C->Y'), false);
  assert.deepEqual([...dag.AdjustmentSet], []);
  assert.equal(dag.Nodes.C.inAdjustmentSet, false);
});

test('rolls back edge removal if no valid adjustment set remains', () => {
  const dag = graph(['X', 'Y', 'C'], [['C', 'X'], ['C', 'Y'], ['X', 'Y']]);
  dag.Nodes.C.role = 'Latent';
  const rationale = dag.Edges['X->Y'];

  assert.throws(() => dag.removeEdge('X', 'Y'), /No valid backdoor adjustment set/);
  assert.equal(dag.Edges['X->Y'], rationale);
  assert.deepEqual([...dag.AdjustmentSet], ['C']);
});

test('rejects self edges and edges that would introduce a cycle', () => {
  const dag = graph(['X', 'Y', 'C'], [['X', 'Y'], ['Y', 'C']]);

  assert.throws(() => dag.addEdge('X', 'X'), /cannot cause itself/);
  assert.throws(() => dag.addEdge('C', 'X'), /create a cycle/);
  assert.equal(Object.hasOwn(dag.Edges, 'C->X'), false);
});

test('rolls back an edge if no valid adjustment set remains', () => {
  const dag = graph(['X', 'Y', 'C'], [['X', 'Y'], ['C', 'Y']]);
  dag.Nodes.C.role = 'Latent';

  assert.throws(() => dag.addEdge('C', 'X'), /No valid backdoor adjustment set/);
  assert.equal(Object.hasOwn(dag.Edges, 'C->X'), false);
  assert.deepEqual([...dag.AdjustmentSet], []);
});

test('removes a node and its edges, then recalculates the adjustment set', () => {
  const dag = graph(['X', 'Y', 'C'], [['C', 'X'], ['C', 'Y'], ['X', 'Y']]);

  assert.deepEqual([...dag.AdjustmentSet], ['C']);
  dag.removeNode('C');

  assert.equal(dag.Nodes.C, undefined);
  assert.deepEqual(dag.getEdges().map(({ source, target }) => [source, target]), [['X', 'Y']]);
  assert.deepEqual([...dag.AdjustmentSet], []);
  assert.deepEqual(dag.getDomains().Confounder.nodes, []);
});

test('protects the Exposure and Outcome nodes from deletion', () => {
  const dag = graph(['X', 'Y'], [['X', 'Y']]);

  assert.throws(() => dag.removeNode('X'), /cannot be deleted/);
  assert.throws(() => dag.removeNode('Y'), /cannot be deleted/);
});

test('exports the current DAG with the requested rationale for every edge', () => {
  const dag = graph(['X', 'Y', 'C'], [['X', 'Y']]);
  dag.addNode('NEW', {
    name: 'New node',
    display_name: 'New',
    role: 'Mediator',
    layer: 1
  });
  dag.addEdge('X', 'NEW');

  const exported = dag.toExportData();

  assert.equal(exported.edgeInfo['X->Y'], 'Rationale: To be determined');
  assert.equal(exported.edgeInfo['X->NEW'], 'Rationale: To be determined');
  assert.ok(Object.values(exported.edgeInfo).every(reason => reason === 'Rationale: To be determined'));
  assert.deepEqual(exported.nodeInfo.NEW, {
    name: 'New node',
    display_name: 'New',
    desc: 'New node',
    role: 'Mediator',
    layer: 1
  });
  assert.deepEqual(exported.githubParams, { Owner: 'test-owner', Repo: 'test-repo', Label: 'review' });
  assert.doesNotThrow(() => new CausalDAG(JSON.parse(JSON.stringify(exported))));
});
