/** Keep the ordinary feed at the same position when a leading reveal is added,
 * resized or removed. A different campus always starts tucked away. */
export function adjustedRevealOffset(offset: number, previousHeight: number, nextHeight: number, sameContent: boolean): number {
  if (sameContent && previousHeight > 0 && offset < previousHeight) {
    return Math.max(0, offset / previousHeight * nextHeight);
  }
  return Math.max(0, offset - previousHeight) + nextHeight;
}

export function revealIsVisible(offset: number, height: number): boolean {
  return height > 0 && offset < height - 16;
}
