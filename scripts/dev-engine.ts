/**
 * Development only. Runs the engine inside the Vite dev server and exposes it
 * to a plain browser tab over 127.0.0.1, so the interface can be opened,
 * inspected and screenshotted without Electron. Never part of the packaged app.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';
import type { EngineMode } from '../src/core/events';
import { createEngine } from '../src/engine/create';

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
      if (body.length > 64 * 1024 * 1024) reject(new Error('too large'));
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

/**
 * Only the dev page itself may use the bridge. A browser sends `Origin` on
 * every cross-site request, so another site or another local port is refused.
 */
function fromOwnPage(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') return false;
  return origin === undefined || origin === `http://${req.headers.host ?? ''}`;
}

function refuse(res: ServerResponse): void {
  res.writeHead(403);
  res.end();
}

export function devEngine(): Plugin {
  return {
    name: 'agent-radar-dev-engine',
    apply: 'serve',
    async configureServer(server) {
      const mode: EngineMode = process.env.RADAR_MODE === 'live' ? 'live' : 'demo';
      const engine = createEngine({
        dataDir: path.resolve(server.config.root, 'tmp', 'dev-data'),
        appVersion: `${process.env.npm_package_version ?? '0.0.0'}-dev`,
        initialMode: mode,
      });
      await engine.start();
      server.httpServer?.once('close', () => void engine.stop());

      server.middlewares.use('/__radar/stream', (req: IncomingMessage, res: ServerResponse) => {
        if (!fromOwnPage(req)) return refuse(res);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
        });
        const off = engine.subscribe((message) => {
          res.write(`data: ${JSON.stringify(message)}\n\n`);
        });
        req.on('close', off);
      });

      server.middlewares.use('/__radar/call', async (req: IncomingMessage, res: ServerResponse) => {
        if (!fromOwnPage(req) || req.method !== 'POST') return refuse(res);
        try {
          const { method, args } = JSON.parse(await readBody(req)) as { method: string; args: unknown[] };
          let result: unknown;
          switch (method) {
            case 'setMode':
              await engine.setMode(args[0] === 'demo' ? 'demo' : 'live');
              break;
            case 'loadSince':
              if (typeof args[0] === 'number') await engine.loadSince(args[0]);
              break;
            case 'getPref':
              result = typeof args[0] === 'string' ? engine.getPref(args[0]) : undefined;
              break;
            case 'setPref':
              if (typeof args[0] === 'string') engine.setPref(args[0], args[1]);
              break;
            case 'precise.state':
              result = await engine.precise.state();
              break;
            // Installing hooks from a dev browser tab is deliberately not offered.
            default:
              break;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ result: result ?? null }));
        } catch {
          res.writeHead(400);
          res.end();
        }
      });
    },
  };
}
