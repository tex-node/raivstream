import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CREATOR_COURSE_EXAMPLES as EX, CREATOR_COURSE_TEMPLATE } from '../creatorAcademyTemplate';
import { FILMMAKING_COURSE_TEMPLATE } from '../academyTemplates';
import { interpret } from '../creative/intent/interpreter';
import { assessIntentReadiness } from '../creative/intent/readiness';
import { scoreCommercialContract } from '../commerce/commercialContract';
import { commercialGraphicVerdict } from '../creative/output/graphicPlan';
import { academyRouter } from '../../routers/academy';
import { buildCreativePlan } from '../creative/production/plan';
import { clampH3Duration } from '../creative/production/capabilityRouter';

/**
 * A lesson is a claim about the product. These tests check the claims: class length, the worked examples run through the
 * real intent reader and advert check, and every on-screen control the lessons name still exists.
 */

const ROOTS = [join(__dirname, '../../../../..'), join(process.cwd(), '../..'), process.cwd()];
function readRepoFile(relative: string): string {
  const path = ROOTS.map((root) => join(root, relative)).find((candidate) => existsSync(candidate));
  if (!path) throw new Error(`Missing file the lessons depend on: ${relative}`);
  return readFileSync(path, 'utf8');
}

const lessons = CREATOR_COURSE_TEMPLATE.modules.flatMap((module) => module.lessons);
const allContent = lessons.map((lesson) => lesson.lessonContent).join('\n');

describe('course shape', () => {
  it('is five classes, each between 2 and 3 hours with room for a break', () => {
    expect(CREATOR_COURSE_TEMPLATE.modules).toHaveLength(5);
    for (const module of CREATOR_COURSE_TEMPLATE.modules) {
      const minutes = module.lessons.reduce((sum, lesson) => sum + lesson.estimatedMinutes, 0);
      expect(minutes, module.title).toBeGreaterThanOrEqual(120);
      expect(minutes, module.title).toBeLessThanOrEqual(170);
    }
  });

  it('has unique lesson titles, none shared with the filmmaking course', () => {
    const titles = lessons.map((lesson) => lesson.title);
    expect(new Set(titles).size).toBe(titles.length);
    const filmmaking = FILMMAKING_COURSE_TEMPLATE.modules.flatMap((module) => module.lessons.map((lesson) => lesson.title));
    expect(titles.filter((title) => filmmaking.includes(title))).toEqual([]);
  });

  it('is written for a plain text page: no Markdown and no unfilled values', () => {
    expect(allContent).not.toMatch(/\*\*|^#{1,6} |\]\(|undefined/m);
  });

  it('has one 100 point assignment per class, within the limits the authoring form enforces', () => {
    expect(CREATOR_COURSE_TEMPLATE.assignments).toHaveLength(5);
    CREATOR_COURSE_TEMPLATE.assignments.forEach((assignment, index) => {
      expect(assignment.rubric.reduce((sum, item) => sum + item.maximumPoints, 0), assignment.title).toBe(100);
      expect(CREATOR_COURSE_TEMPLATE.modules[index].lessons.map((lesson) => lesson.title)).toContain(assignment.lessonTitle);
      expect(assignment.brief.length).toBeLessThanOrEqual(1000);
      expect(assignment.instructions.length).toBeLessThanOrEqual(5000);
    });
  });
});

describe('worked examples behave the way the lessons say', () => {
  const read = (text: string) => {
    const interpretation = interpret(text);
    return { interpretation, readiness: assessIntentReadiness(text, interpretation) };
  };

  it('the invented brand advert goes straight on', () => {
    const { interpretation, readiness } = read(EX.practiceAdvertBrief);
    expect(interpretation.projectType).toBe('COMMERCIAL');
    expect(interpretation.explicit.durationSeconds).toBe(15);
    expect(readiness.ready).toBe(true);
  });

  it('the real product advert stops and asks for a picture', () => {
    const { interpretation, readiness } = read(EX.realAdvertBrief);
    expect(interpretation.projectType).toBe('COMMERCIAL');
    expect(readiness).toMatchObject({ ready: false, need: 'ASSET' });
  });

  it.each([EX.selfIntroBrief, EX.selfLessonBrief])('asks for a reference photo and is not sent down the story path: %s', (brief) => {
    const { interpretation, readiness } = read(brief);
    expect(readiness).toMatchObject({ ready: false, contextType: 'PERSON', need: 'ASSET' });
    expect(interpretation.projectType).not.toBe('STORY');
  });

  it.each(EX.strongAds)('strong advert passes both checks: $productName', (ad) => {
    const score = scoreCommercialContract([ad.hook, ad.benefit, ad.cta].join(' '), ad.productName);
    expect(score.reasons).toEqual([]);
    expect(commercialGraphicVerdict({ ...ad, durationSeconds: 9 }).issues).toEqual([]);
  });

  it('the weak advert fails on all three beats', () => {
    const ad = EX.weakAd;
    const score = scoreCommercialContract([ad.hook, ad.benefit, ad.cta].join(' '), ad.productName);
    expect([...score.reasons].sort()).toEqual(['BENEFIT_FEATURE_LIST', 'CTA_MISSING', 'HOOK_MISSING']);
  });
});

describe('every control the lessons name exists', () => {
  const WORKSPACE = 'apps/web/src/app/story-playground/[projectId]/page.tsx';
  const NEW_STORY = 'apps/web/src/app/story-playground/new/page.tsx';
  const NAV = 'apps/web/src/components/layout/navConfig.ts';
  it('sends video assignments to the picker on the assignment page', () => {
    const page = readRepoFile('apps/web/src/app/academy/classes/[classId]/assignments/[assignmentId]/page.tsx');
    expect(page).toContain('Your video');
    for (const assignment of CREATOR_COURSE_TEMPLATE.assignments.slice(1)) expect(assignment.instructions).toContain('under Your video');
  });

  // [words in the lessons, words in the interface, file]
  it.each([
    ['Story Playground', 'Story Playground', NAV],
    ['New film', 'New film', NAV],
    ['Upload a video', 'Upload a video', NAV],
    ['Start Story', 'Start Story', NEW_STORY],
    ['Create My Story', 'Create My Story', NEW_STORY],
    ['Edit Story', 'Edit Story', NEW_STORY],
    ['Direct This Scene', 'Direct This Scene', NEW_STORY],
    ['My Stories', 'My Stories', NEW_STORY],
    ['African Folktale Illustration', 'African Folktale Illustration', 'apps/web/src/lib/storyVisualStyleOptions.ts'],
    ['Edit Scene', 'Edit Scene', WORKSPACE],
    ['Set as Active', 'Set as Active', WORKSPACE],
    ['Generate narration', 'Generate narration', WORKSPACE],
    ['Generate music', 'Generate music', WORKSPACE],
    ['Preflight', 'Preflight', WORKSPACE],
    ['Build Movie', 'Build Movie', WORKSPACE],
    ['Interpret', 'Interpret', 'apps/web/src/components/creative/CreativeInput.tsx'],
    ["Here's what I understand", 'what I understand', 'apps/web/src/components/creative/InterpretationPanel.tsx'],
    ['Build this', 'Build this', 'apps/web/src/components/creative/InterpretationPanel.tsx'],
    ['Build the production plan', 'Build the production plan', 'apps/web/src/app/projects/[projectId]/page.tsx'],
    ['Yes, this is what I meant', 'Yes, this is what I meant', 'apps/web/src/components/creative/PreviewPanel.tsx'],
    ['press Produce', "'Produce'", 'apps/web/src/components/creative/ProductionPanel.tsx'],
    ['Save the ad', 'Save the ad', 'apps/web/src/components/creative/CommercialCopyPanel.tsx'],
    ['Fix the text first', 'Fix the text first', 'apps/web/src/components/creative/CommercialCopyPanel.tsx'],
    ['Choose a reference photo', 'Choose a reference photo', 'apps/web/src/components/creative/ReadinessGate.tsx'],
    ['Use a fictional character instead', 'Use a fictional character instead', 'apps/web/src/components/creative/ReadinessGate.tsx'],
    ['One continuous take', 'One continuous take', 'apps/web/src/app/director/page.tsx'],
    ['Too floaty', 'Too floaty', 'apps/web/src/app/director/page.tsx'],
    ['Animate this', 'Animate this', 'apps/web/src/app/generate/page.tsx'],
    ['Upload a picture', 'Upload a picture', 'apps/web/src/components/media/PicturePicker.tsx'],
    ['Take a photo', 'Take a photo', 'apps/web/src/components/media/PicturePicker.tsx'],
    ['Delete all my uploads', 'Delete all my uploads', 'apps/web/src/components/media/MyAvatar.tsx'],
    ['Save as My avatar', 'Save as My avatar', 'apps/web/src/components/media/MyAvatar.tsx'],
    ['untick Public', '>Public</span>', 'apps/web/src/app/upload/page.tsx'],
    ['UGC video', "label: 'UGC video'", NAV],
    ['Extra shot', "name: 'Extra shot'", 'packages/api/src/lib/clipEdit/guide.ts'],
    ['Be open about it', 'Be open about it', 'apps/web/src/app/ugc/page.tsx'],
    ['Make the video', "'Make the video'", 'apps/web/src/app/ugc/page.tsx'],
    ['Publish to Feed', 'Publish to Feed', 'apps/web/src/components/creative/FilmActions.tsx'],
    ['consent sentence', 'I confirm I have the rights and consent', 'apps/web/src/app/avatar/page.tsx'],
  ])('%s', (taught, marker, file) => {
    expect(allContent).toContain(taught);
    expect(readRepoFile(file).includes(marker), `"${marker}" is missing from ${file}`).toBe(true);
  });
});

function fakeDb(existingLessons: any[] = []) {
  const made = { courses: [] as any[], modules: [] as any[], lessons: [] as any[], assignments: [] as any[] };
  const insert = (list: any[], prefix: string) => async ({ data }: any) => {
    const row = { id: `${prefix}_${list.length + 1}`, ...data };
    list.push(row);
    return row;
  };
  const klass = { id: 'class_1', courseId: 'course_1', instructorId: 'teacher_1', course: { id: 'course_1', ownerId: 'teacher_1' } };
  const prisma = {
    analyticsEvent: { create: async () => ({}) },
    academyCourse: { create: insert(made.courses, 'course') },
    academyCourseModule: { create: insert(made.modules, 'module') },
    academyLesson: { create: insert(made.lessons, 'lesson'), findMany: async () => existingLessons },
    academyClass: { findUnique: async () => klass },
    academyClassMembership: { findFirst: async () => ({ role: 'INSTRUCTOR', status: 'ACTIVE' }), findUnique: async () => ({ role: 'INSTRUCTOR', status: 'ACTIVE' }) },
    academyAssignment: { create: insert(made.assignments, 'assignment'), findMany: async () => made.assignments },
  };
  const caller = academyRouter.createCaller({ prisma, user: { id: 'teacher_1', role: 'CREATOR' }, isR16: false } as any);
  return { caller, made };
}

describe('creating the course and its assignments', () => {
  it('creates the creator course when asked', async () => {
    const { caller, made } = fakeDb();
    const course = await caller.createCourseFromTemplate({ template: 'creator' });
    expect(course.title).toBe(CREATOR_COURSE_TEMPLATE.title);
    expect(made.modules).toHaveLength(5);
    expect(made.lessons).toHaveLength(lessons.length);
  });

  it('still creates the filmmaking course when called with nothing', async () => {
    const { caller } = fakeDb();
    expect((await caller.createCourseFromTemplate()).title).toBe(FILMMAKING_COURSE_TEMPLATE.title);
  });

  it('adds the five creator assignments, each linked to its own class', async () => {
    const rows = lessons.map((lesson, index) => ({ id: `lesson_${index + 1}`, title: lesson.title }));
    const { caller, made } = fakeDb(rows);
    await caller.createTemplateAssignments({ classId: 'class_1' });
    expect(made.assignments.map((row) => row.title)).toEqual(CREATOR_COURSE_TEMPLATE.assignments.map((row) => row.title));
    expect(made.assignments.map((row) => row.lessonId)).toEqual(['lesson_5', 'lesson_10', 'lesson_15', 'lesson_20', 'lesson_25']);
  });

  it('adds nothing when the button is pressed again', async () => {
    const { caller, made } = fakeDb(lessons.map((lesson, index) => ({ id: `lesson_${index + 1}`, title: lesson.title })));
    await caller.createTemplateAssignments({ classId: 'class_1' });
    expect(await caller.createTemplateAssignments({ classId: 'class_1' })).toEqual([]);
    expect(made.assignments).toHaveLength(5);
  });

  it('keeps the filmmaking assignments for every other course', async () => {
    const { caller, made } = fakeDb([{ id: 'lesson_1', title: 'Something the instructor wrote' }]);
    await caller.createTemplateAssignments({ classId: 'class_1' });
    expect(made.assignments.map((row) => row.title)).toEqual(FILMMAKING_COURSE_TEMPLATE.assignments.map((row) => row.title));
  });
});

describe('film length', () => {
  it('a 15 second brief makes the 16 second film lesson 2.3 promises', () => {
    const plan = buildCreativePlan({
      projectType: 'COMMERCIAL',
      brief: { originalIntent: EX.practiceAdvertBrief, durationSeconds: 15 },
    });
    expect(plan.scenes.map((scene) => clampH3Duration(scene.estimatedDurationSeconds))).toEqual([4, 4, 4, 4]);
  });

  it('every film brief the students copy states a length, because a film without one costs three times as much', () => {
    for (const brief of [EX.practiceAdvertBrief, EX.realAdvertBrief, EX.selfIntroBrief, EX.selfLessonBrief]) {
      expect(interpret(brief).explicit.durationSeconds, brief).toBeLessThanOrEqual(15);
    }
  });
});
