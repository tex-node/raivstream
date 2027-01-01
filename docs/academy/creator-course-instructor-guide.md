# Creator Course: instructor guide

Five classes of 2 to 3 hours for young adult women (18 and over) who are new to AI video. Students read the lessons in Raivstream Academy. This guide is for the person teaching.

The lessons, worked examples, assignments and rubrics live in [creatorAcademyTemplate.ts](../../packages/api/src/lib/creatorAcademyTemplate.ts).

## Set up the course

1. Open **Academy**, then press **Create the Creator Course (5 classes)**.
2. Open **Academy > Classes** (`/academy/classes`), choose the course, name your cohort and press **Create**.
3. Open the class and press **Add Template Assignments**. It adds all five assignments, published. Pressing it again adds only what is missing.
4. Set a due date on each assignment from its own page.
5. Share the invite code. Students join from **Academy**.

## Before Class 1: a full rehearsal

The lessons were written from the app's code, and the examples are tested against its rules. **No paid generation was run while writing them.** Do each lab yourself, on the live site, with a student-level account. Write down what it cost and how long it took.

Check these in particular:

| Check | Why |
|---|---|
| New film, Director, narration and music are switched on | Each depends on server settings. Narration, music and movies also need credit prices. Check that `/admin/credits` lists all three. |
| The price on every paid button, against the credits actually taken | See the budget below. |
| Uploading a picture and taking a photo work on your students' phones | Classes 4 and 5 depend on it. |
| The reference photo gives a fair likeness, including on deep skin tones | Class 5 depends on it. Test with willing adults. |
| Several people generating at once on your internet connection | Waiting is the main risk to your timing. |

If a check fails, use that class's backup below.

## Credits

These are the default prices in the code. An admin can change them, so trust the live price.

| Item | Default credits |
|---|---:|
| One picture in AI Studio | 80 |
| 5 second clip in AI Studio at the standard size | 640 |
| New film, 15 second brief (four 4 second scenes) | 1,600 |
| New film, no length in the brief (about 60 seconds) | 5,120 |
| One 4 second film scene made again | 400 |
| Talking avatar, for each second of the recording | 225 |
| Talking avatar, 15 second recording | 3,375 |

Planning figure for each student, with one attempt at each main task:

| Class | Work | Credits |
|---|---|---:|
| 1 | 2 pictures in class, 2 for homework | 320 |
| 2 | One 15 second advert, one scene remade | 2,000 |
| 3 | 7 pictures. Voice, music and movie prices are extra | 560 |
| 4 | 1 picture and one 5 second clip | 720 |
| 5 | One 15 second film and one 15 second avatar | 4,975 |
| | **Total before voice, music, movie and retries** | **8,575** |

Allow about 10,000 for each student. The 10,000 credit package is listed at ₦8,000.

**To spend less:** work in pairs in Classes 2, 4 and 5, or let students choose either the film or the avatar in Class 5. An 8 second avatar recording costs 1,800 instead of 3,375.

**Every film brief must state its length.** Without one, the film runs for about a minute and costs 5,120 credits.

## Run sheets

Times are teaching time. Add one 10 minute break before the main lab.

### Class 1: Storytelling and Raivstream (155 min)

| Min | Lesson |
|---:|---|
| 25 | 1.1 What makes someone keep watching |
| 35 | 1.2 The five beats |
| 25 | 1.3 Finding your way around Raivstream |
| 50 | 1.4 Lab: from idea to illustrated story |
| 20 | 1.5 Show, listen, improve |

- **Prepare:** student accounts, credits, one finished story to show.
- **Agree together:** we ask before filming each other, we comment on the work and not on looks, and nobody has to show her face.
- **Common problem:** a topic with no problem in it. Ask "What could go wrong?"
- **Backup:** write the five beats on paper and draw the scenes.

### Class 2: Adverts (160 min)

| Min | Lesson |
|---:|---|
| 35 | 2.1 Hook, benefit, call to action |
| 15 | 2.2 Honest adverts |
| 20 | 2.3 Writing a brief Raivstream understands |
| 70 | 2.4 Lab: make your 15 second advert |
| 20 | 2.5 Advert screening |

- **Prepare:** one finished advert, a few product photos you have permission to use.
- **Timing:** have everyone press Produce by minute 100.
- **Film length:** a 15 second brief makes a 16 second film, because each of the four scenes needs at least 4 seconds. Check the length and price on the plan before anyone presses Produce.
- **Common problem:** the hook names the product. Ask "What is she worried about before she has heard of you?"
- **Backup:** students act the three beats while a partner films, and you show your finished advert.

### Class 3: Short stories (160 min)

| Min | Lesson |
|---:|---|
| 30 | 3.1 From memory to scenes |
| 25 | 3.2 Directing with pictures |
| 50 | 3.3 Lab: build your scenes |
| 40 | 3.4 Lab: voice, music and film |
| 15 | 3.5 Story circle |

- **Prepare:** one finished story film and its Storybook.
- **Take care:** memories can be painful. Say that students choose what to share, and that invented stories are just as good.
- **Common problem:** the character changes between pictures. Move her full description into the character card.
- **Backup:** the Storybook is a complete piece of work without voice or film.

### Class 4: UGC (160 min)

| Min | Lesson |
|---:|---|
| 25 | 4.1 What UGC is, and why it works |
| 30 | 4.2 The UGC script |
| 45 | 4.3 Lab: make a cutaway clip |
| 45 | 4.4 Lab: film, join and upload |
| 15 | 4.5 Would you believe her? |

- **Prepare:** a free phone video editor, quiet corners for filming.
- **Know the rules:** check the current rules on paid posts and AI labels for the platforms and country your students use. The lesson teaches good habits. It is not legal advice.
- **Common problem:** it sounds like an advert. Ask her to tell you about it with the phone down, then film that.
- **Backup:** film everything on phones and leave out the AI clip.

### Class 5: Yourself as an AI avatar (165 min)

| Min | Lesson |
|---:|---|
| 25 | 5.1 Your face, your rules |
| 30 | 5.2 Lab: photo, script and voice |
| 45 | 5.3 Lab: put yourself in a film |
| 35 | 5.4 Lab: make your picture speak |
| 30 | 5.5 Showcase and what comes next |

- **Showcase timing:** 18 minutes fits about 12 one-minute pieces. With a larger class, use two rooms.
- **Consent:** offer the invented presenter to everyone at the start, before anyone has to ask.
- **Privacy:** uploaded photos and recordings are private and open only through links that expire. The AI service receives a copy, and a finished video opens for anyone who has its link. Say so plainly before anyone uploads. This is true only once private storage is set up and older uploads are moved. Check with whoever runs the release.
- **Support:** have the contact details of a local women's support organisation ready for lesson 5.1.
- **Common problem:** the skin is lightened or features change. Call it a fault in the tool, remake it with the exact words from the lesson, and report it.
- **Backup:** use an invented presenter for the whole class, or show your own avatar and have students write and record their scripts.

## Marking

Each assignment has a 100 point rubric that students can see. Mark the thinking, not how polished the AI output looks, because students cannot fully control that.

Students choose a finished Raivstream video under **Your video** and add notes. It plays on the submission page, and you can watch it even if it is not public. A phone video is uploaded to Raivstream first. A pasted link still works for anything else. Story work is handed in by attaching the Story Playground project, and you can read the story and see its pictures on the same page.

If a student deletes a video after handing it in, you can no longer play it, so mark the work before asking anyone to tidy up.

## Product gaps

The lessons work around several unfinished features. The development list, with the lesson each one affects, is in the development team's gap list. When a gap closes, update the lesson named there.

**Prices may change.** The development team has recommended new credit prices. If they are adopted, redo the budget above before you sell or give out credits.
