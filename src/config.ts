import { RepoConfig } from 'crime-mcp-register';

/** Live PDK source — Angular PDK repository Claude analyses. */
export const PDK_REPO: RepoConfig = {
  owner: 'hmcts',
  repo: 'cpp-ui-pdk2',
  branch: 'main',
};

/** This repository — crime-frontend-developer-mcp itself. Source of knowledge files for dev seeding. */
export const SELF_REPO: RepoConfig = {
  owner: 'hmcts',          // update when repo moves to its final org
  repo: 'crime-frontend-developer-mcp',
  branch: 'main',
};

export const PDK_PATHS = {
  pdk: 'projects/pdk',
  docs: 'projects/docs/src/app',
  app: 'projects/application',
} as const;

export const KNOWLEDGE_PATHS = {
  root: 'knowledge',
  pdkMd: 'knowledge/cp-angular/PDK.md',
  pdkComponentsMd: 'knowledge/PDK-COMPONENTS.md',  // still generated for diff baseline; NOT shipped, NOT under cp-angular
  pdkFormsMd: 'knowledge/cp-angular/PDK-FORMS.md',
  pdkLayoutMd: 'knowledge/cp-angular/PDK-LAYOUT.md',
  claudeMd: 'knowledge/CLAUDE.md',
  versionJson: 'knowledge/version.json',
  agents: 'knowledge/agents',
  commands: 'knowledge/commands',
  cpAngular: 'knowledge/cp-angular',
  cpAngularGates: 'knowledge/cp-angular/GATES.md',
  cpAngularArchitecture: 'knowledge/cp-angular/ARCHITECTURE.md',
  cpAngularSignals: 'knowledge/cp-angular/SIGNALS.md',
  cpAngularRouting: 'knowledge/cp-angular/ROUTING.md',
  cpAngularNgrxStore: 'knowledge/cp-angular/NGRX-STORE.md',
  cpAngularSignalStore: 'knowledge/cp-angular/SIGNAL-STORE.md',
} as const;
