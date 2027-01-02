// Re-export tRPC base helpers from dedicated file (avoids circular deps with routers)
export type { Context } from './trpc';
export { router, publicProcedure, protectedProcedure, adminProcedure, moderatorProcedure, middleware } from './trpc';

import { router } from './trpc';

// Import sub-routers
import { authRouter } from './routers/auth';
import { videoRouter } from './routers/video';
import { feedRouter } from './routers/feed';
import { interactionRouter } from './routers/interaction';
import { userRouter } from './routers/user';
import { analyticsRouter } from './routers/analytics';
import { generationRouter } from './routers/generation';
import { savedAvatarRouter } from './routers/savedAvatar';
import { clipEditRouter } from './routers/clipEdit';
import { libraryRouter } from './routers/library';
import { organizationRouter } from './routers/organization';
import { runpodRouter } from './routers/runpod';
import { providersRouter } from './routers/providers';
import { adminRouter } from './routers/admin';
import { notificationRouter } from './routers/notification';
import { storyRouter } from './routers/story';
import { academyRouter } from './routers/academy';
import { creativeRouter } from './routers/creative';
import { filmsRouter } from './routers/films';
import { directorRouter } from './routers/director';

// Root app router
export const appRouter = router({
  auth: authRouter,
  video: videoRouter,
  feed: feedRouter,
  interaction: interactionRouter,
  user: userRouter,
  analytics: analyticsRouter,
  generation: generationRouter,
  savedAvatar: savedAvatarRouter,
  clipEdit: clipEditRouter,
  library: libraryRouter,
  organization: organizationRouter,
  runpod: runpodRouter,
  providers: providersRouter,
  admin: adminRouter,
  notification: notificationRouter,
  story: storyRouter,
  academy: academyRouter,
  creative: creativeRouter,
  films: filmsRouter,
  director: directorRouter,
});

export type AppRouter = typeof appRouter;

// Provider-neutral media layer (server-only; no live calls by default).
export * from './lib/mediaProviders';
