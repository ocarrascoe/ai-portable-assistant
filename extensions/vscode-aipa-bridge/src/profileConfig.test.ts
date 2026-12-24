import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { decodeProfileSecret, encodeProfileSecret, parseBridgeProfiles, requireDistinctProfileSecrets } from './profileConfig.js';

describe('bridge profile separation', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  function workspaces(): [string, string] {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipa-bridge-profiles-'));
    dirs.push(root);
    const work = path.join(root, 'work');
    const personal = path.join(root, 'personal');
    fs.mkdirSync(work);
    fs.mkdirSync(personal);
    return [work, personal];
  }

  it('accepts distinct profiles and canonicalizes roots', () => {
    const [work, personal] = workspaces();
    const result = parseBridgeProfiles([
      { id: 'one', port: 18766, allowedWorkspaces: [work] },
      { id: 'two', port: 18767, allowedWorkspaces: [personal] },
    ]);
    expect(result.map((profile) => profile.allowedWorkspaces[0])).toEqual([
      fs.realpathSync(work), fs.realpathSync(personal),
    ]);
  });

  it('rejects shared or nested workspaces, including symlink aliases', () => {
    const [work, personal] = workspaces();
    const nested = path.join(work, 'nested');
    fs.mkdirSync(nested);
    const alias = path.join(personal, 'alias');
    fs.symlinkSync(work, alias);
    for (const otherRoot of [work, nested, alias]) {
      expect(() => parseBridgeProfiles([
        { id: 'one', port: 18766, allowedWorkspaces: [work] },
        { id: 'two', port: 18767, allowedWorkspaces: [otherRoot] },
      ])).toThrow(/overlapping/);
    }
  });

  it('rejects duplicate IDs, ports, invalid roots and reused secrets', () => {
    const [work, personal] = workspaces();
    const first = { id: 'one', port: 18766, allowedWorkspaces: [work] };
    for (const second of [
      { id: 'one', port: 18767, allowedWorkspaces: [personal] },
      { id: 'two', port: 18766, allowedWorkspaces: [personal] },
      { id: 'two', port: 18767, allowedWorkspaces: ['relative'] },
      { id: 'two', port: 18767, allowedWorkspaces: [] },
      { id: 'two', port: 18767, allowedWorkspaces: [personal], requireLocalConfirmation: false },
    ]) expect(() => parseBridgeProfiles([first, second])).toThrow();
    expect(() => requireDistinctProfileSecrets(['first', 'first'])).toThrow();
    expect(() => requireDistinctProfileSecrets(['first', ''])).toThrow();
    expect(() => requireDistinctProfileSecrets(['first', 'second'])).not.toThrow();
  });

  it('does not reuse a stored secret after the profile connection changes', () => {
    const [work, personal] = workspaces();
    const [profile] = parseBridgeProfiles([{ id: 'one', port: 18766, allowedWorkspaces: [work] }]);
    const stored = encodeProfileSecret(profile, 'secret-one');
    expect(decodeProfileSecret(profile, stored)).toBe('secret-one');
    expect(() => decodeProfileSecret({ ...profile, port: 18767 }, stored)).toThrow(/changed/);
    expect(() => decodeProfileSecret({ ...profile, allowedWorkspaces: [personal] }, stored)).toThrow(/changed/);
    expect(() => decodeProfileSecret(profile, undefined)).toThrow(/Set a separate secret/);
  });
});
