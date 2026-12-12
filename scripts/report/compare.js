const VISIBLE_COLOR_DIFFERENCE = 24;
const SUBPIXEL_SHIFT = 1;

async function decodedPng(png) {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  return image;
}

function closeNearby(from, to, x, y) {
  const i = (y * from.width + x) * 4;
  for (let dy = -SUBPIXEL_SHIFT; dy <= SUBPIXEL_SHIFT; dy += 1) {
    for (let dx = -SUBPIXEL_SHIFT; dx <= SUBPIXEL_SHIFT; dx += 1) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || ny < 0 || nx >= to.width || ny >= to.height) continue;
      const j = (ny * to.width + nx) * 4;
      if ([0, 1, 2].every((c) => Math.abs(from.data[i + c] - to.data[j + c]) <= VISIBLE_COLOR_DIFFERENCE)) return true;
    }
  }
  return false;
}

async function compareShots(beforePng, afterPng) {
  const [before, after] = await Promise.all([decodedPng(beforePng), decodedPng(afterPng)]);
  const width = Math.max(before.width, after.width);
  const height = Math.max(before.height, after.height);
  const pixels = (image) => {
    const g = new OffscreenCanvas(width, height).getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, width, height);
    g.drawImage(image, 0, 0);
    return g.getImageData(0, 0, width, height);
  };
  const [a, b] = [pixels(before), pixels(after)];
  const mask = new ImageData(width, height);
  let changed = 0;
  for (let i = 0; i < mask.data.length; i += 4) {
    const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)];
    const gray = (b.data[i] + b.data[i + 1] + b.data[i + 2]) / 3;
    if (!closeNearby(a, b, x, y) || !closeNearby(b, a, x, y)) {
      changed += 1;
      const light = gray / 255;
      mask.data.set([235, 40 + 120 * light, 80 + 120 * light, 255], i);
    } else {
      const faded = 255 - (255 - gray) * 0.22;
      mask.data.set([faded, faded, faded, 255], i);
    }
  }
  return { mask, changed };
}
