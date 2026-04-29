/**
 * Fetches knowledge files — source depends on runtime mode.
 *   dev  → local filesystem (this repo's knowledge/ folder)
 *   prod → GitHub via crime-mcp-register client (SELF_REPO)
 *
 * Returns structured payloads ready to be handed to Claude for local write.
 * Used by both setup_workspace (full seed) and update_knowledge (refresh).
 *
 * PDK-COMPONENTS.md is still generated (for diff baseline) but is NOT shipped
 * to developer machines. Per-component details come from the MCP tool, which
 * stays live and avoids the truncation seen in the 2,662-line pre-reorg file.
 *
 * cp-angular/*.md files are fetched conditionally based on project detection:
 *   - GATES, ARCHITECTURE, SIGNALS, ROUTING  — always shipped (universal)
 *   - NGRX-STORE  — only if the project has @ngrx/store
 *   - SIGNAL-STORE — only if the project has @ngrx/signals
 *
 * SOLID: single responsibility — source → payload. Does not write files.
 * DRY:   both setup and update tools use these entry points.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fetchFile, listFiles } from 'crime-mcp-register';
import { SELF_REPO, KNOWLEDGE_PATHS } from '../config';
import { resolveMode, type Mode } from './mode';

export interface NamedFile {
  name: string;      // basename only, e.g. 'cp-form-builder.md'
  content: string;
}

/**
 * Project detection flags — passed in by the caller (setup_workspace /
 * update_knowledge tool handlers) after reading the developer's package.json.
 * Controls which conditional cp-angular files get fetched.
 */
export interface ProjectDetection {
  hasNgrxStore?: boolean;
  hasNgrxSignals?: boolean;
}

export interface PdkKnowledge {
  pdkMd: string;
  pdkFormsMd: string;
  pdkLayoutMd: string;
  claudeMd: string;
  versionJson: string;
}

export interface CpAngularKnowledge {
  gates: string;             // always
  architecture: string;      // always
  signals: string;           // always
  routing: string;           // always
  ngrxStore?: string;        // conditional — hasNgrxStore
  signalStore?: string;      // conditional — hasNgrxSignals
}

export interface AgentsAndCommands {
  agents: NamedFile[];
  commands: NamedFile[];
}

// ─── Source abstraction ──────────────────────────────────────────────────────

interface KnowledgeSource {
  readFile(repoPath: string): Promise<string>;
  listDir(repoPath: string): Promise<string[]>;
}

function resolveRepoRoot(): string {
  // dist/src/setup/knowledge-fetcher.js → project root is ../../..
  return path.resolve(__dirname, '..', '..', '..');
}

const localSource: KnowledgeSource = {
  async readFile(repoPath) {
    const full = path.join(resolveRepoRoot(), repoPath);
    return fs.promises.readFile(full, 'utf-8');
  },
  async listDir(repoPath) {
    const full = path.join(resolveRepoRoot(), repoPath);
    const entries = await fs.promises.readdir(full);
    return entries.map(name => `${repoPath}/${name}`);
  },
};

const remoteSource: KnowledgeSource = {
  readFile: (repoPath) => fetchFile(SELF_REPO, repoPath),
  listDir:  (repoPath) => listFiles(SELF_REPO, repoPath),
};

function pickSource(mode: Mode = resolveMode()): KnowledgeSource {
  return mode === 'dev' ? localSource : remoteSource;
}

// ─── Fetcher API ─────────────────────────────────────────────────────────────

async function fetchDir(source: KnowledgeSource, dirPath: string): Promise<NamedFile[]> {
  const paths = await source.listDir(dirPath);
  const mdFiles = paths.filter(p => p.endsWith('.md'));
  return await Promise.all(mdFiles.map(async p => ({
    name: p.split('/').pop()!,
    content: await source.readFile(p),
  })));
}

export async function fetchPdkKnowledge(): Promise<PdkKnowledge> {
  const source = pickSource();
  const [pdkMd, pdkFormsMd, pdkLayoutMd, claudeMd, versionJson] = await Promise.all([
    source.readFile(KNOWLEDGE_PATHS.pdkMd),
    source.readFile(KNOWLEDGE_PATHS.pdkFormsMd),
    source.readFile(KNOWLEDGE_PATHS.pdkLayoutMd),
    source.readFile(KNOWLEDGE_PATHS.claudeMd),
    source.readFile(KNOWLEDGE_PATHS.versionJson),
  ]);
  return { pdkMd, pdkFormsMd, pdkLayoutMd, claudeMd, versionJson };
}

/**
 * Fetch the cp-angular knowledge set. Always fetches the universal files;
 * conditionally fetches NGRX-STORE.md and SIGNAL-STORE.md based on detection.
 */
export async function fetchCpAngularKnowledge(detection: ProjectDetection): Promise<CpAngularKnowledge> {
  const source = pickSource();

  const [gates, architecture, signals, routing, ngrxStore, signalStore] = await Promise.all([
    source.readFile(KNOWLEDGE_PATHS.cpAngularGates),
    source.readFile(KNOWLEDGE_PATHS.cpAngularArchitecture),
    source.readFile(KNOWLEDGE_PATHS.cpAngularSignals),
    source.readFile(KNOWLEDGE_PATHS.cpAngularRouting),
    detection.hasNgrxStore
      ? source.readFile(KNOWLEDGE_PATHS.cpAngularNgrxStore)
      : Promise.resolve<string | undefined>(undefined),
    detection.hasNgrxSignals
      ? source.readFile(KNOWLEDGE_PATHS.cpAngularSignalStore)
      : Promise.resolve<string | undefined>(undefined),
  ]);

  const out: CpAngularKnowledge = { gates, architecture, signals, routing };
  if (ngrxStore) out.ngrxStore = ngrxStore;
  if (signalStore) out.signalStore = signalStore;
  return out;
}

export async function fetchAgentsAndCommands(): Promise<AgentsAndCommands> {
  const source = pickSource();
  const [agents, commands] = await Promise.all([
    fetchDir(source, KNOWLEDGE_PATHS.agents),
    fetchDir(source, KNOWLEDGE_PATHS.commands),
  ]);
  return { agents, commands };
}
