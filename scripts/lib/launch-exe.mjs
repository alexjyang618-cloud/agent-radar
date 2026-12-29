// Starts a packaged Agent Radar .exe and drives it.
//
// Playwright's own Electron launcher cannot be used on the portable .exe: the
// file is a small unpacker that starts the real app as a child, and the output
// Playwright waits for never reaches it. So the .exe is started like any
// program, with two debugging ports on 127.0.0.1, and Playwright joins the
// window over one while the main process is reached over the other. The object
// returned has the same firstWindow / evaluate / close as Playwright's.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(check, timeout, what) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const getJson = (url) => fetch(url).then((r) => r.json(), () => null);

/** A connection to the main process, enough to run a function there. */
async function connectMain(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('no main process')), { once: true });
  });
  const pending = new Map();
  let nextId = 0;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    pending.get(message.id)?.resolve(message);
    pending.delete(message.id);
  });
  socket.addEventListener('close', () => {
    for (const { reject } of pending.values()) reject(new Error('the app closed'));
    pending.clear();
  });
  return {
    async evaluate(fn, arg) {
      const expression = `(${fn})(process.mainModule.require('electron'), ${JSON.stringify(arg) ?? 'undefined'})`;
      const id = ++nextId;
      const reply = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        const params = { expression, awaitPromise: true, returnByValue: true };
        socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params }));
      });
      const failure = reply.error ?? reply.result.exceptionDetails;
      if (failure) throw new Error(failure.exception?.description ?? failure.message ?? failure.text);
      return reply.result.result.value;
    },
    close: () => socket.close(),
  };
}

export async function launchExe({ exe, args = [], env = process.env, cwd, timeout = 60_000 }) {
  const [windowPort, mainPort] = [await freePort(), await freePort()];
  const startedAt = Date.now();
  const child = spawn(
    path.resolve(exe),
    [...args, `--remote-debugging-port=${windowPort}`, `--inspect=127.0.0.1:${mainPort}`],
    { env, cwd, stdio: 'ignore' },
  );
  const exited = new Promise((resolve) => child.once('exit', resolve));

  let browser;
  let main;
  try {
    const page = await until(
      async () => {
        if (child.exitCode !== null) throw new Error(`the .exe exited early with code ${child.exitCode}`);
        const targets = await getJson(`http://127.0.0.1:${windowPort}/json/list`);
        return targets?.some((t) => t.type === 'page' && t.url.startsWith('file:'));
      },
      timeout,
      'the window',
    ).then(async () => {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${windowPort}`);
      return browser.contexts()[0].pages()[0];
    });
    const [target] = await getJson(`http://127.0.0.1:${mainPort}/json/list`);
    main = await connectMain(target.webSocketDebuggerUrl);

    const facts = await main.evaluate(({ app }) => ({
      folder: process.execPath,
      pids: [process.pid, ...app.getAppMetrics().map((m) => m.pid)],
    }));

    return {
      startedAt,
      ports: [windowPort, mainPort],
      /** The unpacker and every process of the app itself. */
      pids: [...new Set([child.pid, ...facts.pids])],
      folder: path.dirname(facts.folder),
      firstWindow: async () => page,
      evaluate: main.evaluate,
      /** Closes the window as a user would. Resolves true if the .exe then ended by itself. */
      async close() {
        await main
          .evaluate(({ BrowserWindow }) => void setTimeout(() => BrowserWindow.getAllWindows()[0]?.close(), 50))
          .catch(() => undefined);
        main.close();
        await browser.close().catch(() => undefined);
        const ended = await Promise.race([exited.then(() => true), sleep(20_000).then(() => false)]);
        if (!ended) for (const pid of [...facts.pids, child.pid]) if (isRunning(pid)) process.kill(pid);
        return ended;
      },
    };
  } catch (error) {
    // Leave nothing running: the child tree is ours.
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    await Promise.race([exited, sleep(5000)]);
    throw error;
  }
}
