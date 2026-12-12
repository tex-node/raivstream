import { describe, expect, it } from 'vitest';
import {
  blankAssignmentDraft,
  blankCriterion,
  dueAtIso,
  rubricTotal,
  toCreateAssignmentInput,
  validateAssignmentDraft,
  type AssignmentDraft,
  type RubricDraft,
} from './academyAuthoring';

/**
 * Assignment authoring (2026-12-12).
 *
 * `academy.createAssignment` existed and was called from nowhere, so this is the first UI that can produce its payload. The
 * assertions that matter are the ones that keep the form from either blocking a valid assignment or producing one the API
 * will reject: the limits mirror the router's Zod schema.
 */

const CRITERIA: RubricDraft[] = [
  { title: 'Story and structure', description: 'Premise, conflict, resolution', maximumPoints: '40' },
  { title: 'Visual language', description: '', maximumPoints: '30' },
  { title: 'Craft', description: '', maximumPoints: '30' },
];

function validDraft(overrides: Partial<AssignmentDraft> = {}): AssignmentDraft {
  return { ...blankAssignmentDraft(), title: 'Hero’s first film', brief: 'Make a one-minute film with one clear change.', ...overrides };
}

describe('validateAssignmentDraft', () => {
  it('accepts a complete draft', () => {
    expect(validateAssignmentDraft(validDraft(), CRITERIA)).toEqual([]);
  });

  it('refuses a draft with no rubric — an ungradable assignment', () => {
    expect(validateAssignmentDraft(validDraft(), [])).toContain('Add at least one rubric criterion — a submission with no rubric cannot be graded.');
  });

  it('refuses short titles and briefs, matching the API minimums', () => {
    const errors = validateAssignmentDraft(validDraft({ title: 'Hi', brief: 'No' }), CRITERIA);
    expect(errors.some((error) => error.includes('title'))).toBe(true);
    expect(errors.some((error) => error.includes('brief'))).toBe(true);
  });

  it('names the criterion that has no points', () => {
    const errors = validateAssignmentDraft(validDraft(), [{ title: 'Craft', description: '', maximumPoints: '0' }]);
    expect(errors.some((error) => error.includes('Criterion 1'))).toBe(true);
  });

  it('rejects a criterion worth more than the API allows', () => {
    const errors = validateAssignmentDraft(validDraft(), [{ title: 'Everything', description: '', maximumPoints: '101' }]);
    expect(errors.some((error) => error.includes('more than 100'))).toBe(true);
  });

  it('rejects impossible attempt counts', () => {
    expect(validateAssignmentDraft(validDraft({ maximumAttempts: '0' }), CRITERIA).some((error) => error.includes('attempts'))).toBe(true);
    expect(validateAssignmentDraft(validDraft({ maximumAttempts: '2.5' }), CRITERIA).some((error) => error.includes('attempts'))).toBe(true);
  });

  it('rejects an unparseable date', () => {
    expect(validateAssignmentDraft(validDraft({ dueAt: '2026-13-45' }), CRITERIA)).not.toEqual([]);
  });
});

describe('rubricTotal', () => {
  it('sums the points the teacher typed', () => {
    expect(rubricTotal(CRITERIA)).toBe(100);
    expect(rubricTotal([{ title: 'a', description: '', maximumPoints: '' }])).toBe(0);
  });
});

describe('toCreateAssignmentInput', () => {
  it('builds the payload the API expects', () => {
    const input = toCreateAssignmentInput('class_1', validDraft({ dueAt: '2026-12-20', instructions: '  Use three shots.  ' }), CRITERIA);

    expect(input.classId).toBe('class_1');
    expect(input.title).toBe('Hero’s first film');
    expect(input.instructions).toBe('Use three shots.');
    expect(input.maximumScore).toBe(100);
    expect(input.rubric).toEqual([
      { id: 'story-and-structure-1', title: 'Story and structure', description: 'Premise, conflict, resolution', maximumPoints: 40, orderIndex: 1 },
      { id: 'visual-language-2', title: 'Visual language', maximumPoints: 30, orderIndex: 2 },
      { id: 'craft-3', title: 'Craft', maximumPoints: 30, orderIndex: 3 },
    ]);
  });

  it('omits empty optional fields instead of sending blanks', () => {
    const input = toCreateAssignmentInput('class_1', validDraft(), CRITERIA);
    expect(input).not.toHaveProperty('instructions');
    expect(input).not.toHaveProperty('dueAt');
    expect(input).not.toHaveProperty('maximumAttempts');
  });

  it('defaults the overall score to the rubric total, and honours an override', () => {
    expect(toCreateAssignmentInput('c', validDraft(), CRITERIA).maximumScore).toBe(100);
    expect(toCreateAssignmentInput('c', validDraft({ maximumScore: '120' }), CRITERIA).maximumScore).toBe(120);
  });

  it('carries the draft/publish choice through', () => {
    expect(toCreateAssignmentInput('c', validDraft({ status: 'PUBLISHED' }), CRITERIA).status).toBe('PUBLISHED');
    expect(toCreateAssignmentInput('c', validDraft(), CRITERIA).status).toBe('DRAFT');
  });

  it('turns a date input into the end of that local day', () => {
    const iso = dueAtIso('2026-12-20');
    const due = new Date(iso);
    expect(due.getFullYear()).toBe(2026);
    expect(due.getMonth()).toBe(11);
    expect(due.getDate()).toBe(20);
    expect(due.getHours()).toBe(23);
  });
});

describe('blankCriterion', () => {
  it('starts empty with a sensible point value', () => {
    expect(blankCriterion()).toEqual({ title: '', description: '', maximumPoints: '20' });
  });
});
