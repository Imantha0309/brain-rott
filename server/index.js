import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, errorHandler, notFound } from './middleware/errors.js';
import { ensureProfile } from './services/seed.js';
import tasks from './routes/tasks.js';
import days from './routes/days.js';
import focus from './routes/focus.js';
import train from './routes/train.js';
import notes from './routes/notes.js';
import stats from './routes/stats.js';
import settings from './routes/settings.js';
import planner from './routes/planner.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const appOrigin = process.env.APP_ORIGIN || `http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 3000}`;
const allowedOrigins = new Set([appOrigin]);
try {
  const parsed = new URL(appOrigin);
  if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
    parsed.hostname = parsed.hostname === '127.0.0.1' ? 'localhost' : '127.0.0.1';
    allowedOrigins.add(parsed.origin);
  }
} catch {
  // A bad APP_ORIGIN still leaves the configured value in the set.
}

ensureProfile();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
    },
  },
}));

app.use(cors({
  credentials: false,
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new ApiError(403, 'origin_blocked', 'That origin is not allowed.'));
  },
}));

app.use(express.json({ limit: '5mb' }));

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    error: { code: 'too_many_requests', message: 'Slow down a moment. Try again shortly.' },
  }),
});
app.use('/api', limiter);

app.use('/api', tasks, days, focus, train, notes, stats, settings, planner);
app.use('/api', notFound);

app.use(express.static(publicDir, { maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use((req, res) => res.sendFile(path.join(publicDir, 'index.html')));
app.use(errorHandler);

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`Brain Upgrade is on http://${host}:${port}`);
  });
}

export { app };
