// Draws the raster icons and the splash image from the SVG sources in build/.
//
//   npm run icons
//
// Runs inside Electron so it needs no image library. The page it uses has no
// window on screen and loads nothing from the network.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const build = path.join(root, 'build');

// Small sizes have their own drawings: fewer parts, on whole pixels.
const SIZES = [
  [16, 'icon-16.svg'],
  [24, 'icon-24.svg'],
  [32, 'icon-32.svg'],
  [48, 'icon-48.svg'],
  [64, 'icon-48.svg'],
  [128, 'icon.svg'],
  [256, 'icon.svg'],
];
const SPLASH = { width: 480, height: 270 };

const font = (file) =>
  `data:font/woff2;base64,${fs.readFileSync(path.join(root, 'src/ui/design/fonts', file)).toString('base64')}`;

/** Draws an SVG at a size and returns its PNG file and raw RGBA pixels. */
async function render(page, svg, width, height) {
  const result = await page.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = ${width};
    canvas.height = ${height};
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0, ${width}, ${height});
    const pixels = g.getImageData(0, 0, ${width}, ${height}).data;
    let raw = '';
    for (let i = 0; i < pixels.length; i += 32768) raw += String.fromCharCode(...pixels.subarray(i, i + 32768));
    return { png: canvas.toDataURL('image/png').split(',')[1], raw: btoa(raw) };
  })()`);
  return { width, height, png: Buffer.from(result.png, 'base64'), rgba: Buffer.from(result.raw, 'base64') };
}

/** Bottom-up BGR(A) rows, the way every Windows bitmap is stored. */
function bitmapRows({ width, height, rgba }, bytesPerPixel) {
  const stride = Math.ceil((width * bytesPerPixel) / 4) * 4;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = ((height - 1 - y) * width + x) * 4;
      const to = y * stride + x * bytesPerPixel;
      rows[to] = rgba[from + 2];
      rows[to + 1] = rgba[from + 1];
      rows[to + 2] = rgba[from];
      if (bytesPerPixel === 4) rows[to + 3] = rgba[from + 3];
    }
  }
  return rows;
}

function bitmapHeader(width, height, bits, imageSize) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(width, 4);
  header.writeInt32LE(height, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(bits, 14);
  header.writeUInt32LE(imageSize, 20);
  return header;
}

/** One icon image. PNG at 256, plain bitmap below it, which every reader accepts. */
function icoImage(image) {
  if (image.width >= 256) return image.png;
  const rows = bitmapRows(image, 4);
  const mask = Buffer.alloc(Math.ceil(image.width / 32) * 4 * image.height);
  // The height counts the picture and its transparency mask.
  return Buffer.concat([bitmapHeader(image.width, image.height * 2, 32, rows.length + mask.length), rows, mask]);
}

function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  const bodies = images.map((image, i) => {
    const body = icoImage(image);
    const at = 6 + 16 * i;
    head[at] = image.width % 256;
    head[at + 1] = image.height % 256;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(body.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += body.length;
    return body;
  });
  return Buffer.concat([head, ...bodies]);
}

function bmp(image) {
  const rows = bitmapRows(image, 3);
  const head = Buffer.alloc(14);
  head.write('BM');
  head.writeUInt32LE(54 + rows.length, 2);
  head.writeUInt32LE(54, 10);
  return Buffer.concat([head, bitmapHeader(image.width, image.height, 24, rows.length), rows]);
}

app.setPath('userData', path.join(root, 'tmp', 'icons-data'));
app.whenReady().then(async () => {
  const page = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await page.loadURL('data:text/html,<meta charset=utf-8>');
  const read = (name) => fs.readFileSync(path.join(build, name), 'utf8');

  const images = [];
  for (const [size, source] of SIZES) images.push(await render(page, read(source), size, size));
  fs.writeFileSync(path.join(build, 'icon.ico'), ico(images));
  fs.writeFileSync(path.join(build, 'icon.png'), (await render(page, read('icon.svg'), 1024, 1024)).png);
  fs.copyFileSync(path.join(build, 'icon.svg'), path.join(root, 'assets', 'icon.svg'));

  const splash = read('splash.svg').replace('FONT_BOLD', font('b612-latin-700-normal.woff2'));
  fs.writeFileSync(path.join(build, 'splash.bmp'), bmp(await render(page, splash, SPLASH.width, SPLASH.height)));

  // Every size side by side at its real size and enlarged, to judge by eye.
  const out = path.join(root, 'tmp', 'icons');
  fs.mkdirSync(out, { recursive: true });
  for (const image of images) fs.writeFileSync(path.join(out, `${image.width}.png`), image.png);
  let x = 16;
  let sheet = '';
  for (const image of images) {
    const href = `data:image/png;base64,${image.png.toString('base64')}`;
    const scale = image.width <= 48 ? Math.floor(256 / image.width) : 1;
    sheet += `<image href="${href}" x="${x}" y="16" width="${image.width}" height="${image.width}"/>`;
    sheet += `<image href="${href}" x="${x}" y="288" width="${image.width * scale}" height="${image.width * scale}" style="image-rendering:pixelated"/>`;
    x += Math.max(image.width * scale, image.width) + 16;
  }
  const wrap = `<svg xmlns="http://www.w3.org/2000/svg" width="${x}" height="560"><rect width="100%" height="100%" fill="#303030"/>${sheet}</svg>`;
  fs.writeFileSync(path.join(out, 'sheet.png'), (await render(page, wrap, x, 560)).png);
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
