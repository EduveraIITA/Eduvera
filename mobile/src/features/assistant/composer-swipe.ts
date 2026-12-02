type Direction = 'left' | 'right' | 'up' | 'down';

export function assistantComposerSwipeDirection(dx: number, dy: number, minimum: number): Direction | undefined {
  const horizontal = Math.abs(dx), vertical = Math.abs(dy);
  if (horizontal >= minimum && horizontal > vertical * 1.4) return dx < 0 ? 'left' : 'right';
  if (vertical >= minimum && vertical > horizontal * 1.4) return dy < 0 ? 'up' : 'down';
}

export function assistantComposerAdjacentMode<T>(options: readonly T[], current: T | undefined, direction: 'left' | 'right'): T | undefined {
  if (options.length < 2 || current === undefined) return;
  const index = options.indexOf(current);
  if (index < 0) return;
  return options[(index + (direction === 'left' ? 1 : -1) + options.length) % options.length];
}
