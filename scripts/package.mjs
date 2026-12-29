// Builds the single portable .exe into release/. Run through `npm run package`.
//
// Needs no admin rights and installs nothing. Everything electron-builder
// downloads goes into tmp/cache inside this checkout, not the user's profile.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const cache = path.join(root, 'tmp', 'cache');
const env = {
  ...process.env,
  electron_config_cache: path.join(cache, 'electron'),
  ELECTRON_BUILDER_CACHE: path.join(cache, 'builder'),
  // There is no certificate. Never go looking for one on this machine.
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
};

function run(...args) {
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

fs.rmSync(path.join(root, 'release'), { recursive: true, force: true });
// `npm ci` does not fetch Electron itself. This does, once.
run('node_modules/electron/install.js');
run('node_modules/electron-builder/cli.js', '--win', 'portable', '--x64', '--publish', 'never');
// A debug listing with this machine's paths in it. Nobody needs it.
fs.rmSync(path.join(root, 'release', 'builder-debug.yml'), { force: true });

for (const name of fs.readdirSync(path.join(root, 'release')).filter((n) => n.endsWith('.exe'))) {
  const size = fs.statSync(path.join(root, 'release', name)).size;
  console.log(`\nrelease/${name}  ${(size / 1024 / 1024).toFixed(1)} MB`);
}
