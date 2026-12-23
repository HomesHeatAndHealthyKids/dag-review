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
    roles: { Exposure: 'red', Outcome: 'blue', Confounder: 'gray' },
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
