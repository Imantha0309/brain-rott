// Eight hand-written profiles. Each one gives the planner a short list of
// must-have blocks and a plain coach's note for the result screen.
const profiles = [
  {
    id: 'developer',
    answer: 'Software developer',
    mustHave: [11, 14, 18, 15, 16, 25, 26],
    weeklyRhythm: 'Two long builds in the morning. Drills and reading on short days. Portfolio work on Friday.',
    bestFocus: 'morning',
    focusTask: 11,
    secondFocusTask: 12,
    note: 'Code is mostly decisions. Put the hard ones in the morning, when you can still think. Keep reading and drills short but daily; they compound. Write down each fix so progress is easy to see.',
  },
  {
    id: 'student',
    answer: 'University student',
    mustHave: [13, 30, 27, 28, 10, 29],
    weeklyRhythm: 'Active recall every morning. Cards daily. A timed paper twice a week.',
    bestFocus: 'morning',
    focusTask: 13,
    secondFocusTask: 30,
    note: 'Reading feels like work, but testing yourself is what makes it stick. Close the notes and answer from memory first. Teach it back in your own words before you call it done.',
  },
  {
    id: 'medical',
    answer: 'Medical / health student',
    mustHave: [13, 27, 28, 30, 10, 36, 41, 34],
    weeklyRhythm: 'Cards each day. One practice paper midweek. A short nap and yoga when the day runs long.',
    bestFocus: 'morning',
    focusTask: 13,
    secondFocusTask: 30,
    note: 'A large syllabus needs small daily returns. Cards and practice tests beat another evening of highlighting. Stand up, rest your eyes, and keep sleep protected; recovery is part of learning.',
  },
  {
    id: 'creative',
    answer: 'Designer or creative',
    mustHave: [12, 44, 15, 25, 45, 31],
    weeklyRhythm: 'One long studio block in the morning. Play without a goal later. Fresh air before review.',
    bestFocus: 'morning',
    focusTask: 12,
    secondFocusTask: 11,
    note: 'Good work needs both craft and room to wander. Give the first hours to the hard piece, then let a small, playful task loosen the grip. Show your work often, even when it is rough.',
  },
  {
    id: 'business',
    answer: 'Business / sales',
    mustHave: [24, 26, 23, 21, 19, 16],
    weeklyRhythm: 'Reach out before lunch. Calls in the middle of the day. Reading and one course lesson after.',
    bestFocus: 'midday',
    focusTask: 11,
    secondFocusTask: 17,
    note: 'Most of this work is follow-through. Put one honest message first, then batch the small replies. Save your sharpest hour for the thing that earns money, not the inbox.',
  },
  {
    id: 'trade',
    answer: 'Skilled trade or technician',
    mustHave: [19, 28, 32, 22, 25, 16],
    weeklyRhythm: 'One lesson, then show it back. Strength after the main work. Admin in one short batch.',
    bestFocus: 'afternoon',
    focusTask: 11,
    secondFocusTask: 17,
    note: 'Skills grow when you use them, not just watch them. Learn one step, then explain it with your hands and your voice. Keep your body strong; it is part of the toolkit.',
  },
  {
    id: 'writer',
    answer: 'Writer or researcher',
    mustHave: [17, 11, 16, 29, 6, 45],
    weeklyRhythm: 'Write before you edit. Read a little every day. Take a short walk when a paragraph stalls.',
    bestFocus: 'morning',
    focusTask: 17,
    secondFocusTask: 11,
    note: 'Writing shows you what you actually think. Start with the hard page while the room is quiet. Keep a mind map beside you and a walk in the afternoon; both help when a thought will not settle.',
  },
  {
    id: 'other',
    answer: 'Something else',
    mustHave: [11, 19, 27, 25, 42, 39],
    weeklyRhythm: 'One deep block, one lesson, one review. Rest is in the plan, not left over.',
    bestFocus: 'any',
    focusTask: 11,
    secondFocusTask: 12,
    note: 'Start with one clear piece of work and one small review. The rest can be ordinary: food, movement, and a little time with people. A plan you can repeat matters more than a perfect one.',
  },
];

export const CAREER_PROFILES = Object.freeze(profiles.map((profile) => Object.freeze({
  ...profile,
  mustHave: Object.freeze(profile.mustHave),
})));

export const CAREER_ANSWERS = Object.freeze(CAREER_PROFILES.map((profile) => profile.answer));

export function careerProfileFor(answer) {
  return CAREER_PROFILES.find((profile) => profile.answer === answer)
    || CAREER_PROFILES[CAREER_PROFILES.length - 1];
}
