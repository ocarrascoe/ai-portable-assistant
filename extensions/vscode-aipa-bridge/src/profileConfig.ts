import fs from 'node:fs';
import path from 'node:path';

export interface BridgeProfile {
  id: string;
  port: number;
  allowedWorkspaces: string[];
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export function parseBridgeProfiles(input: unknown): BridgeProfile[] {
  if (!Array.isArray(input)) throw new Error('aipaBridge.profiles must be an array.');
  const profiles: BridgeProfile[] = [];
  const ids = new Set<string>();
  const ports = new Set<number>();
  for (const entry of input) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error('Each bridge profile must be an object.');
    }
    const record = entry as Record<string, unknown>;
    if (Object.keys(record).some((key) => !['id', 'port', 'allowedWorkspaces'].includes(key))) {
      throw new Error('Bridge profile contains unsupported settings.');
    }
    const { id, port, allowedWorkspaces } = record;
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id) || ids.has(id)) {
      throw new Error('Bridge profile IDs must be unique lowercase identifiers.');
    }
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535 || ports.has(port)) {
      throw new Error(`Bridge profile ${id} needs a unique port between 1024 and 65535.`);
    }
    if (!Array.isArray(allowedWorkspaces) || allowedWorkspaces.length === 0) {
      throw new Error(`Bridge profile ${id} needs explicit allowed workspaces.`);
    }
    const roots = allowedWorkspaces.map((value: unknown) => {
      if (typeof value !== 'string' || !path.isAbsolute(value)) {
        throw new Error(`Bridge profile ${id} needs absolute workspace paths.`);
      }
      let real: string;
      try {
        real = fs.realpathSync(value);
        if (!fs.statSync(real).isDirectory()) throw new Error('not a directory');
      } catch {
        throw new Error(`Bridge profile ${id} has an inaccessible workspace.`);
      }
      return real;
    });
    for (const other of profiles) {
      if (roots.some((root) => other.allowedWorkspaces.some(
        (existing) => isWithin(root, existing) || isWithin(existing, root),
      ))) {
        throw new Error(`Bridge profiles ${other.id} and ${id} have overlapping workspaces.`);
      }
    }
    ids.add(id);
    ports.add(port);
    profiles.push({ id, port, allowedWorkspaces: roots });
  }
  return profiles;
}

export function requireDistinctProfileSecrets(secrets: readonly string[]): void {
  if (secrets.some((secret) => !secret) || new Set(secrets).size !== secrets.length) {
    throw new Error('Every bridge profile must have a different nonempty secret in VS Code SecretStorage.');
  }
}

export function encodeProfileSecret(profile: BridgeProfile, secret: string): string {
  return JSON.stringify({
    port: profile.port,
    allowedWorkspaces: [...profile.allowedWorkspaces].sort(),
    secret,
  });
}

export function decodeProfileSecret(profile: BridgeProfile, stored: string | undefined): string {
  if (!stored) throw new Error(`Set a separate secret for bridge profile ${profile.id}.`);
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    throw new Error(`The saved secret for bridge profile ${profile.id} is invalid.`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`The saved secret for bridge profile ${profile.id} is invalid.`);
  }
  const record = value as Record<string, unknown>;
  const roots = [...profile.allowedWorkspaces].sort();
  const savedRoots = record.allowedWorkspaces;
  if (record.port !== profile.port || !Array.isArray(savedRoots) ||
      savedRoots.length !== roots.length ||
      !roots.every((root, index) => root === savedRoots[index]) ||
      typeof record.secret !== 'string' || !record.secret.trim()) {
    throw new Error(`Bridge profile ${profile.id} changed; set its secret again after verifying the connection.`);
  }
  return record.secret.trim();
}
