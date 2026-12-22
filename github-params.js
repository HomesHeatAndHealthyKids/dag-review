export class GitHubParams {
  
  Owner = 'GH_Owner';
  Repo = 'GH_Repo';
  Label = 'GH_Label';

  constructor(data){
    this.Owner = data.githubParams.Owner;   
    this.Repo  = data.githubParams.Repo;             
    this.Label = data.githubParams.Label;   
  };

  // list of issues
  issueUrl()
  {
     return `https://api.github.com/repos/${this.Owner}/${this.Repo}/issues`
                + `?state=all&labels=${encodeURIComponent(this.Label)}&per_page=100`;
  };

  // Build a pre-filled GitHub issue URL.
  newIssueUrl({ title, body, labels }) {
    const params = new URLSearchParams();
    params.set('title', title);
    if (body)   params.set('body', body);
    if (labels) params.set('labels', [this.Label, ...labels].join(','));
    return `https://github.com/${this.Owner}/${this.Repo}/issues/new?${params.toString()}`;
  };
  
  // link to docs at GitHub
  graphDocUrl(doc_title){
    return `https://github.com/${this.Owner}/${this.Repo}/blob/main/docs/${doc_title}`
  };
  
  // main repo URL
  repoUrl(){
    return `https://github.com/${this.Owner}/${this.Repo}`
  }

};