// Removes Electron's own welcome app, which would otherwise ship unused.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async ({ appOutDir }) => {
  fs.rmSync(path.join(appOutDir, 'resources', 'default_app.asar'), { force: true });
};
