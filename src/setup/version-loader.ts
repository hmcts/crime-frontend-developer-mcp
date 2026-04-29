/**
 * Version loader — resolves the knowledge/version.json content based on
 * runtime mode, for the SSE server's GET /version endpoint.
 *
 * Dev mode:  reads the local repo's knowledge/version.json directly — same
 *            source setup_workspace uses, so hook and setup stay aligned.
 * Prod mode: fetches the repo's version.json via the GitHub client (30-min
 *            cached) so the hosted server can stream fresh hashes to hook
 *            scripts without redeploying.
 *
 * SOLID: single responsibility — resolve version JSON for the current mode.
 * DRY:   reuses the same source abstraction pattern as knowledge-fetcher.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fetchFile } from 'crime-mcp-register';
import { SELF_REPO, KNOWLEDGE_PATHS } from '../config';
import { resolveMode } from './mode';

function repoRoot(): string {
  // dist/src/setup/version-loader.js → project root is ../../..
  return path.resolve(__dirname, '..', '..', '..');
}

/**
 * Returns the raw JSON string for version.json, freshly resolved per call.
 * The crime-mcp-register GitHub client applies its own 30-min cache so repeated
 * hook polls don't hammer GitHub in prod mode.
 */
export async function loadVersionJson(): Promise<string> {
  if (resolveMode() === 'dev') {
    const local = path.join(repoRoot(), KNOWLEDGE_PATHS.versionJson);
    return fs.promises.readFile(local, 'utf-8');
  }
  return fetchFile(SELF_REPO, KNOWLEDGE_PATHS.versionJson);
}
