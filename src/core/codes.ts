/**
 * Three-letter airport codes.
 *
 * Derived from the name so a project keeps its code across launches, with
 * collisions resolved in the order airports are first seen.
 */

import type { AirportKind } from './world';

const VOWELS = /[AEIOU]/g;

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
}

/** Candidate codes for a name, best first. */
export function codeCandidates(name: string): string[] {
  const w = words(name);
  const out: string[] = [];
  const push = (s: string) => {
    const code = s.replace(/[^A-Z]/g, '').slice(0, 3);
    if (code.length === 3 && !out.includes(code)) out.push(code);
  };
  if (w.length === 0) return out;

  const joined = w.join('');
  const first = w[0]!;
  const consonants = (s: string) => s.charAt(0) + s.slice(1).replace(VOWELS, '');

  if (w.length >= 3) push(w[0]!.charAt(0) + w[1]!.charAt(0) + w[2]!.charAt(0));
  if (w.length === 2) {
    // "agent-radar" -> AGR, then ARD, then ARA
    push(first.slice(0, 2) + w[1]!.charAt(0));
    push(first.charAt(0) + consonants(w[1]!).slice(0, 2));
    push(first.charAt(0) + w[1]!.slice(0, 2));
  }
  push(consonants(joined));
  push(joined);
  // Every in-order triple that starts with the first letter, as a last resort.
  for (let i = 1; i < joined.length && out.length < 40; i++) {
    for (let j = i + 1; j < joined.length && out.length < 40; j++) {
      push(joined.charAt(0) + joined.charAt(i) + joined.charAt(j));
    }
  }
  return out;
}

const FIXED: Partial<Record<AirportKind, string>> = { web: 'WEB', disk: 'DSK' };

export function assignCode(name: string, kind: AirportKind, taken: ReadonlySet<string>): string {
  const fixed = FIXED[kind];
  if (fixed && !taken.has(fixed)) return fixed;
  for (const c of codeCandidates(name)) if (!taken.has(c)) return c;
  // Name too short or everything taken: pad and walk the alphabet.
  const base = (words(name).join('').replace(/[^A-Z]/g, '') + 'XXX').slice(0, 2);
  for (let i = 0; i < 26; i++) {
    const c = base + String.fromCharCode(65 + i);
    if (!taken.has(c)) return c;
  }
  for (let i = 0; i < 26 * 26 * 26; i++) {
    const c =
      String.fromCharCode(65 + (Math.floor(i / 676) % 26)) +
      String.fromCharCode(65 + (Math.floor(i / 26) % 26)) +
      String.fromCharCode(65 + (i % 26));
    if (!taken.has(c)) return c;
  }
  return 'ZZZ';
}
