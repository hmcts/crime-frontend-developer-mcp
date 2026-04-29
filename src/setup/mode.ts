/**
 * Resolves the version-check URL based on server runtime mode.
 * Dev mode -> local server's /version endpoint.
 * Prod mode -> raw.githubusercontent.com for the canonical repo.
 */

import { SELF_REPO } from '../config';

export type Mode = 'dev' | 'prod';

export function resolveMode(): Mode {
  const raw = process.env.CRIME_MCP_MODE?.toLowerCase();
  return raw === 'dev' ? 'dev' : 'prod';
}

export function resolveVersionUrl(mode: Mode = resolveMode()): string {
  if (mode === 'dev') {
    const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
    return `http://localhost:${port}/version`;
  }
  return `https://raw.githubusercontent.com/${SELF_REPO.owner}/${SELF_REPO.repo}/${SELF_REPO.branch}/knowledge/version.json`;
}

/**
 * Resolves the public base URL of THIS MCP server -- used to construct
 * one-time download links for setup/update payload bundles.
 *
 * Dev mode  -> http://localhost:<PORT>     (local SSE server, dev's own machine)
 * Prod mode -> OAUTH_BASE_URL              (the canonical public URL of the
 *              hosted deployment; required when the server is not colocated
 *              with the developer)
 *
 * In prod mode this MUST be configured: developers fetch payload bundles
 * from this URL to seed their disks. Falls back to throwing rather than
 * silently emitting links Claude will fail to GET.
 */
export function resolveBaseUrl(mode: Mode = resolveMode()): string {
  if (mode === 'dev') {
    const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
    return `http://localhost:${port}`;
  }
  const baseUrl = process.env.OAUTH_BASE_URL;
  if (!baseUrl) {
    throw new Error(
      'OAUTH_BASE_URL must be set in prod mode -- it is used to construct ' +
      'one-time download URLs for setup and update payload bundles.',
    );
  }
  return baseUrl.replace(/\/$/, '');
}
