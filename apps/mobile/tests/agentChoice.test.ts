import { describe, expect, it } from 'vitest';
import { CapabilitiesResponseSchema } from '../src/api/aipaClient';
import { resolveSelectedAgent } from '../src/components/sessions/agentChoice';

const both = [
  { id: 'copilot', connected: true, default: true },
  { id: 'antigravity', connected: true, default: false },
];

describe('agent choice for new chats', () => {
  it('offers no choice when the broker exposes a single agent or an older broker omits agents', () => {
    expect(resolveSelectedAgent([], null)).toBeUndefined();
    expect(resolveSelectedAgent([both[0]], 'copilot')).toBeUndefined();
    const legacy = CapabilitiesResponseSchema.parse({
      profile: 'enterprise_safe',
      agent_provider: 'copilot',
      tracker_provider: 'none',
      agent_connected: true,
      features: { voice: true, trackers: false, enterprise_safe: true },
    });
    expect(legacy.agents).toEqual([]);
  });

  it('defaults to the broker default and keeps the user pick while it stays connected', () => {
    expect(resolveSelectedAgent(both, null)).toBe('copilot');
    expect(resolveSelectedAgent(both, 'antigravity')).toBe('antigravity');
  });

  it('falls back to a connected agent when the pick or the default is offline', () => {
    const personalOffline = [both[0], { ...both[1], connected: false }];
    expect(resolveSelectedAgent(personalOffline, 'antigravity')).toBe('copilot');
    const companyOffline = [{ ...both[0], connected: false }, both[1]];
    expect(resolveSelectedAgent(companyOffline, null)).toBe('antigravity');
  });
});
