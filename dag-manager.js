import { DataManager } from './data-manager.js';
import { UIRenderer } from './ui-renderer.js';
import { Visualizer } from './visualizer.js';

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
      this.visualizer = new Visualizer('#dag', this.dag, this.ui);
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
    if (panel.classList.contains('on')) this.visualizer.refreshActivePanel();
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
    
    // Update paths to point to the SINGLE master file
    // The 'class' property is what we will apply to the body
    const themes = [
      { name: 'Navy', path: 'styles/dag-master.css', class: 'theme-navy' },
      { name: 'Black', path: 'styles/dag-master.css', class: 'theme-black' },
      { name: 'Coral', path: 'styles/dag-master.css', class: 'theme-coral' },
      { name: 'White', path: 'styles/dag-master.css', class: 'theme-white' }
    ];

    // We no longer need to find the link tag to change its href
    // We just need the button
    const button = document.getElementById('theme-cycler');
    if (!button) return;

    const savedClass = localStorage.getItem(storageKey);
    
    // Find index based on the saved CLASS name
    let currentIndex = themes.findIndex(theme => theme.class === savedClass);
    if (currentIndex < 0) currentIndex = 0;

    const applyTheme = () => {
      const theme = themes[currentIndex];
      
      // Remove all theme classes from body
      document.body.classList.remove('theme-navy', 'theme-black', 'theme-coral', 'theme-white');
      
      // Add the new theme class
      document.body.classList.add(theme.class);
      
      button.textContent = `🎨 ${theme.name}`;
      
      const nextTheme = themes[(currentIndex + 1) % themes.length];
      button.title = `Current: ${theme.name}. Click to switch to ${nextTheme.name}`;
    };

    applyTheme();

    button.addEventListener('click', () => {
      currentIndex = (currentIndex + 1) % themes.length;
      applyTheme();
      // Save the CLASS name to localStorage
      localStorage.setItem(storageKey, themes[currentIndex].class);
    });
  }

}

const app = new App();
app.init();
