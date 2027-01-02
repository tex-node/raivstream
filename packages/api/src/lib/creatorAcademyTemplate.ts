/**
 * Raivstream Creator Course: five classes of 2 to 3 hours for young adult women.
 *
 * One module per class. The lesson page renders `lessonContent` as plain text with line breaks (no Markdown), so the
 * layout here is headings in capitals, numbered steps and blank lines.
 *
 * The rule from `rushAcademyTemplate.ts` holds: a lesson must not promise what the code cannot deliver. Where the product
 * has a gap today the lesson teaches the working route and
 * says so. When a gap closes, change the lesson.
 *
 * `CREATOR_COURSE_EXAMPLES` are the worked examples the lessons quote. The tests run them through the real intent
 * reader and the real advert check, so an example cannot quietly stop working.
 */

export const CREATOR_COURSE_EXAMPLES = {
  /** Promotes an invented brand, so /create builds without asking for a product photo. */
  practiceAdvertBrief:
    'Make a 15 second advert for a fictional shea butter brand called Oriwa. A young woman gets ready for work in Lagos on a dry harmattan morning. Warm, honest, natural light.',
  /** Promotes a real product, so /create must ask for the photo. */
  realAdvertBrief:
    'Make a 15 second advert for my shea butter brand called Oriwa. A young woman gets ready for work in Lagos on a dry harmattan morning.',
  storyBrief: 'A short film about a young tailor who finds a letter sewn inside an old gown.',
  /** Both of these must ask for a reference photo. */
  selfIntroBrief:
    'Make a 15 second video introducing me as a hair stylist in a bright salon. Use a photo of me as the main person.',
  selfLessonBrief:
    'Make a 12 second lesson that explains how to save a little money every day. Use a photo of me as the presenter in a bright kitchen.',
  /** Each line is under 30 characters: the advert panel refuses anything that cannot fit on a phone screen. */
  strongAds: [
    {
      productName: 'Oriwa Shea Butter',
      hook: 'Skin tight before noon?',
      benefit: 'Feel soft, without the shine.',
      cta: 'Order today, link in bio.',
    },
    {
      productName: 'Zuri Braids',
      hook: 'Tired of all-day braiding?',
      benefit: 'So you keep your Saturday.',
      cta: 'Book today, link in bio.',
    },
    {
      productName: 'Mama Tee Meals',
      hook: 'What if dinner was ready?',
      benefit: 'Dinner without the cooking.',
      cta: 'Order now, link in bio.',
    },
  ],
  weakAd: {
    productName: 'Oriwa Shea Butter',
    hook: 'Oriwa Shea Butter is here.',
    benefit: 'It contains vitamins A and E and is available in three sizes.',
    cta: 'Thank you for watching.',
  },
} as const;

const EX = CREATOR_COURSE_EXAMPLES;
const [SHEA, BRAIDS, MEALS] = EX.strongAds;

type LessonType = 'CLASSROOM' | 'WORKSPACE' | 'LAB' | 'CRITIQUE' | 'PRODUCTION';

export interface CreatorLesson {
  title: string;
  summary: string;
  learningObjectives: string[];
  lessonContent: string;
  estimatedMinutes: number;
  lessonType: LessonType;
}

const lesson = (value: CreatorLesson): CreatorLesson => ({ ...value, lessonContent: value.lessonContent.trim() });

export const CREATOR_COURSE_TEMPLATE = {
  title: 'Raivstream Creator Course: Stories, Adverts, UGC and Your AI Self',
  description:
    'Five practical classes, each 2 to 3 hours. Learn to tell a story, then use Raivstream to make an advert, an illustrated short story, a UGC video and a video that features you.',
  learningOutcome:
    'Each student finishes with four pieces for a portfolio: a 15 second advert, a short story film or storybook, a UGC video, and an AI video of herself that she made with her own consent and labelled honestly.',
  audienceDescription:
    'Young adult women (18 and over) who are new to AI video. No editing or design experience needed. A phone with a camera is required; a laptop is strongly recommended for Classes 4 and 5.',
  durationWeeks: 5,
  sessionsPerWeek: 1,
  sessionDurationMinutes: 180,
  modules: [
    {
      title: 'Class 1: Introduction to Storytelling and Raivstream',
      description: 'What makes a story work, where everything lives in Raivstream, and your first illustrated story.',
      lessons: [
        lesson({
          title: '1.1 What makes someone keep watching',
          summary: 'A story is a person who wants something and meets a problem.',
          learningObjectives: [
            'Explain the difference between a topic and a story',
            'Name the person, the want and the problem in any short video',
          ],
          estimatedMinutes: 25,
          lessonType: 'CLASSROOM',
          lessonContent: `
START WITH YOUR OWN PHONE
Think of the last short video you watched to the end. Tell a partner two things: what made you stay, and what you were waiting to find out.

You were almost certainly waiting for an answer. Will she get there on time? Will the cake come out of the tin? That waiting is story.

A TOPIC IS NOT A STORY
Topic: "Lagos traffic."
Story: "Kemi has ten minutes to reach the interview that could change her life, and the bus has just stopped moving."

The second one has three things the first does not:
1. A PERSON we can picture. Kemi.
2. A WANT. To reach the interview.
3. A PROBLEM. The bus has stopped.

If one is missing, people scroll. If all three are there, they wait to see what happens.

TRY IT TOGETHER
Turn each topic into a story by adding a person, a want and a problem.
- Making jollof rice
- Starting a small business
- Natural hair

One possible answer for the first: "Amaka told her new mother-in-law she makes the best jollof in the family. The pot is already burning."

YOUR TURN (5 minutes)
Write one sentence using this pattern:
[Name] wants [something specific], but [problem].

Keep this sentence. You will build it in the lab.
`,
        }),
        lesson({
          title: '1.2 The five beats',
          summary: 'A simple shape for any story, from a 15 second advert to a short film.',
          learningObjectives: [
            'Put a story idea into five beats',
            'Write what we can see and hear, rather than what someone thinks',
          ],
          estimatedMinutes: 35,
          lessonType: 'CLASSROOM',
          lessonContent: `
THE FIVE BEATS
1. HOOK. The moment that makes us stop.
2. WANT. What she is trying to get.
3. PROBLEM. What stands in the way.
4. TURN. The choice or discovery that changes things.
5. ENDING. What is different now.

WORKED EXAMPLE: THE LETTER IN THE GOWN
1. Hook: Tola cuts open the lining of an old gown and a folded letter falls out.
2. Want: She wants to find the woman who wrote it.
3. Problem: The only clue is a market stall that closed years ago.
4. Turn: She sews a copy of the gown and hangs it outside her shop.
5. Ending: An older woman stops, touches the sleeve, and smiles.

Read it again and notice: every beat is something a camera could film.

WRITE WHAT WE CAN SEE
Raivstream makes pictures and video from your words. It cannot film a thought.

Hard to picture: "Tola feels hopeful but nervous."
Easy to picture: "Tola smooths the gown twice, steps back, and watches the street."

Swap these for something we can see:
- She is very tired.
- He is not sure he trusts her.
- The family is proud.

YOUR TURN (12 minutes)
Take your sentence from 1.1 and write five beats, one line each. Then read them to a partner. Your partner answers one question only: "What did you see?" If your partner saw something different from what you meant, change the words.
`,
        }),
        lesson({
          title: '1.3 Finding your way around Raivstream',
          summary: 'Which tool to open for which job, what credits are, and how to stay safe.',
          learningObjectives: [
            'Choose the right Raivstream tool for a job',
            'Check the credit price before pressing a button',
            'Protect your personal information in anything you make',
          ],
          estimatedMinutes: 25,
          lessonType: 'WORKSPACE',
          lessonContent: `
OPEN THE CREATE MENU
Follow along on your own screen.

STORY PLAYGROUND: start with a small idea and build a story with characters, scenes, pictures and sound. We use it today and in Class 3.
NEW FILM: describe a film or an advert in one box and Raivstream plans and makes it. We use it in Classes 2 and 5.
PROJECTS: everything you started with New film.
AI STUDIO: make one picture or one short clip. We use it in Class 4.
DIRECTOR: turn a rough scene idea into a detailed prompt. We use it in Class 4.
AVATAR: make a picture of a person speak with a recorded voice. We use it in Class 5.
UPLOAD A VIDEO: put up a video from your phone or laptop.

Under Learn you will find ACADEMY, which holds this class. Under Account you will find LIBRARY, where your story pictures, clips and films are kept.

CREDITS
Making pictures, video and voices costs credits. Writing your idea and planning it is where you save them.
1. Look at the price before you press. Most buttons show it.
2. Get the words right first. Changing a sentence is quicker and cheaper than remaking a picture.
3. Make one, look at it, then decide. Do not press again and again.

YOUR BALANCE is on the Credits page. Write it down now, and again at the end of class.

STAY SAFE
- Leave out your home address, phone number, workplace and school, in words and in pictures.
- Only use photos of people who have said yes.
- Treat anything you publish as something anyone may see and save.
`,
        }),
        lesson({
          title: '1.4 Lab: from idea to illustrated story',
          summary: 'Build your five beats in Story Playground and make your first picture.',
          learningObjectives: [
            'Create a story from a one sentence idea',
            'Describe a character so she looks the same in each picture',
            'Generate one scene picture and improve it once',
          ],
          estimatedMinutes: 50,
          lessonType: 'LAB',
          lessonContent: `
BEFORE YOU START
Have your one sentence and your five beats beside you.

STEP 1. CREATE THE STORY (10 minutes)
1. Open Create, then Story Playground, and start a new story.
2. Choose a Visual Style. If you are not sure, choose African Folktale Illustration or Storybook Illustration.
3. Type your sentence. Example: "Tola, a young tailor, wants to find the woman who hid a letter in an old gown, but the only clue is a stall that closed years ago."
4. Press Start Story and answer the questions.
5. Press Create My Story.

STEP 2. MAKE IT YOURS (10 minutes)
Read the story aloud. It is a first draft, and you are the writer.
1. Press Edit Story and change at least three things: a name, a place, and one line that does not sound like you.
2. Check your five beats. Is the turn there? Does the ending show what changed?

STEP 3. FIX YOUR CHARACTER (10 minutes)
Open your main character's card. The visual description is what keeps her looking the same, so make it exact.

Weak: "A pretty young woman."
Strong: "Tola, 24, dark brown skin, short natural hair, round gold glasses, mustard yellow blouse, tape measure round her neck."

Use this order: name, age, skin tone, hair, one thing she always wears, one thing she always carries.

STEP 4. MAKE ONE PICTURE (15 minutes)
1. Choose your strongest scene and open Direct This Scene.
2. Set the emotion, the camera, the time of day and the lighting.
3. Generate the picture.
4. Look before you press again. Is it the right person? The right place? The right feeling?
5. Change one setting or one line, then regenerate once.

STEP 5. SAVE (5 minutes)
Save your story and find it again under My Stories.

IF SOMETHING LOOKS ODD
- To change the words, use Edit Story. To change a picture, use the button on its scene card.
- Hands and written words often come out wrong. Choose a shot that does not depend on them.
`,
        }),
        lesson({
          title: '1.5 Show, listen, improve',
          summary: 'Share one picture, get useful feedback, and set up the homework.',
          learningObjectives: ['Give feedback that helps', 'Choose one improvement to make before the next class'],
          estimatedMinutes: 20,
          lessonType: 'CRITIQUE',
          lessonContent: `
IN GROUPS OF FOUR (15 minutes)
Each person shows one picture and says one sentence about the story. The group answers three questions:
1. What do you think is happening?
2. What do you want to find out next?
3. What one thing would make it clearer?

Say what you saw, rather than whether you liked it. "I thought she was angry" helps. "It is nice" does not.

HOMEWORK (about 1 hour)
Finish Assignment 1. Complete your five beats, your story and your main character, and make two scene pictures.

BRING TO CLASS 2
- A product or service you could advertise: your own, a friend's with permission, or one you invent.
- If it is real, a clear photo of it in daylight on a plain background, and three true facts about it.

CHECK YOURSELF
- Can I name the person, the want and the problem?
- Can someone else picture my main character from my description?
- Do I know where my story is saved?
`,
        }),
      ],
    },
    {
      title: 'Class 2: Using Raivstream for Adverts',
      description: 'Hook, benefit and call to action, then a 15 second advert from brief to finished film.',
      lessons: [
        lesson({
          title: '2.1 Hook, benefit, call to action',
          summary: 'The three beats of a short advert, and how to spot a weak one.',
          learningObjectives: [
            'Write a hook that opens on the viewer, not the product',
            'Turn a feature into a benefit',
            'End with an action and a place to take it',
          ],
          estimatedMinutes: 35,
          lessonType: 'CLASSROOM',
          lessonContent: `
AN ADVERT IS A VERY SMALL STORY
The person is your viewer. The problem is hers. Your product helps with the turn.

HOOK: a question or a problem she recognises.
BENEFIT: what changes for her.
CALL TO ACTION (CTA): what to do next, and where.

WORKED EXAMPLE: WEAK
Hook: ${EX.weakAd.hook}
Benefit: ${EX.weakAd.benefit}
CTA: ${EX.weakAd.cta}

It opens on the product, lists facts, and gives her nothing to do.

WORKED EXAMPLE: STRONG
Hook: ${SHEA.hook}
Benefit: ${SHEA.benefit}
CTA: ${SHEA.cta}

FROM FEATURE TO BENEFIT
Take the fact and ask "so what does she get?"
- "Open from 7am" becomes "so you keep your Saturday".
- "Delivery included" becomes "dinner without the cooking".
- "Not oily" becomes "feel soft, without the shine".

KEEP IT SHORT ENOUGH TO READ
These lines go on the screen, and phones are small. Keep each one to about 28 characters, spaces included. That is five or six short words. The story in the pictures says the rest.

TWO MORE EXAMPLES
A braiding salon
Hook: ${BRAIDS.hook}
Benefit: ${BRAIDS.benefit}
CTA: ${BRAIDS.cta}

A home cook
Hook: ${MEALS.hook}
Benefit: ${MEALS.benefit}
CTA: ${MEALS.cta}

YOUR TURN (12 minutes)
Write three different hooks for your product. Read them to a partner and keep the one that makes her want the next line. Then write one benefit and one CTA.
`,
        }),
        lesson({
          title: '2.2 Honest adverts',
          summary: 'What you can claim, what you cannot, and who must agree.',
          learningObjectives: ['Remove claims you cannot prove', 'Know when you need permission'],
          estimatedMinutes: 15,
          lessonType: 'CLASSROOM',
          lessonContent: `
ONE TEST FOR EVERY CLAIM
"If a customer asked me to prove this, could I?"

Take out: "Clears acne in three days." "Number one in Nigeria." "Doctors recommend it."
Say instead: "Helps skin feel soft." "Handmade in Ibadan." "Here is how I use it."

Be especially careful with skin, hair, weight, health and money. A false promise there can hurt someone.

BE HONEST ABOUT THE PICTURES
- If your product is real, use its real photo. Do not let AI invent a nicer version of what people will receive.
- Never show an AI-made "before and after" as a real result.
- Never invent a customer or a review.
- If you are practising with an invented brand, say it is a practice piece when you share it.

PERMISSION
You need a clear yes to use a friend's business, someone's face, a logo or a brand name that is not yours.

QUICK SORT (5 minutes)
Fine, change, or remove?
1. "The softest shea butter in the world."
2. "Whipped by hand in small batches." (It is.)
3. "Lose 5kg in a week."
4. A smiling AI-made woman with the words "Real customer".

Suggested answers: 1 change, 2 fine, 3 remove, 4 remove.
`,
        }),
        lesson({
          title: '2.3 Writing a brief Raivstream understands',
          summary: 'What to put in the box, and what happens for real and invented products.',
          learningObjectives: ['Write a complete advert brief', 'Know when Raivstream will ask for a photo'],
          estimatedMinutes: 20,
          lessonType: 'WORKSPACE',
          lessonContent: `
FIVE THINGS TO INCLUDE
1. Length: "15 second advert".
2. What it is, with the name: "a shea butter brand called Oriwa".
3. Who we see.
4. Where and when.
5. The feeling and the light.

PRACTICE BRIEF (invented brand)
${EX.practiceAdvertBrief}

The word "fictional" tells Raivstream it may invent the product, so it goes straight on.

REAL PRODUCT BRIEF
${EX.realAdvertBrief}

Because this says "my", Raivstream stops and asks for a picture of the real thing. Upload your daylight photo. This is the right behaviour: your advert should show what you sell.

GOOD TO KNOW
- Write the name after the word "called", with a capital letter.
- Always say how long. Raivstream makes four scenes of 4 to 15 seconds each, so a 15 second advert comes out at 16 seconds. If you leave the length out, you get about a minute, which costs about three times as much.
- You do not upload anything here. The upload appears when Raivstream asks its question.

YOUR TURN (8 minutes)
Write your own brief. Swap with a partner and check it against the five things.
`,
        }),
        lesson({
          title: '2.4 Lab: make your 15 second advert',
          summary: 'Brief, plan, approve, produce, fix one thing, then save.',
          learningObjectives: [
            'Take an advert from brief to finished film',
            'Correct the plan before spending credits',
            'Write advert copy that passes the check',
          ],
          estimatedMinutes: 70,
          lessonType: 'PRODUCTION',
          lessonContent: `
STEP 1. BRIEF (10 minutes)
1. Open Create, then New film.
2. Paste your brief and press Interpret.
3. If Raivstream asks about your product, upload your photo or choose the fictional option.
4. Read "Here's what I understand". If it is wrong, go back and edit your idea.
5. Press Build this.

STEP 2. PLAN (10 minutes)
1. On the project page press Build the production plan.
2. Read each scene as if you were the viewer. Can you find the problem? The product? The ending?
3. If the plan is wrong, change it now. This is the cheapest place to fix anything.
4. When it is right, press the button that begins "Yes, this is what I meant".

STEP 3. COPY (10 minutes)
Find the panel called The ad. Fill in Hook, Benefit and CTA.
- Keep each line to about 28 characters, or it will not fit on a phone.
- If it says "Fix the text first", shorten the line it names.
- If a message says a beat is weak, read the reason and rewrite that beat. Press Save the ad.

STEP 4. PRODUCE (25 minutes, mostly waiting)
Read the price above the Produce button, check your credit balance, then press Produce. You will see each scene being made. If a scene fails, use Retry.
While you wait, write a second hook for the same product.

STEP 5. DIRECT ONE CHANGE (10 minutes)
Watch it twice, once without sound. In the Director box, ask for one change in plain words:
- "Make the morning light warmer."
- "Keep the tin in her hand in the last scene."
Read what it will change and what it will keep before you apply it. A change can mean making a scene again, which costs credits. The price is shown before you agree, so choose the one that matters most.

STEP 6. SAVE IT (5 minutes)
Press Download under the finished film.
Publish to Feed puts it where other people can see it. Use it only if you are ready to share, and the product is yours or invented.
`,
        }),
        lesson({
          title: '2.5 Advert screening',
          summary: 'Watch without sound, find the three beats, plan one improvement.',
          learningObjectives: ['Judge an advert by its three beats', 'Plan a second version'],
          estimatedMinutes: 20,
          lessonType: 'CRITIQUE',
          lessonContent: `
SCREENING (15 minutes)
Play each advert once with no sound. The class writes down:
1. Who is it for?
2. What does she get?
3. What should she do next?

If the class cannot answer one of them, that beat needs work.

HOMEWORK (about 1 hour)
Finish Assignment 2: your advert, plus a short note with your three hooks and why you chose one.

BRING TO CLASS 3
A short story you know well: something that happened to you, or one you were told as a child. If it is about real people, change their names.

CHECK YOURSELF
- Does my first line speak to the viewer?
- Is every claim true?
- Does the last line say what to do and where?
`,
        }),
      ],
    },
    {
      title: 'Class 3: Raivstream for Short Stories',
      description: 'Plan scenes, keep a character consistent, add voice and music, and finish a short story film or storybook.',
      lessons: [
        lesson({
          title: '3.1 From memory to scenes',
          summary: 'Choose what to show, and cut the rest.',
          learningObjectives: ['Break a story into four to six scenes', 'Give each scene one job'],
          estimatedMinutes: 30,
          lessonType: 'CLASSROOM',
          lessonContent: `
ONE SCENE, ONE JOB
A scene should change something. If nothing is different at the end of it, join it to another scene or cut it.

WORKED EXAMPLE: THE LAST PUFF-PUFF
The memory: "When I was small my grandmother sold puff-puff, and once I ate the last one she was saving for a customer."

Scene 1. Grandmother's stall at dusk. Ada, 8, counts the last puff-puff on the tray. Job: show what she wants.
Scene 2. Grandmother turns to serve someone. Ada's hand moves to the tray. Job: the choice.
Scene 3. A tired nurse arrives and asks if there is any left. Job: the problem.
Scene 4. Ada, sugar on her chin, looks at the empty tray. Job: she is caught.
Scene 5. Next evening Ada fries one herself and carries it to the nurse. Job: what has changed.

We cut the walk home, the cousins and the weather. They were true, but they had no job.

ONE THING THAT CARRIES THE STORY
Choose an object we can follow. Here it is the puff-puff. In Class 1 it was the letter. It helps the pictures feel like one story.

YOUR TURN (15 minutes)
Write your story as four to six scenes. For each one write:
Where and when / What we see / Its job

Then circle the one object that carries your story.
`,
        }),
        lesson({
          title: '3.2 Directing with pictures',
          summary: 'Shot size, light and pace, and what each one says.',
          learningObjectives: ['Choose a shot for a reason', 'Keep a character and place consistent across scenes'],
          estimatedMinutes: 25,
          lessonType: 'CLASSROOM',
          lessonContent: `
SHOT SIZE
Wide: where are we? Good for a first scene.
Medium: what are they doing? Good for action between people.
Close-up: what does she feel? Save it for the moment that matters most.
Over the shoulder: we are with her, looking at something.
Bird's eye: she is small in a big place.

LIGHT
Warm evening light feels safe or nostalgic. Hard midday light feels exposed. One lamp in a dark room feels private.

PACE
Slow lets us feel. Fast makes us worry. Change the pace once, at the turn.

WORKED EXAMPLE: THE LAST PUFF-PUFF
Scene 1: wide, golden hour, slow.
Scene 2: close-up on the hand, slower still.
Scene 3: medium, evening lamps come on.
Scene 4: close-up on Ada's face. This is our big close-up.
Scene 5: medium, morning light, a little faster.

STAYING CONSISTENT
1. Put the full look in the character card, not in the scene.
2. Never change her clothes unless the story does.
3. Name the place the same way every time: "Grandmother's wooden stall under a blue umbrella".

YOUR TURN (8 minutes)
Give each of your scenes a shot size, a time of day and a pace. You get one big close-up. Where will you spend it?
`,
        }),
        lesson({
          title: '3.3 Lab: build your scenes',
          summary: 'Create the story, set the characters, and make a picture for each scene.',
          learningObjectives: ['Turn a written plan into scene cards', 'Choose the best picture for each scene'],
          estimatedMinutes: 50,
          lessonType: 'LAB',
          lessonContent: `
STEP 1. STORY (10 minutes)
1. Start a new story in Story Playground and choose a style.
2. Type your idea with names, place and problem. Answer the questions and press Create My Story.
3. Press Edit Story and bring it back to your own plan. Your plan is the boss.

STEP 2. CHARACTERS (10 minutes)
Fill in each character's card: visual description, one personality trait, what she wants, what she fears.

Example: "Ada, 8, small, deep brown skin, two puffs of hair with red bobbles, faded green school dress, sugar on her fingers."

STEP 3. SCENES (10 minutes)
Open the story in the workspace and go to Scenes. Use Edit Scene to match each scene to your plan. Set emotion, camera, time of day, weather and pace.

STEP 4. PICTURES (20 minutes)
1. Make the picture for the scene with your big close-up first. If she looks right there, carry on.
2. Make the rest, one at a time.
3. In Assets, compare versions, read the review, and press Set as Active on the one you want.

USING CREDITS WELL
Plan for one picture per scene and two spare. If a picture is wrong, change the words before you regenerate. The same words often bring back the same mistake.

FINISHED EARLY?
Open Storybook and read your story page by page to a classmate.
`,
        }),
        lesson({
          title: '3.4 Lab: voice, music and film',
          summary: 'Put the scenes in order, add narration and music, and build the movie.',
          learningObjectives: ['Time a sequence', 'Add narration and music', 'Render and download a short film'],
          estimatedMinutes: 40,
          lessonType: 'PRODUCTION',
          lessonContent: `
WRITE FOR THE EAR FIRST (8 minutes)
Say what the picture cannot. If we can see Ada take the puff-puff, do not say "Ada took the puff-puff". Say: "Grandmother always kept one back. I never asked who for."

Read it aloud with a timer. Around two short sentences for each scene is plenty.

STEP 1. SEQUENCE (8 minutes)
Open the Sequence tab. Check the order. Give quiet scenes a little longer and quick ones a little less. Aim for 30 to 45 seconds in total. Watch the preview.

STEP 2. AUDIO (12 minutes)
1. Open the Audio tab and add a Narration track.
2. Add a cue to the track, type your line, pick a voice, and press Generate narration. Listen to it before you do the next one.
3. Add a Music track. Describe the feeling and the instruments, for example "soft thumb piano, warm, slow, no singing". Press Generate music.
4. Turn the music down until every word is clear.

If narration or music is switched off for your account, your instructor will tell you. Carry on with a silent film or the Storybook. Both count.

STEP 3. FILM (12 minutes)
1. Open the Film tab and read Preflight. Fix anything it names.
2. Check the price on the button and press Build Movie.
3. When it is ready, watch it all the way through, then download the MP4.

SHORT OF TIME?
Hand in your Storybook now and build the movie at home.
`,
        }),
        lesson({
          title: '3.5 Story circle',
          summary: 'A small screening, and what to bring to the UGC class.',
          learningObjectives: ['Describe the effect of a story choice', 'Plan a revision'],
          estimatedMinutes: 15,
          lessonType: 'CRITIQUE',
          lessonContent: `
STORY CIRCLE (10 minutes)
In groups of four, play your film or read your Storybook. Say nothing first. Then each listener finishes one of these:
- "I leaned in when..."
- "I was not sure why..."
- "The picture I will remember is..."

HOMEWORK (1 to 2 hours)
Finish Assignment 3: your story film or Storybook, with a short note about one choice you made and why.

BRING TO CLASS 4
- One thing you really use and could talk about honestly: an app, a food, a place, a tool.
- Your phone, charged, with some free space.

CHECK YOURSELF
- Does every scene have a job?
- Does my main character look like the same person throughout?
- Can I hear every word over the music?
`,
        }),
      ],
    },
    {
      title: 'Class 4: Raivstream for UGC',
      description: 'User-generated style videos: honest scripts, phone footage, AI clips, and clear labels.',
      lessons: [
        lesson({
          title: '4.1 What UGC is, and why it works',
          summary: 'UGC feels like a friend talking. It only works if it is true.',
          learningObjectives: ['Explain what makes UGC different from an advert', 'Know the disclosure rules this course follows'],
          estimatedMinutes: 25,
          lessonType: 'CLASSROOM',
          lessonContent: `
WHAT IT IS
UGC means user-generated content: a real person showing something she uses, in her own way. Brands pay creators to make it because people trust a person more than a poster.

ADVERT: polished, speaks for the brand, "Order today".
UGC: natural, speaks for herself, "Here is what happened when I tried it".

THE FIVE COMMON SHAPES
1. Problem and fix. "My charger kept dying. Then I found this."
2. First try. We see your real reaction.
3. How I use it. Three quick steps.
4. A day with it.
5. Three things I wish I knew.

THE RULES IN THIS CLASS
1. Only say you used it if you used it.
2. If you were paid or given it free, say so at the start: "This was a gift from..." or "Ad".
3. If a person, voice or scene was made with AI, label it: "Made with AI".
4. Never make an AI person pretend to be a real customer.
5. Say one honest limit. It makes the rest easier to believe.

Platforms and countries have their own rules about paid posts and AI labels. Check the ones that apply where you post.

PAIR TASK (8 minutes)
Think of a creator you trust. What does she do that makes you believe her? Write down three things you could do too.
`,
        }),
        lesson({
          title: '4.2 The UGC script',
          summary: 'Hook, moment, proof, honest note, next step.',
          learningObjectives: ['Write a 20 to 30 second UGC script', 'Plan which shots are filmed and which are made with AI'],
          estimatedMinutes: 30,
          lessonType: 'CLASSROOM',
          lessonContent: `
FIVE LINES
1. HOOK. The first two seconds. Start in the middle.
2. MOMENT. What happened to you.
3. PROOF. Show it working.
4. HONEST NOTE. Who it is not for, or what you would change.
5. NEXT STEP. What to do if they want it.

WORKED EXAMPLE: A MEAL PREP BOX (about 25 seconds)
Hook: "I used to spend more on lunch than on transport."
Moment: "So on Sunday I cooked once and packed five of these."
Proof: "It is Wednesday. Look, the stew has not leaked into my bag."
Honest note: "They are not small. You need space in the fridge."
Next step: "The size I use is in my caption."

THE SHOT LIST
For each line, decide: film it, or make it?

FILM on your phone anything that is proof. The real box. The real bag. Your real face.
MAKE with AI anything that sets a mood or shows an idea. A crowded bus at sunrise. Coins turning into a sandwich.

Never use an AI picture as proof.

Hook: film, you to camera.
Moment: film, packing the boxes.
Proof: film, opening the bag.
Honest note: film, the full fridge.
Between hook and moment: make, a 4 second clip of a busy lunch queue.

YOUR TURN (15 minutes)
Write your five lines about the thing you brought. Say them aloud. Cut every word you would not say to a friend. Mark each line FILM or MAKE.
`,
        }),
        lesson({
          title: '4.3 Lab: make a cutaway clip',
          summary: 'One picture, then one short clip, in AI Studio.',
          learningObjectives: ['Generate a starting picture', 'Animate it into a 4 or 5 second clip', 'Use Director to improve a prompt'],
          estimatedMinutes: 45,
          lessonType: 'LAB',
          lessonContent: `
A cutaway is a short clip that covers a join or shows an idea. You need one, 4 or 5 seconds long.

STEP 1. THE PICTURE (15 minutes)
1. Open Create, then AI Studio, and choose Image.
2. Choose the tall 9:16 format.
3. Write: subject, place, light, camera. No brand names, no words on signs.

Example: "A long lunch queue at a busy Lagos food counter at midday, seen from behind, warm sunlight through steam, handheld phone photo, natural colours, no text."

4. Generate, and look closely. Would it pass as part of your day?

STEP 2. SEND IT TO VIDEO (5 minutes)
Under the finished picture, press Animate this. AI Studio switches to Video with your picture ready as the first frame.
Would your own photo work better? Choose Video, then Upload a picture. On a phone you can also press Take a photo.

STEP 3. THE CLIP (20 minutes)
1. Check that the picture you chose is showing.
2. Set the length to 4 or 5 seconds. Each second costs credits, and the price on the button changes as you move the slider.
3. Describe movement only. The picture already shows the rest.

Example: "The queue shuffles forward one step. Steam drifts. The camera sways slightly, like someone waiting. Quiet chatter."

4. Generate. It can take several minutes. Rehearse your script while you wait.

WANT A BETTER PROMPT?
Open Director. Describe the scene in plain words, set one scene and One continuous take, choose the Raivstream AI Studio length, and send the result to AI Studio. If it feels wrong, press a note such as "Too floaty". You will still need a starting picture.

STEP 4. DOWNLOAD (5 minutes)
Press Download and keep the clip with your phone footage.
`,
        }),
        lesson({
          title: '4.4 Lab: film, join and upload',
          summary: 'Record your lines, put the pieces together, and add the right label.',
          learningObjectives: ['Film clear phone footage', 'Assemble a UGC video', 'Label AI and paid content'],
          estimatedMinutes: 45,
          lessonType: 'PRODUCTION',
          lessonContent: `
STEP 1. FILM (20 minutes)
- Hold the phone upright and wipe the lens.
- Face a window. Do not stand with it behind you.
- Get close. Phones hear badly from far away.
- Film each of your five lines as its own clip. Do two takes, then move on.
- Check what is behind you: no letters, screens, street signs, school or work names, and no one who has not agreed.

STEP 2. JOIN (15 minutes)
1. Open Create, then Upload a video. Upload your phone clips and untick Public on each, so they stay out of the feed.
2. Open Create, then UGC video. Type your five lines and choose a video for each.
3. Put your cutaway in Extra shot, between hook and moment.
4. Set the start and end of each clip, so the silence is cut.
5. Keep the captions on. Many people watch without sound. 20 to 30 seconds is right.

STEP 3. LABEL (3 minutes)
Under Be open about it, answer what is true. Raivstream writes the label on the video for you:
- "Includes clips made with AI."
- "Gift from..." or "Ad for...", if it was.
Then press Make the video. It can take a few minutes.

STEP 4. HAND IN OR PUBLISH (7 minutes)
To hand it in, choose it in the assignment. You do not need to publish it.
To publish it, press Download, then open Create and Upload a video. It should be upright and 15 to 60 seconds long. Add a title and a description with your label. Publishing puts it where other people can see it, so watch it once more first.

A GOOD TITLE
Say what she will find out: "Did my lunch boxes survive the bus?" is better than "Meal prep vlog".
`,
        }),
        lesson({
          title: '4.5 Would you believe her?',
          summary: 'Trust check, homework, and preparing for your avatar.',
          learningObjectives: ['Test a UGC video for trust', 'Prepare a photo and script for Class 5'],
          estimatedMinutes: 15,
          lessonType: 'CRITIQUE',
          lessonContent: `
TRUST CHECK (10 minutes)
Swap videos with a partner. Mark each one yes or no:
1. The first two seconds made me stay.
2. I saw proof, not only words.
3. I heard one honest limit.
4. I could tell what was made with AI.
5. It sounded like her, not like a poster.

HOMEWORK (about 1 hour)
Finish Assignment 4: your UGC video, your five line script and your label.

PREPARE FOR CLASS 5
1. A photo of YOU, alone, facing the camera, in daylight, with nothing covering your face. Choose one you would be happy for strangers to see.
2. A 10 to 15 second script in your own voice.
3. A laptop if you can bring or share one.

You never have to use your own face in this course. If you prefer, you can use an invented presenter for all of Class 5 and receive full marks.
`,
        }),
      ],
    },
    {
      title: 'Class 5: Yourself as an AI Avatar',
      description: 'Put yourself in a generated film, make your picture speak in your own voice, and keep control of your likeness.',
      lessons: [
        lesson({
          title: '5.1 Your face, your rules',
          summary: 'What an AI avatar is, and the decisions to make before you upload anything.',
          learningObjectives: ['Decide what you are comfortable making', 'Explain consent for faces and voices', 'Know what to do if someone misuses your image'],
          estimatedMinutes: 25,
          lessonType: 'CLASSROOM',
          lessonContent: `
TWO WAYS TO APPEAR
Route A, IN A FILM: Raivstream uses your photo as a reference and makes new scenes with a person who resembles you.
Route B, TALKING: one picture speaks with the voice you recorded.

Neither is a perfect copy. Expect a likeness, and check every picture.

THREE RULES
1. MY FACE, OR A CLEAR YES. Never use a friend, an ex, a celebrity or anyone else without her or his agreement to this exact use.
2. MY VOICE, MY WORDS. Record yourself. Never make someone appear to say something they did not agree to say.
3. LABEL IT. "This is me, made with AI."

BEFORE YOU UPLOAD
Your photo and recording are stored privately. They have no public web address, and Raivstream makes a link that expires when the AI needs to read them. The AI service does receive a copy, and the finished video is not private in the same way: anyone who has its link can open it. So:
- Use a photo you would be comfortable posting publicly.
- No school, uniform, name badge, house number or child in the picture.
- Do not upload your photo to unknown "free image link" websites.
- You can take it back. On the Avatar page, Delete all my uploads removes every photo and recording you uploaded for Avatar and AI Studio. It does not remove finished videos, pictures you added to a New film, or a copy the AI service already has.

DECIDE NOW, IN WRITING (5 minutes, private)
I am happy for my AI self to...
I will never let my AI self...
People who may see it are...

IF SOMEONE MISUSES YOUR IMAGE
Save the evidence: screenshots, links and dates. Report it to the platform. Tell someone you trust. If there are threats, blackmail or sexual images, get help from the police or a women's support organisation. It is not your fault.

YOU CAN SAY NO
Using an invented presenter earns full marks. Nobody has to explain why.
`,
        }),
        lesson({
          title: '5.2 Lab: photo, script and voice',
          summary: 'Three good ingredients make a good avatar.',
          learningObjectives: ['Take a usable reference photo', 'Write a script for speaking', 'Record clean audio under 15 seconds'],
          estimatedMinutes: 30,
          lessonType: 'LAB',
          lessonContent: `
THE PHOTO (10 minutes)
- Face a window. Even light, no harsh shadow.
- Look at the camera, mouth closed, relaxed.
- Head and shoulders, with space above your hair.
- No sunglasses, no filter, no one else in the picture.
- Plain background and plain top.

Work in pairs and take five each. Choose the one that looks most like you on an ordinary good day.

THE SCRIPT (10 minutes)
10 to 15 seconds is about 25 to 35 words. One idea only.

Example, a stylist:
"Hi, I'm Zuri. I do knotless braids that are kind to your edges. If you have never had them before, start with medium size. Message me and I will tell you what to bring."

Example, a savings tip:
"Every time I buy lunch, I move fifty naira into a second account. It feels like nothing. By December it paid for my hair."

Read it aloud. Wherever you trip, change the words.

THE VOICE (10 minutes)
1. Use the voice recorder on your phone.
2. Go somewhere soft and quiet. A room with curtains, or a parked car.
3. Hold the phone a hand's width from your mouth.
4. Leave half a second of silence at the start, then speak as if to one friend.
5. Smile. We can hear it.

Keep it to 15 seconds. An avatar is charged for every second of your recording, so a shorter one costs less. The limit is 60 seconds and 10 MB. MP3, WAV and M4A files work.
`,
        }),
        lesson({
          title: '5.3 Lab: put yourself in a film',
          summary: 'Route A: use your photo as the reference for a short generated film.',
          learningObjectives: ['Write a brief that asks for your likeness', 'Check likeness scene by scene'],
          estimatedMinutes: 45,
          lessonType: 'PRODUCTION',
          lessonContent: `
STEP 1. THE BRIEF (10 minutes)
Say "Use a photo of me" so Raivstream asks for it.

Example, introducing yourself:
${EX.selfIntroBrief}

Example, teaching something:
${EX.selfLessonBrief}

Keep it to one place, one outfit and one action. The more the scene changes, the harder it is to keep your likeness.

STEP 2. BUILD (10 minutes)
1. Open Create, then New film. Paste your brief and press Interpret.
2. When it asks for a reference photo, press Choose a reference photo and pick yours. If you are using an invented presenter, choose "Use a fictional character instead".
3. Press Build this, then Build the production plan.
4. Read the plan. Would you be happy to be seen doing this? If not, change it now.
5. Approve the preview.

STEP 3. PRODUCE (20 minutes, mostly waiting)
Check the price and your credits, then press Produce. When the pictures appear, look at each one:
- Is this recognisably me?
- Are my skin tone, hair and age right?
- Is my body shown the way I am comfortable with?

You are allowed to reject it for any reason. If your skin has been lightened or your features changed, that is a fault in the tool and not in you. Tell your instructor so it can be reported.

In the Director box you can ask: "Keep her deep brown skin and short natural hair exactly as in the reference photo."

STEP 4. SAVE (5 minutes)
Press Download under the finished film. Do not press Publish to Feed today: decide that in lesson 5.5. If a scene does not look like you, cut it out on your phone later.
`,
        }),
        lesson({
          title: '5.4 Lab: make your picture speak',
          summary: 'Route B: a talking avatar with your own recorded voice.',
          learningObjectives: ['Create a talking avatar', 'Match the length of a recording to the budget', 'Check lip sync and meaning'],
          estimatedMinutes: 35,
          lessonType: 'PRODUCTION',
          lessonContent: `
This is the most expensive button in the course. Prepare first and press once.

STEP 1. THE PICTURE (10 minutes)
Use the photo you prepared in lesson 5.2. Your face should be large, well lit and looking at the camera.

Using an invented presenter? Make one in AI Studio: "Head and shoulders portrait of a woman in her twenties, deep brown skin, braided hair, plain green top, facing the camera, mouth closed, soft window light, plain wall." Then press Download.

STEP 2. THE VOICE (5 minutes)
Open Create, then Avatar. Press Upload a picture, or Take a photo on a phone. Then choose your recording. To use the same photo next time, tick the sentence under it and press Save as My avatar. This is optional, only for a photo of yourself, and you can delete it whenever you like.

STEP 3. CHECK, THEN PRESS (15 minutes)
1. Wait while Raivstream measures your recording.
2. Read the price on the button and check your balance. If it is too much, record a shorter version.
3. Read the consent sentence. Tick it only if it is true.
4. Generate. It usually takes 45 to 90 seconds.

WHAT TO EXPECT
Your recording drives the mouth and face. You cannot ask for a walk, a gesture or a new background here. If you want movement, use Route A and cut to it.

STEP 4. WATCH IT THREE TIMES (5 minutes)
First for the mouth. Then for the eyes. Then for the meaning: would I say this, in this way?
Download it. Keep it private unless you decide to publish.

IF IT IS REFUSED
Raivstream checks the picture and the recording before it charges you. Read the message. Common reasons are a file type it does not take, a file over 10 MB, or audio that is too long.
`,
        }),
        lesson({
          title: '5.5 Showcase and what comes next',
          summary: 'Present your portfolio, keep control of your likeness, and plan your next three videos.',
          learningObjectives: ['Present finished work', 'Label AI work clearly', 'Make a realistic plan after the course'],
          estimatedMinutes: 30,
          lessonType: 'CRITIQUE',
          lessonContent: `
SHOWCASE (18 minutes)
Each student shows ONE piece from the five classes, up to one minute, and says:
1. Who it is for.
2. One choice I am proud of.
3. What I would do next time.

Ask before you photograph or record anyone's screen or face today.

BEFORE YOU PUBLISH YOUR AI SELF
- Did I label it?
- Does it say anything I would not say?
- Does it give away where I live, work or study?
- Would I still be comfortable if it were shared somewhere else?

YOUR NEXT THREE VIDEOS (7 minutes)
Write one line for each:
1. An advert or UGC video for someone who has agreed.
2. A story only you can tell.
3. Something you can teach in 15 seconds.

Put a date beside the first one and tell a partner.

FINAL ASSIGNMENT
Finish Assignment 5: your avatar video or film, your script, your label, and a short reflection.

WHAT YOU CAN DO NOW
Five classes ago you had an idea. Now you can shape it into beats, describe it so a machine can picture it, sell something honestly, tell a story in scenes, earn trust on camera, and decide how your own face is used.
`,
        }),
      ],
    },
  ],
  /**
   * One assignment per class. `lessonTitle` ties it to the class's closing lesson.
   * `requiredWorkspaceStage` is set only where the work lives in a Story Workspace project; the others are handed in as a
   * video and a note, because films from New film, AI Studio, Avatar and phones are not Story Workspace projects.
   */
  assignments: [
    {
      title: 'Assignment 1: My First Story',
      lessonTitle: '1.5 Show, listen, improve',
      brief: 'Hand in a Story Playground story with five clear beats, one well described main character and two scene pictures.',
      instructions: `Attach your Story Playground project. In the notes box, paste:
1. Your one sentence story: [Name] wants [something], but [problem].
2. Your five beats, one line each.
3. One thing you changed after feedback, and why.`,
      deliverableType: 'STORY_IDEA',
      requiredWorkspaceStage: 'STORY_IDEA',
      maximumScore: 100,
      rubric: [
        { id: 'person-want-problem', title: 'Person, want, problem', maximumPoints: 30, description: 'We know who she is, what she wants and what is in the way.', orderIndex: 1 },
        { id: 'five-beats', title: 'Five beats', maximumPoints: 30, description: 'Hook, want, problem, turn and ending are all there, and can be seen or heard.', orderIndex: 2 },
        { id: 'character', title: 'Character description', maximumPoints: 20, description: 'Exact enough that a stranger could pick her out.', orderIndex: 3 },
        { id: 'revision', title: 'Improvement', maximumPoints: 20, description: 'One clear change with a reason.', orderIndex: 4 },
      ],
    },
    {
      title: 'Assignment 2: A 15 Second Advert',
      lessonTitle: '2.5 Advert screening',
      brief: 'Hand in a finished advert of about 15 seconds with a hook, a benefit and a call to action.',
      instructions: `Choose your advert under Your video. In the notes box, paste:
1. Your final Hook, Benefit and CTA.
2. The three hooks you wrote, and why you chose one.
3. Say whether the product is real or invented. If it belongs to someone else, confirm that they agreed.`,
      deliverableType: 'ADVERT',
      requiredWorkspaceStage: null,
      maximumScore: 100,
      rubric: [
        { id: 'hook', title: 'Hook', maximumPoints: 25, description: 'Opens on the viewer and her problem, not on the product.', orderIndex: 1 },
        { id: 'benefit', title: 'Benefit', maximumPoints: 25, description: 'Says what changes for the viewer.', orderIndex: 2 },
        { id: 'cta', title: 'Call to action', maximumPoints: 15, description: 'Names an action and where to take it.', orderIndex: 3 },
        { id: 'pictures', title: 'Pictures tell it', maximumPoints: 20, description: 'Makes sense with the sound off.', orderIndex: 4 },
        { id: 'honesty', title: 'Honesty', maximumPoints: 15, description: 'Claims can be proved and permissions are clear.', orderIndex: 5 },
      ],
    },
    {
      title: 'Assignment 3: A Short Story in Scenes',
      lessonTitle: '3.5 Story circle',
      brief: 'Hand in a short story of four to six scenes as a film or a Storybook.',
      instructions: `Attach your Story Playground project. If you built the film, choose it under Your video too. A Storybook on its own can still earn full marks. In the notes box, paste:
1. Each scene's job, one line each.
2. One choice you made about a shot, light, sound or pace, and what you wanted us to feel.`,
      deliverableType: 'STORYBOOK',
      requiredWorkspaceStage: 'STORYBOOK',
      maximumScore: 100,
      rubric: [
        { id: 'scenes', title: 'Scenes with a job', maximumPoints: 30, description: 'Each scene changes something and nothing is wasted.', orderIndex: 1 },
        { id: 'consistency', title: 'Consistency', maximumPoints: 20, description: 'People, clothes and places stay the same unless the story changes them.', orderIndex: 2 },
        { id: 'direction', title: 'Direction', maximumPoints: 25, description: 'Shot, light, pace or words are chosen for a reason the student can explain.', orderIndex: 3 },
        { id: 'ending', title: 'Ending', maximumPoints: 25, description: 'We can see what has changed.', orderIndex: 4 },
      ],
    },
    {
      title: 'Assignment 4: A UGC Video',
      lessonTitle: '4.5 Would you believe her?',
      brief: 'Hand in a 20 to 30 second UGC video about something you really use, with real proof and an honest label.',
      instructions: `Choose your video under Your video. If you edited it on your phone, upload it first. In the notes box, paste:
1. Your five lines: hook, moment, proof, honest note, next step.
2. Which shots you filmed and which were made with AI.
3. Your label, exactly as viewers see it.`,
      deliverableType: 'FINAL_VIDEO',
      requiredWorkspaceStage: null,
      maximumScore: 100,
      rubric: [
        { id: 'hook', title: 'First two seconds', maximumPoints: 20, description: 'Gives a reason to stay.', orderIndex: 1 },
        { id: 'proof', title: 'Proof', maximumPoints: 25, description: 'We see the real thing working. AI is not used as proof.', orderIndex: 2 },
        { id: 'voice', title: 'Her own voice', maximumPoints: 20, description: 'Sounds like a person talking to a friend.', orderIndex: 3 },
        { id: 'label', title: 'Honesty and labels', maximumPoints: 20, description: 'Has one honest limit, and AI or paid content is labelled.', orderIndex: 4 },
        { id: 'craft', title: 'Clear picture and sound', maximumPoints: 15, description: 'Upright, well lit and easy to hear.', orderIndex: 5 },
      ],
    },
    {
      title: 'Assignment 5: My AI Self',
      lessonTitle: '5.5 Showcase and what comes next',
      brief: 'Hand in a talking avatar or a short film featuring you, or an invented presenter, with a script, a label and a reflection.',
      instructions: `Choose your avatar or film under Your video. You do not need to publish it. In the notes box, paste:
1. Your script.
2. Your label, for example "This is me, made with AI".
3. A short reflection of about 100 words: what looks like you, what does not, and one rule you will keep for your AI self.

If you used an invented presenter, reflect on how you made her believable. The marks are the same.`,
      deliverableType: 'FINAL_VIDEO',
      requiredWorkspaceStage: null,
      maximumScore: 100,
      rubric: [
        { id: 'consent', title: 'Consent and label', maximumPoints: 25, description: 'Uses only her own or an invented likeness and voice, and is clearly labelled.', orderIndex: 1 },
        { id: 'script', title: 'Script', maximumPoints: 25, description: 'One idea, in natural words, in 10 to 15 seconds.', orderIndex: 2 },
        { id: 'craft', title: 'Picture and voice', maximumPoints: 25, description: 'Clear picture, clean recording, and a take that was checked before it was handed in.', orderIndex: 3 },
        { id: 'reflection', title: 'Reflection', maximumPoints: 25, description: 'Specific about what worked and how she will control her likeness.', orderIndex: 4 },
      ],
    },
  ],
};
