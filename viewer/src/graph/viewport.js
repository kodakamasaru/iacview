const visibleWidth = (vp) => vp.width - (vp.occludedRight ?? 0);

export function fitViewport(bb, vp) {
  const w = Math.max(bb.x2 - bb.x1, 1);
  const h = Math.max(bb.y2 - bb.y1, 1);
  const fit = Math.min((visibleWidth(vp) - vp.padding * 2) / w, (vp.height - vp.padding * 2) / h);
  const zoom = Math.min(vp.maxZoom, Math.max(vp.minZoom, fit));
  return { zoom, pan: centerViewport({ x: (bb.x1 + bb.x2) / 2, y: (bb.y1 + bb.y2) / 2 }, zoom, vp) };
}

export function centerViewport(point, zoom, vp) {
  return { x: visibleWidth(vp) / 2 - point.x * zoom, y: vp.height / 2 - point.y * zoom };
}
