/**
 * Identity conditioning for the creative pipeline (build step 2 + 3).
 *
 * The read (PR #281) established why no creative output ever cleared the identity
 * floor: stills were text-to-image only, with no references and no identity block, so
 * a character could not survive from one scene to the next. The critic was measuring
 * an absence the pipeline guaranteed.
 *
 * DESIGN DECISION — which store is authoritative: the **story store**
 * (`CharacterReferenceAsset`). The creative pipeline becomes another consumer of the
 * identity system the story pipeline already uses, exactly as it already consumes
 * `StoryCharacterMemory` for bible text. A creative-specific identity store would be a
 * second system to approve, migrate and keep consistent; nothing in the creative
 * project type needs a character that cannot be a story character, so the smaller
 * build is also the correct one.
 */
import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@raivstream/database';
import { composeIdentityBlock } from '../../story/characterIdentity';

/** Max references the provider contract accepts. */
export const MAX_REFERENCES = 4;

export interface CreativeCharacterRef {
  name: string;
  visualDescription?: string | null;
  lockedIdentityBlock?: string | null;
}

/**
 * Compose the identity block for a scene's characters.
 *
 * Mirrors the story path: a locked block wins over a composed description. Positional
 * binding is stated explicitly ("reference 1 is <name>") because the provider has no
 * notion of who is who — without it, four references are just four images.
 */
export function composeCreativeIdentityBlock(characters: CreativeCharacterRef[]): string {
  const named = characters.filter((character) => character.name?.trim()).slice(0, MAX_REFERENCES);
  if (named.length === 0) return '';

  const blocks = named.map((character, index) => {
    const identity =
      character.lockedIdentityBlock?.trim() ||
      composeIdentityBlock({
        name: character.name,
        visualDescription: character.visualDescription ?? undefined,
      } as never);
    // Positional binding: this is what lets the model associate image N with a name.
    return `[reference ${index + 1}: ${character.name}] ${identity}`;
  });

  return blocks.join('\n');
}

/** Append the identity block to a scene prompt, without duplicating it. */
export function withIdentityBlock(prompt: string, identityBlock: string): string {
  if (!identityBlock) return prompt;
  if (prompt.includes(identityBlock)) return prompt;
  return `${prompt}\n\nCHARACTER IDENTITY (must be preserved exactly):\n${identityBlock}`;
}

/**
 * The references that belong to one account.
 *
 * Ownership comes from the project behind each row, because neither create path fills the row's own
 * `userId`; rows that were backfilled with one match on it. An empty id throws: Prisma drops an
 * undefined condition, which would widen the filter instead of narrowing it.
 */
export async function ownedReferences(prisma: PrismaClient, userId: string): Promise<Prisma.CharacterReferenceAssetWhereInput> {
  if (!userId) throw new Error('REFERENCE_OWNER_REQUIRED');
  const projects = await prisma.creativeProject.findMany({ where: { userId }, select: { id: true } });
  return {
    OR: [
      { userId },
      { character: { project: { userId } } },
      { projectId: { in: projects.map((project) => project.id) } },
    ],
  };
}

/** The named characters, once each. Production follows at most four pictures, so only those need one. */
export function castOf(characters: CreativeCharacterRef[]): { pictured: CreativeCharacterRef[]; wordsOnly: CreativeCharacterRef[] } {
  const byName = new Map<string, CreativeCharacterRef>();
  for (const character of characters) {
    const name = typeof character?.name === 'string' ? character.name.trim() : '';
    if (name && !byName.has(name)) byName.set(name, { ...character, name });
  }
  const cast = [...byName.values()];
  return { pictured: cast.slice(0, MAX_REFERENCES), wordsOnly: cast.slice(MAX_REFERENCES) };
}

export interface FoundReference {
  id: string;
  /** May be a private reference. Generators open it; anything shown on screen must open it first. */
  url: string;
  projectId: string;
  approved: boolean;
  castMemberId: string | null;
}

/** People drawn for the cast library belong to no film. They are kept under this stand-in project id. */
export const libraryScope = (userId: string): string =>
  `cast-library-${createHash('sha256').update(userId).digest('hex').slice(0, 24)}`;

/**
 * The one picture to use for each name, from the owner's own stories and films.
 *
 * Order: approved in this film, approved elsewhere, then the newest unapproved one. The Cast step shows
 * this same choice, so what a creator approves is what production follows.
 *
 * Someone cast from the library counts only in the project they were cast in: a shared name must never
 * put a real person's face, or a stranger's, into another film.
 *
 * A creative project cannot own a StoryCharacterMemory, so its rows carry only `characterName` and their
 * own `approvedAt`; a story's approval is recorded on the character. Both are matched.
 */
export async function findReferences(
  prisma: PrismaClient,
  input: { userId: string; projectId?: string; names: string[] },
): Promise<Map<string, FoundReference>> {
  const owned = await ownedReferences(prisma, input.userId);
  const rows = await prisma.characterReferenceAsset.findMany({
    where: {
      assetUrl: { not: null },
      status: 'READY',
      projectId: { not: libraryScope(input.userId) },
      AND: [
        owned,
        { OR: [{ castMemberId: null }, ...(input.projectId ? [{ projectId: input.projectId }] : [])] },
        { OR: [{ character: { name: { in: input.names } } }, { characterName: { in: input.names } }] },
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      assetUrl: true,
      projectId: true,
      characterName: true,
      approvedAt: true,
      castMemberId: true,
      character: { select: { name: true, approvedReferenceAssetId: true } },
    },
  });

  const best = new Map<string, { rank: number; reference: FoundReference }>();
  for (const row of rows) {
    const name = row.character?.name ?? row.characterName;
    if (!name || !row.assetUrl) continue;
    const approved = row.character ? row.character.approvedReferenceAssetId === row.id : Boolean(row.approvedAt);
    const rank = (approved ? 0 : 2) + (row.projectId === input.projectId ? 0 : 1);
    const current = best.get(name);
    // Rows are newest first, so an equal rank keeps the newer picture.
    if (!current || rank < current.rank) {
      best.set(name, { rank, reference: { id: row.id, url: row.assetUrl, projectId: row.projectId, approved, castMemberId: row.castMemberId ?? null } });
    }
  }
  return new Map([...best].map(([name, entry]) => [name, entry.reference]));
}

/**
 * Reference images for a scene's characters, one each and in the characters' order.
 *
 * Fails open: no picture means an empty list, which routes the still to text-to-image. A scene with no
 * character must still generate.
 */
export async function resolveCreativeReferences(
  prisma: PrismaClient,
  userId: string,
  characters: CreativeCharacterRef[],
  projectId?: string,
): Promise<string[]> {
  const names = castOf(characters).pictured.map((character) => character.name);
  if (names.length === 0) return [];
  const found = await findReferences(prisma, { userId, projectId, names });
  return names.flatMap((name) => found.get(name)?.url ?? []);
}

/**
 * The blocking gate.
 *
 * Fail-open is right for UNKNOWN (the quarantine predicate surfaces unscored assets); it is
 * wrong for KNOWN-UNAPPROVED. A production that silently conditions on nothing is the exact
 * failure this chain has chased for four sessions, so this refuses and names the characters.
 */
export async function assertCastApproved(
  prisma: PrismaClient,
  input: { projectId: string; userId: string; characters: CreativeCharacterRef[] },
): Promise<void> {
  const names = castOf(input.characters).pictured.map((character) => character.name);
  // Logged on BOTH paths: a refusal-only log cannot distinguish "the gate never ran"
  // from "it ran and passed", which is exactly the ambiguity that cost two sessions.
  if (names.length === 0) {
    console.info(`[creative.gate] projectId=${input.projectId} reached=true castCharacters=0 approved=true refusing=false reason=no_cast`);
    return;
  }

  const found = await findReferences(prisma, { userId: input.userId, projectId: input.projectId, names });
  const missing = names.filter((name) => !found.get(name)?.approved);
  if (missing.length > 0) {
    console.info(
      `[creative.gate] projectId=${input.projectId} reached=true castCharacters=${names.length} approved=false refusing=true missing=${missing.join(',')}`,
    );
    throw new Error(`CAST_NOT_APPROVED: approve the reference for ${missing.join(', ')} before producing.`);
  }
  console.info(`[creative.gate] projectId=${input.projectId} reached=true castCharacters=${names.length} approved=true refusing=false`);
}

/**
 * Identity-bearing framing (measured 2026-11-03: 70 -> 80).
 *
 * A full-body 9:16 still gives the face ~12k px against a ~250k px reference plate - a
 * ~20:1 signal loss - and the critic scores identity on what it can see. Medium/waist-up
 * framing closes most of that gap. This is a DEFAULT for stills that carry identity, not a
 * mandate for every frame: a film of nothing but medium shots is a different product, and
 * the critic scores composition as well as identity. A beat may override, and the override
 * is logged so the trade-off is visible rather than silent.
 */
export const IDENTITY_FRAMING = 'Medium shot, waist-up, the character fills the frame.';

export interface FramingDecision {
  prompt: string;
  applied: boolean;
  reason: 'identity-bearing' | 'no-character' | 'beat-override';
}

/**
 * The rule, in one place:
 *  - a still whose prompt/beat names a character gets identity framing;
 *  - a still with no character does not;
 *  - a beat that asks for a wide keeps it, and says so.
 */
export function applyIdentityFraming(
  prompt: string,
  options: { characters?: readonly CreativeCharacterRef[]; wideShotRequired?: boolean } = {},
): FramingDecision {
  if (options.wideShotRequired) {
    return { prompt, applied: false, reason: 'beat-override' };
  }
  const named = (options.characters ?? []).some((character) => Boolean(character.name?.trim()));
  if (!named) {
    return { prompt, applied: false, reason: 'no-character' };
  }
  if (prompt.includes(IDENTITY_FRAMING)) {
    return { prompt, applied: true, reason: 'identity-bearing' };
  }
  return { prompt: `${prompt} ${IDENTITY_FRAMING}`, applied: true, reason: 'identity-bearing' };
}
