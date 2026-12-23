import { CausalDAG } from './causal-dag.js';
import { GitHubParams } from './github-params.js';

export class DataManager {
  constructor(dataUrl = 'dag-data.json') {
    this.dataUrl = dataUrl;
  }

  async load() {
    const response = await fetch(this.dataUrl);
    if (!response.ok) throw new Error(`Failed to load DAG data: HTTP ${response.status}`);
    const rawData = await response.json();
    return {
      dag: new CausalDAG(rawData),
      github: new GitHubParams(rawData)
    };
  }
}
