// The drawing tools offered in the toolbar. Each tool has its own look, and its
// thickness is built in, so there is no separate size control to fiddle with.
// More tools are added here as they get built.
export const TOOLS = [
  { id: 'pencil', name: 'Pencil', size: 3 }, // thin, grainy, translucent
  { id: 'brush', name: 'Brush', size: 28 }, // wide, soft, very light: for shading
  { id: 'pen', name: 'Pen', size: 4 }, // clean, solid, even line
  { id: 'sharpie', name: 'Sharpie', size: 12 }, // bold, fully opaque, round
];

export const DEFAULT_TOOL_ID = 'pen';

// Looks a tool up by id; unknown ids (say, from an older save) get the default.
export function toolById(id) {
  return TOOLS.find((t) => t.id === id) || TOOLS.find((t) => t.id === DEFAULT_TOOL_ID);
}
