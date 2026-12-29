/**
 * Turns one Claude Code hook payload into RadarEvents.
 *
 * A hook payload can carry the user's prompt and tool input. This function
 * reads a handful of named fields and nothing else; the payload is never
 * stored, logged or passed on.
 */

import type { FaultType, HoldReason, ProjectRef, RadarEvent } from '../../core/events';

/** Supplied by the Claude Code adapter, so hook events land on the same flights. */
export interface Identity {
  flightKey(sessionId: string, agentId?: string): string;
  projectFromCwd(cwd: string): ProjectRef;
}

const FAULTS: Record<string, FaultType> = {
  rate_limit: 'rate_limit',
  server_error: 'server',
  authentication_failed: 'auth',
  oauth_org_not_allowed: 'auth',
  account_on_hold: 'auth',
  cloud_credential_error: 'auth',
};

const NOTIFICATION_HOLDS: Record<string, HoldReason> = {
  permission_prompt: 'permission',
  elicitation_dialog: 'input',
  elicitation_url_dialog: 'input',
  agent_needs_input: 'input',
};

const NOTIFICATION_RESUMES = new Set(['elicitation_complete', 'elicitation_response']);

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length < 512 ? value : undefined;
}

function modelId(value: unknown): string | undefined {
  if (typeof value === 'string') return str(value);
  if (value && typeof value === 'object') return str((value as { id?: unknown }).id);
  return undefined;
}

export function translateHook(payload: unknown, now: number, identity: Identity): RadarEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const p = payload as Record<string, unknown>;
  const sessionId = str(p.session_id);
  const cwd = str(p.cwd);
  const name = str(p.hook_event_name);
  if (!sessionId || !cwd || !name) return [];

  const agentId = str(p.agent_id);
  const mainKey = identity.flightKey(sessionId);
  const flight = identity.flightKey(sessionId, agentId);
  const project = identity.projectFromCwd(cwd);
  const base = { t: now, source: 'claude-code' as const };
  const out: RadarEvent[] = [];

  // Open first, so a hook that beats the session file to us is not dropped.
  out.push({ ...base, flight: mainKey, kind: 'open', project, model: agentId ? undefined : modelId(p.model) });
  if (agentId) {
    out.push({ ...base, flight, kind: 'open', project, parent: mainKey, agentType: str(p.agent_type), model: modelId(p.model) });
  }

  const size = (p.context_window as { context_window_size?: unknown } | undefined)?.context_window_size;
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
    out.push({ ...base, flight, kind: 'window', window: size });
  }

  switch (name) {
    case 'PermissionRequest': {
      const tool = str(p.tool_name);
      const reason: HoldReason = tool === 'AskUserQuestion' ? 'question' : tool === 'ExitPlanMode' ? 'plan' : 'permission';
      out.push({ ...base, flight, kind: 'hold', reason, certainty: 'observed' });
      break;
    }
    case 'Notification': {
      const type = str(p.notification_type) ?? '';
      const reason = NOTIFICATION_HOLDS[type];
      if (reason) out.push({ ...base, flight, kind: 'hold', reason, certainty: 'observed' });
      else if (NOTIFICATION_RESUMES.has(type)) out.push({ ...base, flight, kind: 'resume' });
      break;
    }
    case 'Elicitation':
      out.push({ ...base, flight, kind: 'hold', reason: 'input', certainty: 'observed' });
      break;
    case 'ElicitationResult':
      out.push({ ...base, flight, kind: 'resume' });
      break;
    case 'StopFailure': {
      const fault = FAULTS[str(p.error) ?? ''] ?? 'other';
      out.push({ ...base, flight, kind: 'land', outcome: 'error', fault });
      break;
    }
    case 'SessionEnd':
      out.push({ ...base, flight, kind: 'close' });
      break;
    default:
      // UserPromptSubmit and anything unknown: the open and window above are all we take.
      break;
  }
  return out;
}
