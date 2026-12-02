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

const PASS_SHARES = [1, 0.8, 0.6, 0.4, 0.22]; // each pass's width, as a share of the brush size
const PASS_ALPHA = 0.4; // five of these stack to a nearly solid core (92%)

// The passes for a brush of the given width: [{ width, alpha }], widest first.
export function brushPasses(size) {
  return PASS_SHARES.map((share) => ({ width: size * share, alpha: PASS_ALPHA }));
}
