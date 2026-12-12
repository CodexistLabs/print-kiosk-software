// Print filters. The same sharp pipeline renders the on-screen preview and the final print,
// so what the client sees is what gets printed.

// 3x3 colour matrices for sharp.recomb (rows are output R, G, B).
const SEPIA = [
  [0.393, 0.769, 0.189],
  [0.349, 0.686, 0.168],
  [0.272, 0.534, 0.131],
];
const WARM = [
  [1.08, 0.02, 0],
  [0, 1.0, 0],
  [0, 0, 0.88],
];
const COOL = [
  [0.9, 0, 0],
  [0, 1.0, 0.02],
  [0, 0.02, 1.1],
];

export const FILTERS = Object.freeze([
  { code: 'none', name: 'Original' },
  { code: 'bw', name: 'Black and white' },
  { code: 'sepia', name: 'Sepia' },
  { code: 'warm', name: 'Warm' },
  { code: 'cool', name: 'Cool' },
  { code: 'vivid', name: 'Vivid' },
]);

const CODES = new Set(FILTERS.map((f) => f.code));

export function isFilter(code) {
  return typeof code === 'string' && CODES.has(code);
}

// Applies a filter to a sharp pipeline and returns it. Unknown codes throw.
export function applyFilter(pipeline, code) {
  switch (code) {
    case 'none':
      return pipeline;
    case 'bw':
      return pipeline.grayscale().toColourspace('srgb');
    case 'sepia':
      return pipeline.recomb(SEPIA);
    case 'warm':
      return pipeline.recomb(WARM).modulate({ saturation: 1.05 });
    case 'cool':
      return pipeline.recomb(COOL);
    case 'vivid':
      return pipeline.modulate({ saturation: 1.35 }).linear(1.06, -6);
    default:
      throw new Error(`Unknown filter: ${code}`);
  }
}
