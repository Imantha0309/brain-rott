import { db } from '../db.js';

export const DEFAULT_TASKS = [
  {
    title: 'Wake Up', start_time: '06:00', duration_min: 15, category: 'Routine', art: 'wake-up',
    description: 'Feet on the floor. Water first. The day starts here.',
    details: ['Put your feet on the floor before you touch your phone.', 'Drink water. The rest can wait two minutes.'],
  },
  {
    title: 'Morning Walk & Sunlight', start_time: '06:15', duration_min: 30, category: 'Health', art: 'morning-walk',
    description: 'A short loop outside. Light in your eyes before screens.',
    details: ['Leave the house without headphones once a week.', 'Notice three things you would miss in a car.'],
  },
  {
    title: 'Shower & Breakfast', start_time: '06:45', duration_min: 30, category: 'Routine', art: 'shower-breakfast',
    description: 'Get clean, eat something real, leave the kitchen tidy.',
    details: ['Eat something with protein. You have a long morning.', 'Rinse the plate before you leave the kitchen.'],
  },
  {
    title: 'University Study', start_time: '07:15', duration_min: 120, category: 'Study', art: 'university-study',
    description: 'Two hours on the course. One topic at a time.',
    details: ['Read the question before you open your notes.', 'Write one answer without looking. Then check it.'],
  },
  {
    title: 'Break', start_time: '09:15', duration_min: 30, category: 'Rest', art: 'break-sleep',
    description: 'A short sleep if you need it. Keep it short.',
    details: ['Set a timer. Nine minutes is enough.', 'Sit up when it ends. Do not negotiate.'],
  },
  {
    title: 'Programming / Full Stack Development', start_time: '09:45', duration_min: 90, category: 'Coding', art: 'programming',
    description: 'Build something small. Run it. Fix what breaks.',
    details: ['Break the feature into one small thing you can finish.', 'Run the code after every change, not at the end.'],
  },
  {
    title: 'Personal Tasks & Rest', start_time: '11:15', duration_min: 45, category: 'Planning', art: 'personal-rest',
    description: 'Admin, messages, and a bit of room to breathe.',
    details: ['Pick the task you have been avoiding. Do ten minutes.', 'Leave the last ten minutes empty.'],
  },
  {
    title: 'Lunch', start_time: '12:00', duration_min: 60, category: 'Health', art: 'lunch',
    description: 'Eat away from the desk.',
    details: ['Step away from the screen.', 'Start with the food that goes cold first.'],
  },
  {
    title: 'English Learning', start_time: '13:00', duration_min: 90, category: 'Language', art: 'english',
    description: 'Speaking, listening, and one phrase worth keeping.',
    details: ['Say the sentence out loud before you write it.', 'Write down one phrase you would actually use.'],
  },
  {
    title: 'Break', start_time: '14:30', duration_min: 30, category: 'Rest', art: 'break-sounds',
    description: 'Music or quiet. Your call.',
    details: ['One song. No skipping.', 'Stand up and look out of the window.'],
  },
  {
    title: 'Memory Training & Revision', start_time: '15:00', duration_min: 60, category: 'Memory', art: 'memory',
    description: 'Recall first. Notes second.',
    details: ['Close the notes before you recall.', 'Write what you can, then check the gaps.'],
  },
  {
    title: 'Exercise & Personal Time', start_time: '16:00', duration_min: 120, category: 'Health', art: 'exercise',
    description: 'Move your body, then take the time you need.',
    details: ['Start slower than you want to.', 'Finish with a walk, not a collapse.'],
  },
  {
    title: 'Dinner', start_time: '18:00', duration_min: 60, category: 'Health', art: 'dinner',
    description: 'A proper stop in the day.',
    details: ['No lecture videos with dinner.', 'Make enough for tomorrow’s lunch.'],
  },
  {
    title: 'Portfolio & IT Projects', start_time: '19:00', duration_min: 60, category: 'Project', art: 'portfolio',
    description: 'One visible change to something you own.',
    details: ['Ship a small change, not a perfect page.', 'Write down what broke and how you fixed it.'],
  },
  {
    title: 'Free Time & Prepare Tomorrow', start_time: '20:00', duration_min: 60, category: 'Planning', art: 'free-time',
    description: 'Enjoy the hour, then set up the next one.',
    details: ['Check tomorrow’s timetable before you relax.', 'Pack the bag you will need.'],
  },
  {
    title: 'Relax & Prepare for Sleep', start_time: '21:00', duration_min: 60, category: 'Rest', art: 'relax',
    description: 'Lights down. Input down.',
    details: ['Dim the lights one hour before bed.', 'Put the phone across the room.'],
  },
  {
    title: 'Sleep', start_time: '22:00', duration_min: 480, category: 'Rest', art: 'sleep',
    description: 'Eight hours. Guard them.',
    details: ['Same time as yesterday. Close enough counts.', 'If your mind starts again, write one line and stop.'],
  },
];

const insertTask = db.prepare(`
  INSERT INTO tasks
    (user_id, client_id, title, start_time, duration_min, category, art, description, details, position, archived)
  VALUES
    (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
`);

export function insertDefaultTasks() {
  DEFAULT_TASKS.forEach((task, index) => {
    insertTask.run(
      `seed-${index + 1}`,
      task.title,
      task.start_time,
      task.duration_min,
      task.category,
      task.art,
      task.description,
      JSON.stringify(task.details),
      index + 1,
    );
  });
}

export function resetDefaultTasks() {
  db.prepare('DELETE FROM tasks WHERE user_id = 1').run();
  insertDefaultTasks();
  db.prepare('UPDATE users SET seeded = 1 WHERE id = 1').run();
}

export function ensureProfile() {
  const now = new Date().toISOString();
  db.prepare('INSERT OR IGNORE INTO users (id, name, seeded, created_at) VALUES (1, NULL, 0, ?)').run(now);
  db.prepare(`
    INSERT OR IGNORE INTO settings
      (user_id, theme, task_sound, timer_sound, focus_min, short_min, long_min, timezone)
    VALUES (1, 'light', 1, 1, 25, 5, 15, 'local')
  `).run();

  const user = db.prepare('SELECT seeded FROM users WHERE id = 1').get();
  if (!user.seeded) {
    resetDefaultTasks();
  }
}
