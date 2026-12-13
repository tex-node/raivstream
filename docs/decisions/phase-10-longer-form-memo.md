# Phase 10 memo — longer-form generation

**Date:** 2026-12-13 · **Status:** decision memo, no build · **Author:** engineering, for the operator

Phase 10 in [`rushfeature.md`](../rushfeature.md#phase-10--longer-form-video) says the first deliverable is a memo, not a
build, and names three decisions that must be answered first. This is that memo. It answers them, names the economics that
the plan did not price, and recommends a sequence that does not require the realtime provider to start.

Facts here are marked **measured** (a run in this repo or a probe against the live system) or **reported** (from the plan's
author, not independently verified here). Nothing in this memo has been built.

---

## 1. What exists today (measured)

| property | value | source |
|---|---|---|
| shot length | 5–6 s, three shots per scene | `packages/api/src/lib/creative/production/plan.ts:82` (`SHOT_DURATIONS`) |
| scene length | ~15 s | scene = 3 shots |
| scenes per plan | 3–6, fixed templates | `plan.ts` scene templates |
| measured 60 s film | 4 scenes, **62.43 s** output, 280 credits/scene (1,120 total) | production run, 2026-11 |
| assembly | one ffmpeg pass, wall clock capped **3–10 min** | `packages/api/src/lib/creative/output/render.ts:106-111` |
| credit ceiling | hardcoded **1,000** in `produce` | `packages/api/src/lib/creative/production/runner.ts:211` |
| narration | **not wired** (a standalone `scripts/elevenlabs-tts.ts`, nothing calls it) | repo |
| credits ↔ money | **₦1,000 = 1,000 credits**, i.e. 1 credit = ₦1 | `apps/web/src/lib/paystack.ts:5` |

So a "feature" today is impossible three times over: the planner cannot express more than six scenes, the assembler cannot
survive more than ~5 minutes of footage inside its wall-clock cap, and the credit ceiling is a constant.

## 2. The realtime provider facts (reported)

The plan records three measured facts about a provider offering realtime sessions: a **15-minute session**, **~$0.05 per
second**, and **live prompts plus mid-generation keyframes**. The provider is not named in the plan; §5 lists it as a probe.

At $0.05/s a session costs **$3 per minute** and **$45 for fifteen minutes**. That number drives everything below.

## 3. Decision 1 — does the take model survive?

**Today's take model is a shot:** a prompt, a provider job, one clip, an asset row, a score from the critic. It survives
because it is the unit that can be regenerated, compared and billed.

A continuous session has no shot boundary. Two coherent answers:

- **A. Session as one take.** The 15-minute session is a single unit. Regeneration means re-running the session — up to $45
  and fifteen minutes per retry. The per-shot machinery (Phase 4) becomes dead for this path.
- **B. Takes as time ranges inside a session.** A take is `(sessionId, startMs, endMs)`. The editorial unit survives (a
  range can be selected, ordered, and referenced by the EDL), but a range cannot be re-rendered on its own: a change near
  the start invalidates everything after it in that session. The range is a *slate*, not an independent take.
- **C. Hybrid.** Realtime sessions only where continuity is the point (a long take, a dialogue scene, a landscape); the
  existing 5–6 s clip path for anything that needs cutting, retaking or scoring.

**Recommendation: C, and within C, B.** The per-shot model is the only thing that has ever made retakes affordable; throwing
it away for the whole product to gain long sessions is a bad trade. A session is then a **slate**: a long continuous
recording that the EDL may reference by range, with the honest limitation that editing inside it is not possible without
regenerating the tail. That limitation is acceptable for the one thing sessions are good at — continuous action — and
unacceptable everywhere else, which is why C keeps the clip path.

## 4. Decision 2 — what is the credit rate per second?

This is the decision the plan frames as arithmetic on an existing rate, and it is not: **the existing rate cannot cover this
provider.**

- 1 credit = ₦1. Assuming ~₦1,500/USD, 1 credit ≈ **$0.00067**.
- Provider cost is **$0.05/s** = **75 credits per second** at parity.
- Today's clip path charges 280 credits per ~15 s scene ≈ **18.7 credits/s** — and that path uses a different, cheaper
  provider, so the comparison is only about magnitude.

At today's implied rate the platform would lose ~$0.049 per second, i.e. **~$45 on a single 15-minute session**.

**Recommendation: price realtime at 100 credits per second** (₦100/s, ~₦6,000/min, ~₦90,000 for a 15-minute session):
a ~33 % gross margin over provider cost, and high enough that the price itself discourages accidental long runs. That is
**~$60 for a 15-minute film** in generation alone, before credits for images, audio or editing. Whether a school or creator
will pay that is a product question this memo cannot answer, which is why §7 recommends proving the cheap path first.

Two rules that follow, whatever the number:

1. **The credit ceiling must become per-plan** (it is a constant 1,000 today). A long-film plan declares its own ceiling,
   derived from `seconds × rate`, and `produce` refuses a plan whose ceiling exceeds it.
2. **Pre-flight must show the money**, not the credits: a 15-minute request says "≈ ₦90,000 (≈ $60)" before the first
   second is generated.

## 5. Decision 3 — does the product want a live directing surface?

A live surface is a different product: an operator watching a session, typing prompts, setting keyframes, deciding when to
stop. It needs a low-latency channel, a session UI, and a human at the keyboard for fifteen minutes. "Render my film" is
asynchronous and cheap to staff; live supervision is neither.

**Recommendation: not in v1.** Expose **planned checkpoints** instead — the plan declares keyframe prompts at timestamps
(0:00, 2:30, 5:00 …), the provider receives them before the session starts, and no human is needed during the run. That
captures most of the value (mid-generation control) without building a control room. Revisit live supervision only after the
session path has real usage.

## 6. Architecture, given the ceilings

Long films need three changes regardless of provider, and two of them are useful without it:

1. **Chaptered production.** A long film is N chapters, each assembled and stored independently (the existing pipeline
   already produces a film per run). The film is the concatenation of chapters, assembled in a final pass that is short
   because it only concatenates.
2. **Chunked, resumable assembly.** Today one ffmpeg call must finish inside 10 minutes. Chaptered assembly keeps every call
   small; each chapter's render is a checkpoint, so a failure costs one chapter, not the film.
3. **A planner that can express length.** Templates are 3–6 scenes; a long-film plan needs a length target and a scene
   budget derived from it (e.g. 15 s/scene → 10 min = 40 scenes), with the same per-scene model underneath.

**Recommended first build (Phase 10.1): chaptered long films on the existing clip path.** No new provider, no new pricing
decision, no live surface. It answers "can we make a 10-minute film" with today's unit economics (~11,200 credits ≈ ₦11,200
for 10 minutes) and produces the chaptered assembler that a realtime path would need anyway.

## 7. What must be measured before the realtime path is scheduled

| probe | what it answers | cost | status |
|---|---|---|---|
| P1: one 3-minute session with 3 keyframe prompts | does keyframe control hold; real wall time and cost | ~$9 | **SUSPENDED** (operator, 2026-12-13) — deferred, not failed: the plan names no provider and no realtime credentials exist |
| P2: assemble 40 chapters into a 10-minute film | does chaptered assembly stay inside the wall cap; output duration delta | local, no provider | **PASSED 2026-12-13** (below) |
| P3: one session with a prompt change mid-run | does the provider honour live prompts, and what does the transition look like | ~$15 | **SUSPENDED** (operator, 2026-12-13) — same decision as P1 |

**P2 result (measured on the VPS, ffmpeg 6.1.1, real 640×360 H.264 chapters):** 40 chapters × 15 s, expected
**600.00 s**, measured **600.02 s**, delta **0.023 s** against a tolerance of **1.833 s** (one frame per join plus half a
second) — **PASS**. The concat itself took **9.2 s** of wall clock for ten minutes of footage, so the assembler's
10-minute cap is not remotely at risk even at the v1 ceiling; the 40 chapter files were 143.9 MB together. The probe used
the shipped `buildConcatList` / `buildConcatArgs` helpers, not a copy of them.

**P1 and P3 are suspended by the operator (2026-12-13), not blocked by a defect.** Nothing on our side is waiting for them:
they need a realtime provider choice and a key, and spending ~$24 to measure a provider we have not chosen is spend without
a decision. They stay defined and cheap so a decision can be tested the day it is made — the resume condition is a named
provider (or a real long-form customer), and the two probes then run in one sitting. Until then the realtime path stays
**unscheduled**, and the shipped chaptered path on the existing clip provider is what long-form means.

## 8. Recommendation

1. **Do not** build feature-length on realtime sessions yet.
2. **Do** build chaptered long films on the existing clip path (10.1): planner length target, chaptered assembly, per-plan
   credit ceiling, money in the pre-flight.
3. **P2 is done** (passed 2026-12-13). **P1/P3 are suspended** at the operator's direction; they resume when a provider is
   named or a long-form customer exists, and until then no realtime spend is scheduled.
4. **Do not** build a live directing surface. Planned checkpoints are the cheaper 80 %.
5. When the provider decision is made, price at **100 credits/second minimum** and show it in money before generation.

## 9. Risks

- **Spend.** A per-second provider with a fixed credit ceiling is an unbounded bill. The ceiling must be per-plan and the
  pre-flight must be in currency, not credits.
- **Storage.** A 15-minute 720p film plus its chapters is hundreds of MB in R2 per project; retention policy is not defined.
- **Audio.** No TTS is wired, so a long film is silent or carries provider-native audio. That is a product failure at
  feature length, not a detail.
- **Moderation.** Long content multiplies review cost; the current scanner inspects a thumbnail.
- **Editing.** A session is not scrubbable; edits near its start invalidate its tail. The EDL must model slates, not just
  clips, or the editor will lie about what it can change.
