// Room under a text of an answer, in points, so its last line is never lost.
//
// The layout engine (Yoga) places a text's box on the pixel grid and takes
// its height as the box's lower edge less its upper edge, each kept as a
// single precision number counted from the top of the whole chat. Where a
// screen has three pixels a point, an edge a third of a point down (a code
// block's or a table's hairline border above it is enough) has no exact such
// number. Above and below a power of two (1024, 2048, 4096 points down a
// long chat) the two edges are rounded by different steps, so a box across
// one of those lines can come out 0.0002 of a point lower than its text was
// measured. iOS then finds no room for the last line and leaves it out, and
// the line before it runs to the edge unwrapped: "... simple device riv",
// with an empty line where "river bridge." was.
//
// A box that is not a whole number of pixels high is rounded up to the next
// pixel. This much padding under the text, less than a pixel on every
// screen, makes each box that, so there is always more room than the error
// can take. The text itself does not move.
export const AI_TEXT_ROOM = 0.1
