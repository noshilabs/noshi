// crash-ui — a 3D model, shown: a still of it (a picture made once and kept), and the model itself, turning, that a
// drag turns. Both are drawn by lowpoly.js, the viewer a site can name too (demoscene/food/lowpoly.js): it reads a
// GLB's positions, normals and vertex colours, which is what a low-poly pack is made of. A model it can't read (one
// with textures only, say) shows what it is instead, and is never guessed at.

import { useEffect, useRef, useState } from 'react';
import { usePageFile } from '@ni/app/data';
import './demoscene/food/lowpoly.js';

/** What lowpoly.js makes of a GLB: kept as it gave it. */
type Mesh = object;
interface LowPolyApi {
  parse(bytes: ArrayBuffer): Mesh;
  view(canvas: HTMLCanvasElement, mesh: Mesh, opts?: { spin?: number; angle?: number; background?: string | null }): { stop(): void; set(mesh: Mesh): void };
  still(mesh: Mesh, size: number, opts?: { spin?: number; angle?: number; background?: string | null }): string;
}
const lowpoly = (): LowPolyApi | null => (globalThis as { LowPoly?: LowPolyApi }).LowPoly ?? null;

/** A file's bytes, from its base64. */
function bytesOf(base64: string): ArrayBuffer {
  const s = atob(base64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

/** Every model read so far, and every still made: by inscription id, for as long as the page is open. */
const meshes = new Map<string, Mesh | null>();
const stills = new Map<string, string | null>();

function meshOf(id: string, base64: string): Mesh | null {
  if (!meshes.has(id)) {
    let mesh: Mesh | null = null;
    try {
      mesh = lowpoly()?.parse(bytesOf(base64)) ?? null;
    } catch {
      mesh = null;
    }
    meshes.set(id, mesh);
  }
  return meshes.get(id) ?? null;
}

/** A model's still, three-quarters on, on nothing: made once, when its file has come. Until then, an empty plate. */
export function ModelStill({ id, size = 320, className }: { id: string; size?: number; className?: string }) {
  const got = usePageFile(id).data;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!got || stills.has(id)) return undefined;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      if (cancelled || stills.has(id)) return;
      const mesh = meshOf(id, got.base64);
      let picture: string | null = null;
      try {
        picture = mesh ? lowpoly()?.still(mesh, size, { background: null }) ?? null : null;
      } catch {
        picture = null;
      }
      stills.set(id, picture);
      redraw((n) => n + 1);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [got, id, size]);
  const picture = stills.get(id);
  return (
    <span className={`cr-model ${picture ? 'is-in' : ''} ${className ?? ''}`}>
      {picture ? <img src={picture} alt="" decoding="async" /> : picture === null ? <span className="cr-model__none">3D model</span> : null}
    </span>
  );
}

/** The model itself, turning slowly; a drag turns it. */
export function ModelStage({ id, base64, className }: { id: string; base64: string; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    const node = canvas.current;
    const mesh = meshOf(id, base64);
    const api = lowpoly();
    if (!node || !mesh || !api) {
      setUnread(true);
      return undefined;
    }
    setUnread(false);
    const view = api.view(node, mesh, { spin: 0.3, background: null });
    return () => view.stop();
  }, [id, base64]);
  return unread
    ? <p className="cr-dim">A 3D model noshi can't draw: it reads models made of coloured faces, and this one is made otherwise.</p>
    : <canvas ref={canvas} className={`cr-model__stage ${className ?? ''}`} aria-label="The model, turning. Drag to turn it." />;
}
