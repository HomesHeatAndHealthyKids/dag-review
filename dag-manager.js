import { DataManager } from './data-manager.js';
import { UIRenderer } from './ui-renderer.js';
import { CytoVisualizer } from './cyto-visualizer.js';

class App {
  constructor() {
    this.dataManager = new DataManager();
    this.ui = new UIRenderer();
    this.dag = null;
    this.github = null;
    this.visualizer = null;
    this.refreshFeedbackOnReturn = false;
  }

  async init() {
    try {
      ({ dag: this.dag, github: this.github } = await this.dataManager.load());
      this.ui.renderStaticViews(this.dag, this.github);
      this.ui.renderTabs();
      this.visualizer = new CytoVisualizer('#dag', this.dag, this.ui);
      this.visualizer.draw(this.github);
      this.ui.renderFeedbackStatus(this.github);
      this.#bindFeedbackRefresh();
      this.#initThemeCycler();
      this.#loadFeedback();
    } catch (error) {
      console.error('Failed to initialize the DAG application:', error);
      const status = document.getElementById('fb-status')?.querySelector('.txt');
      if (status) status.textContent = 'DAG: failed to load';
    }
  }

  async #loadFeedback() {
    await this.github.fetchFeedback();
    this.ui.renderFeedbackStatus(this.github);
    this.visualizer.renderIssueBadges(this.github);
    const panel = document.getElementById('panel');
    if (panel.classList.contains('on') && this.visualizer.activeNode) {
      const nodeId = this.visualizer.activeNode;
      const idOf = value => typeof value === 'string' ? value : value.id;
      const parents = this.visualizer.links
        .filter(link => idOf(link.target) === nodeId).map(link => idOf(link.source));
      const children = this.visualizer.links
        .filter(link => idOf(link.source) === nodeId).map(link => idOf(link.target));
      this.ui.renderNodePanel(this.dag, this.github, nodeId, parents, children);
    } else if (panel.classList.contains('on') && this.visualizer.activeEdge) {
      const [source, target] = this.visualizer.activeEdge.split('->');
      this.ui.renderEdgePanel(this.dag, this.github, source, target);
    }
  }

  #bindFeedbackRefresh() {
    document.getElementById('panel-content').addEventListener('click', event => {
      if (event.target.closest('a.fb-btn')) this.refreshFeedbackOnReturn = true;
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.refreshFeedbackOnReturn) {
        this.refreshFeedbackOnReturn = false;
        this.#loadFeedback();
      }
    });
  }

  #initThemeCycler() {
    const storageKey = 'dag_user_theme';
    const themes = [
      { name: 'Navy', path: 'styles/dag-layout.css' },
      { name: 'Black', path: 'styles/dag-black.css' },
      { name: 'Coral', path: 'styles/dag-pink.css' },
      { name: 'White', path: 'styles/dag-white.css' }
    ];
    const stylesheet = document.querySelector('link[rel="stylesheet"]');
    const button = document.getElementById('theme-cycler');
    if (!stylesheet || !button) return;

    const savedPath = localStorage.getItem(storageKey);
    let currentIndex = themes.findIndex(theme => theme.path === savedPath);
    if (currentIndex < 0) currentIndex = 0;
    const applyTheme = () => {
      const theme = themes[currentIndex];
      stylesheet.href = theme.path;
      button.textContent = `🎨 ${theme.name}`;
      button.title = `Current: ${theme.name}. Click to switch to ${themes[(currentIndex + 1) % themes.length].name}`;
    };
    applyTheme();
    button.addEventListener('click', () => {
      currentIndex = (currentIndex + 1) % themes.length;
      applyTheme();
      localStorage.setItem(storageKey, themes[currentIndex].path);
    });
  }
}

const app = new App();
app.init();
