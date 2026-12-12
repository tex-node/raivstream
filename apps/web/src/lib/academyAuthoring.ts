/**
 * Assignment authoring rules, kept out of the page so they can be tested (2026-12-12).
 *
 * `academy.createAssignment` has existed since the Academy shipped and was called from nowhere: a teacher could only import
 * the template assignments, never write their own brief, deadline or rubric. This is the form's brain — what a valid draft
 * is, and how it becomes the payload the API expects. The rules mirror the API's Zod schema on purpose (title 3–160, brief
 * 3–1000, instructions ≤5000, criteria 1–100 points each), so a form that passes here is not rejected there.
 */
export interface RubricDraft {
  title: string;
  description: string;
  maximumPoints: string;
}

export interface AssignmentDraft {
  title: string;
  brief: string;
  instructions: string;
  deliverableType: string;
  /** `yyyy-mm-dd` from a date input, or empty for no deadline. */
  dueAt: string;
  maximumScore: string;
  allowResubmission: boolean;
  maximumAttempts: string;
  requiredWorkspaceStage: string;
  status: 'DRAFT' | 'PUBLISHED';
}

export interface RubricCriterionPayload {
  id: string;
  title: string;
  description?: string;
  maximumPoints: number;
  orderIndex: number;
}

export const DELIVERABLE_TYPES: Array<{ value: string; label: string }> = [
  { value: 'STORY_IDEA', label: 'Story idea' },
  { value: 'STORY_DNA', label: 'Story DNA' },
  { value: 'CHARACTER_PROFILE', label: 'Character profile' },
  { value: 'SCENE_PLAN', label: 'Scene plan' },
  { value: 'STORYBOARD', label: 'Storyboard' },
  { value: 'IMAGE_SEQUENCE', label: 'Image sequence' },
  { value: 'STORYBOOK', label: 'Storybook' },
  { value: 'FINAL_VIDEO', label: 'Final video' },
  { value: 'ADVERT', label: 'Advert' },
  { value: 'SHORT_FILM', label: 'Short film' },
  { value: 'PSA', label: 'PSA' },
  { value: 'REFLECTION', label: 'Reflection' },
];

/** The workspace tab a submission should be produced in — the same strings `tabForStage` reads on the assignment page. */
export const WORKSPACE_STAGES: Array<{ value: string; label: string }> = [
  { value: 'STORY', label: 'Story' },
  { value: 'CHARACTERS', label: 'Characters' },
  { value: 'SCENES', label: 'Scenes' },
  { value: 'ASSETS', label: 'Assets' },
  { value: 'STORYBOOK', label: 'Storybook' },
];

export function blankCriterion(): RubricDraft {
  return { title: '', description: '', maximumPoints: '20' };
}

export function blankAssignmentDraft(): AssignmentDraft {
  return {
    title: '',
    brief: '',
    instructions: '',
    deliverableType: 'SHORT_FILM',
    dueAt: '',
    maximumScore: '',
    allowResubmission: true,
    maximumAttempts: '',
    requiredWorkspaceStage: 'SCENES',
    status: 'DRAFT',
  };
}

export function rubricTotal(criteria: RubricDraft[]): number {
  return criteria.reduce((sum, criterion) => {
    const points = Number(criterion.maximumPoints);
    return sum + (Number.isFinite(points) ? points : 0);
  }, 0);
}

/** Stable, readable id derived from the title; uniqueness is enforced by the caller. */
function slugId(title: string, index: number): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'criterion'}-${index + 1}`;
}

export function validateAssignmentDraft(draft: AssignmentDraft, criteria: RubricDraft[]): string[] {
  const errors: string[] = [];
  const title = draft.title.trim();
  const brief = draft.brief.trim();

  if (title.length < 3) errors.push('Give the assignment a title of at least 3 characters.');
  if (title.length > 160) errors.push('Keep the title under 160 characters.');
  if (brief.length < 3) errors.push('Write a brief of at least 3 characters — this is what students see first.');
  if (brief.length > 1000) errors.push('Keep the brief under 1,000 characters; put the detail in instructions.');
  if (draft.instructions.trim().length > 5000) errors.push('Keep instructions under 5,000 characters.');

  if (criteria.length === 0) errors.push('Add at least one rubric criterion — a submission with no rubric cannot be graded.');

  criteria.forEach((criterion, index) => {
    if (!criterion.title.trim()) errors.push(`Criterion ${index + 1} needs a title.`);
    const points = Number(criterion.maximumPoints);
    if (!Number.isFinite(points) || points <= 0) errors.push(`Criterion ${index + 1} needs points greater than zero.`);
    if (points > 100) errors.push(`Criterion ${index + 1} cannot be worth more than 100 points.`);
  });

  if (draft.maximumScore.trim() !== '') {
    const maximum = Number(draft.maximumScore);
    if (!Number.isFinite(maximum) || maximum < 0 || maximum > 1000) errors.push('Maximum score must be between 0 and 1,000.');
  }

  if (draft.maximumAttempts.trim() !== '') {
    const attempts = Number(draft.maximumAttempts);
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 20) errors.push('Maximum attempts must be a whole number from 1 to 20.');
  }

  if (draft.dueAt && parseDateInput(draft.dueAt) === null) {
    errors.push('The due date is not a valid date.');
  }

  return errors;
}

/** `yyyy-mm-dd` → end of that local day; null when the input is not a real date. */
export function parseDateInput(date: string): Date | null {
  const parsed = new Date(`${date}T23:59:59`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** `yyyy-mm-dd` → end of that local day, so a deadline of the 5th includes the 5th. */
export function dueAtIso(date: string): string {
  const parsed = parseDateInput(date);
  if (!parsed) throw new Error(`Invalid due date: ${date}`);
  return parsed.toISOString();
}

/**
 * The payload for `academy.createAssignment`. Empty optional fields are omitted rather than sent as empty strings (which
 * the API would store as a blank instruction block), and `maximumScore` defaults to the rubric total when left blank — the
 * same total the grading page computes.
 */
export function toCreateAssignmentInput(classId: string, draft: AssignmentDraft, criteria: RubricDraft[]) {
  const total = rubricTotal(criteria);
  const maximumScore = draft.maximumScore.trim() === '' ? (total > 0 ? total : 100) : Number(draft.maximumScore);
  const instructions = draft.instructions.trim();
  const attempts = draft.maximumAttempts.trim();

  const rubric: RubricCriterionPayload[] = criteria.map((criterion, index) => {
    const description = criterion.description.trim();
    return {
      id: slugId(criterion.title, index),
      title: criterion.title.trim(),
      ...(description ? { description } : {}),
      maximumPoints: Number(criterion.maximumPoints),
      orderIndex: index + 1,
    };
  });

  return {
    classId,
    title: draft.title.trim(),
    brief: draft.brief.trim(),
    ...(instructions ? { instructions } : {}),
    deliverableType: draft.deliverableType,
    ...(draft.dueAt ? { dueAt: dueAtIso(draft.dueAt) } : {}),
    maximumScore,
    rubric,
    allowResubmission: draft.allowResubmission,
    ...(attempts ? { maximumAttempts: Number(attempts) } : {}),
    ...(draft.requiredWorkspaceStage ? { requiredWorkspaceStage: draft.requiredWorkspaceStage } : {}),
    status: draft.status,
  };
}
