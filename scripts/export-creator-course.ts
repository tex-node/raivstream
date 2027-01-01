/**
 * Writes the Creator Course as one document with a chapter per class.
 *
 *   pnpm exec tsx scripts/export-creator-course.ts
 *
 * The lessons live in creatorAcademyTemplate.ts. Edit them there and run this again; do not edit the output.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CREATOR_COURSE_TEMPLATE as course } from '../packages/api/src/lib/creatorAcademyTemplate';

/** Lessons are plain text for the Academy page. A line in capitals is a heading; the rest keeps its line breaks. */
function lessonBody(text: string): string {
  const isHeading = (line: string) => /[A-Z]{3}/.test(line) && !/[a-z]/.test(line.replace(/\([^)]*\)/g, '')) && line.length < 90;
  const isItem = (line: string) => /^(- |\d+\. )/.test(line);
  const out: string[] = [];
  let previous = '';
  for (const line of text.split('\n').map((value) => value.trim())) {
    if (!line) {
      if (out.at(-1) !== '') out.push('');
    } else if (isHeading(line)) {
      out.push('', `#### ${sentenceCase(line)}`, '');
    } else {
      if (previous && !isHeading(previous) && !(isItem(line) && isItem(previous))) out.push('');
      out.push(line);
    }
    previous = line;
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const KEEP = /\b(ugc|ai|cta|mp3|wav|m4a)\b/gi;
const sentenceCase = (line: string) => {
  const [head, ...rest] = line.split(/(?=\()/);
  const lower = head!.toLowerCase().replace(/(^|[.:] )([a-z])/g, (all) => all.toUpperCase());
  return (lower.replace(KEEP, (word) => word.toUpperCase()).replace(/raivstream/gi, 'Raivstream') + rest.join('')).trim();
};

const chapters = course.modules.map((module, index) => {
  const name = module.title.replace(/^Class \d+: /, '');
  const minutes = module.lessons.reduce((sum, lesson) => sum + lesson.estimatedMinutes, 0);
  const assignment = course.assignments[index]!;
  return [
    `## Chapter ${index + 1}: ${name}`,
    module.description,
    `**Class time:** ${minutes} minutes, plus a break.`,
    ...module.lessons.flatMap((lesson) => [
      `### ${lesson.title}`,
      `*${lesson.summary}* (${lesson.estimatedMinutes} minutes)`,
      `**You will learn to:**`,
      lesson.learningObjectives.map((objective) => `- ${objective}`).join('\n'),
      lessonBody(lesson.lessonContent),
    ]),
    `### ${assignment.title}`,
    assignment.brief,
    lessonBody(assignment.instructions),
    `| Marked on | Points | What we look for |\n|---|---:|---|\n${assignment.rubric
      .map((row) => `| ${row.title} | ${row.maximumPoints} | ${row.description} |`)
      .join('\n')}`,
  ].join('\n\n');
});

const markdown = [
  `# ${course.title}`,
  '## About this course',
  course.description,
  `**Who it is for:** ${course.audienceDescription}`,
  `**What you will make:** ${course.learningOutcome}`,
  ...chapters,
].join('\n\n');

const target = resolve(__dirname, '../docs/academy/creator-course.md');
writeFileSync(target, `${markdown}\n`);
console.info(`Wrote ${target} (${chapters.length} chapters)`);
