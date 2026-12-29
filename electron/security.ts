/**
 * What the window is allowed to do. The page is ours and loads from disk, so
 * these are backstops: if something in it ever tried to reach the network,
 * open a window or ask for a permission, the answer here is no.
 */

import { app, session, type Session } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Must run before the app is ready. */
export function lockDownProcess(): void {
  app.enableSandbox();
  // No name ever resolves, so nothing in Chromium can look up a remote host.
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
  app.commandLine.appendSwitch('disable-background-networking');
  app.commandLine.appendSwitch('disable-component-update');
  app.commandLine.appendSwitch('disable-domain-reliability');
  app.commandLine.appendSwitch('no-pings');
  // Without this Windows still goes looking for a proxy on the local network.
  app.commandLine.appendSwitch('no-proxy-server');

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-redirect', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  });
}

/** True for a file URL inside `root`. */
export function isInside(root: string, url: string): boolean {
  try {
    if (!url.startsWith('file:')) return false;
    const relative = path.relative(root, fileURLToPath(url));
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

function lockDownSession(ses: Session, pageRoot: string): void {
  ses.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.setSpellCheckerEnabled(false);
  // Nothing in the page downloads. Exports go through the save dialog.
  ses.on('will-download', (event) => event.preventDefault());
  // Also stops Windows proxy auto-detection, which would ask the local network.
  void ses.setProxy({ mode: 'direct' });
  ses.webRequest.onBeforeRequest((details, done) => {
    const url = details.url;
    const allowed =
      isInside(pageRoot, url) ||
      url.startsWith('blob:') ||
      url.startsWith('data:') ||
      (!app.isPackaged && url.startsWith('devtools:'));
    done({ cancel: !allowed });
  });
}

export function lockDownDefaultSession(pageRoot: string): void {
  lockDownSession(session.defaultSession, pageRoot);
}
