// crash-ui — the types of lowpoly.js, the small viewer for low-poly models; importing it (import './lowpoly.js')
// runs it once and sets globalThis.LowPoly.

interface LowPolyMesh { data: Float32Array; count: number; min: number[]; max: number[] }
interface LowPolyOptions { spin?: number; angle?: number; background?: string | null }
interface LowPolyView { stop(): void; set(mesh: LowPolyMesh): void }

declare var LowPoly: {
  parse(bytes: ArrayBuffer | Uint8Array): LowPolyMesh;
  view(canvas: HTMLCanvasElement, mesh: LowPolyMesh, opts?: LowPolyOptions): LowPolyView;
  still(mesh: LowPolyMesh, size?: number, opts?: LowPolyOptions): string;
};
