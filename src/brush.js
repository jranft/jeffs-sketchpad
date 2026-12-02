// The brush is a light shading tool: a wide, soft-edged stroke laid down at
// only 10% opacity (about 90% transparent), so you build up tone by going over
// an area again and again. Pure geometry, no DOM, so it can be unit-tested.
//
// How a stroke is made: the whole path is stroked several times on a scratch
// layer, from the full brush width down to a narrow core, each pass partly
// transparent. That gives a nearly solid core that fades out toward the edges.
// The finished scratch layer is then placed on the picture at BRUSH_OPACITY.
// (Doing it in two steps keeps one stroke an even tone, with no dark beads at
// the joints, and keeps the very faint 10% accurate.)

export const BRUSH_OPACITY = 0.1;

// Twelve thin rings from the full width down to a narrow core, so the soft edge
// stays smooth even zoomed in close (fewer passes show up as visible bands).
const PASS_COUNT = 12;
const PASS_SHARES = Array.from({ length: PASS_COUNT }, (_, i) => 1 - (i * 0.85) / (PASS_COUNT - 1)); // 1 down to 0.15
const PASS_ALPHA = 0.22; // twelve of these stack to a nearly solid core (95%)

// The passes for a brush of the given width: [{ width, alpha }], widest first.
export function brushPasses(size) {
  return PASS_SHARES.map((share) => ({ width: size * share, alpha: PASS_ALPHA }));
}
