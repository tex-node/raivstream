/**
 * Short cuts (FILM-4): which seconds of a film go into a 15, 30 or 60 second version.
 *
 * Every scene gives a moment, in film order, and the closing scene keeps its message. Pure rules with no server imports,
 * so the page uses the same ones to say which lengths fit.
 */

export const SHORT_CUT_LENGTHS = [15, 30, 60] as const;
/** The card at the end of every output. It counts towards the length, so a 15-second cut is 15 seconds. */
export const CARD_SECONDS = 2;
/** Shorter than this, a viewer cannot take a scene in. */
export const MIN_MOMENT = 1;
/** What a scene gets before the closing scene is allowed to run in full. */
const GOOD_MOMENT = 1.5;
/** The least the closing scene keeps, unless the scene itself is shorter. */
export const MIN_CLOSING = 3;
/** A breath after the closing line, so its last word is not cut off. */
const AFTER_CLOSING_LINE = 0.3;
const FPS = 30;

export interface ShortCutScene {
  /** Measured length of the clip. Null for a still picture, which can be shown for any length. */
  clipSeconds: number | null;
  /** Measured length of the closing scene's spoken line. Only read on the last scene. */
  lineSeconds?: number | null;
}

/** One piece of the short cut. Lengths are whole frames, so nothing drifts when the pieces are joined. */
export interface Moment {
  start: number;
  frames: number;
}

export class ShortCutError extends Error {}

/** The most scenes a length has room for. */
export const maxScenesFor = (seconds: number) => 1 + Math.max(0, Math.floor((seconds - CARD_SECONDS - MIN_CLOSING) / MIN_MOMENT));

/** Why a length cannot be used for this film, or null when it can. */
export function shortCutProblem(sceneCount: number, seconds: number): string | null {
  const most = maxScenesFor(seconds);
  return sceneCount > most
    ? `A ${seconds}-second cut has room for ${most} scenes and this film has ${sceneCount}. Choose a longer cut.`
    : null;
}

export function planShortCut(scenes: ShortCutScene[], seconds: number): Moment[] {
  if (scenes.length === 0) throw new ShortCutError('This film has no scenes to cut.');
  const problem = shortCutProblem(scenes.length, seconds);
  if (problem) throw new ShortCutError(problem);

  const budget = seconds - CARD_SECONDS;
  const others = scenes.slice(0, -1);
  const closing = scenes.at(-1)!;
  const shortest = others.reduce((sum, scene) => sum + Math.min(MIN_MOMENT, scene.clipSeconds ?? MIN_MOMENT), 0);

  let closingSeconds: number;
  let closingStart = 0;
  if (closing.lineSeconds) {
    // A spoken line plays in full or not at all: half a sentence is not a message.
    closingSeconds = closing.lineSeconds + AFTER_CLOSING_LINE;
    if (closingSeconds > budget - shortest) {
      throw new ShortCutError(`The closing line takes ${Math.ceil(closing.lineSeconds)} seconds, which leaves no room for every scene in a ${seconds}-second cut. Choose a longer cut.`);
    }
  } else {
    // In full when the other scenes still get a good moment. Otherwise its end, where the message is.
    const room = Math.max(MIN_CLOSING, budget - others.length * GOOD_MOMENT);
    closingSeconds = Math.min(closing.clipSeconds ?? MIN_CLOSING, room);
    closingStart = Math.max(0, (closing.clipSeconds ?? 0) - closingSeconds);
  }

  const shares = shareOut(budget - closingSeconds, others.map((scene) => scene.clipSeconds ?? Infinity));
  const moments = others.map((scene, index) => {
    const length = shares[index]!;
    // The opening keeps its first second, which is the hook. Other clips give their middle: AI clips often settle at the
    // start and drift at the end.
    const start = index === 0 || scene.clipSeconds === null ? 0 : (scene.clipSeconds - length) / 2;
    return { start, frames: toFrames(length) };
  });
  return [...moments, { start: closingStart, frames: toFrames(closingSeconds) }];
}

/** Rounded down so the pieces never add up to more than was asked for. The small amount absorbs floating-point error. */
const toFrames = (length: number) => Math.max(1, Math.floor(length * FPS + 1e-6));

/** Equal shares. What a short clip cannot use goes to the others. */
function shareOut(total: number, limits: number[]): number[] {
  const shares = limits.map(() => 0);
  let left = total;
  let open = limits.map((_, index) => index);
  while (open.length > 0) {
    const each = left / open.length;
    const full = open.filter((index) => limits[index]! <= each);
    if (full.length === 0) {
      for (const index of open) shares[index] = each;
      break;
    }
    for (const index of full) {
      shares[index] = limits[index]!;
      left -= limits[index]!;
    }
    open = open.filter((index) => !full.includes(index));
  }
  return shares;
}
