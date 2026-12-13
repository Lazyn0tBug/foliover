import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  type AppEnv,
  authSessionMiddleware,
  parseJsonBody,
  parseQuery,
  requirePlatformRole,
  sendError,
  sendOk,
  useCaseContext,
} from './middleware.ts';
import {
  createActivity,
  createExecution,
  getActivity,
  listExpertCandidates,
  suggestExperts,
  updateActivity,
} from '../../../packages/application/src/activities.ts';
import {
  completeExecution,
  exportExecutionWorkbook,
  getExecution,
  getExecutionProgress,
  getExecutionResult,
  getMySubmission,
  replaceExecutionExpert,
  returnSubmission,
  revokeExecution,
  saveMyDraft,
  startExecution,
  submitMySubmission,
  updateExecution,
} from '../../../packages/application/src/executions.ts';
import {
  getTodoSummary,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../../packages/application/src/inbox.ts';
import {
  createProject,
  getProject,
  listProjects,
  setProjectMembers,
  updateProject,
} from '../../../packages/application/src/projects.ts';

export function registerProjectsAndReviewsRoutes(
  app: Hono<AppEnv>,
  repos: RepositoryContext,
): void {
  const requireAuth = authSessionMiddleware(repos);

  // ==================== 3.4 Projects ====================
  app.get('/projects', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.listProjects);
      return sendOk(c, await listProjects(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createProject);
      return sendOk(c, await createProject(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getProject(useCaseContext(c, repos), { projectId: c.req.param('projectId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/projects/:projectId', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateProject);
      return sendOk(
        c,
        await updateProject(useCaseContext(c, repos), {
          projectId: c.req.param('projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/projects/:projectId/members', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.setProjectMembers);
      return sendOk(
        c,
        await setProjectMembers(useCaseContext(c, repos), {
          projectId: c.req.param('projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.4 Activities ====================
  app.post(
    '/projects/:projectId/activities',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.createActivity);
        return sendOk(
          c,
          await createActivity(useCaseContext(c, repos), {
            projectId: c.req.param('projectId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/activities/:activityId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getActivity(useCaseContext(c, repos), { activityId: c.req.param('activityId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/activities/:activityId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateActivity);
      return sendOk(
        c,
        await updateActivity(useCaseContext(c, repos), {
          activityId: c.req.param('activityId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Expert Candidates & Branching Review Executions ====================
  app.get(
    '/activities/:activityId/expert-candidates',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        return sendOk(
          c,
          await listExpertCandidates(useCaseContext(c, repos), {
            activityId: c.req.param('activityId'),
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/activities/:activityId/expert-suggestions',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.expertSuggestions);
        return sendOk(
          c,
          await suggestExperts(useCaseContext(c, repos), {
            activityId: c.req.param('activityId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/activities/:activityId/executions',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.createExecution);
        return sendOk(
          c,
          await createExecution(useCaseContext(c, repos), {
            activityId: c.req.param('activityId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.patch('/executions/:execId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateExecution);
      return sendOk(
        c,
        await updateExecution(useCaseContext(c, repos), { execId: c.req.param('execId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/executions/:execId/start',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        return sendOk(
          c,
          await startExecution(useCaseContext(c, repos), { execId: c.req.param('execId') }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/executions/:execId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getExecution(useCaseContext(c, repos), { execId: c.req.param('execId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Expert Scoring Workspace ====================
  app.get('/executions/:execId/submissions/me', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getMySubmission(useCaseContext(c, repos), { execId: c.req.param('execId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/executions/:execId/submissions/me/draft', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.submission);
      return sendOk(
        c,
        await saveMyDraft(useCaseContext(c, repos), { execId: c.req.param('execId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/executions/:execId/submissions/me/submit', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.submission);
      return sendOk(
        c,
        await submitMySubmission(useCaseContext(c, repos), { execId: c.req.param('execId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Admin Progress, Return, Replace, Complete, Revoke ====================
  app.get(
    '/executions/:execId/progress',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        return sendOk(
          c,
          await getExecutionProgress(useCaseContext(c, repos), { execId: c.req.param('execId') }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/submissions/:subId/return',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.reason);
        return sendOk(
          c,
          await returnSubmission(useCaseContext(c, repos), {
            execId: c.req.param('execId'),
            subId: c.req.param('subId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/experts/:userId/replace',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.replaceExpert);
        return sendOk(
          c,
          await replaceExecutionExpert(useCaseContext(c, repos), {
            execId: c.req.param('execId'),
            userId: c.req.param('userId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/complete',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.completeExecution);
        return sendOk(
          c,
          await completeExecution(useCaseContext(c, repos), {
            execId: c.req.param('execId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/revoke',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.reason);
        return sendOk(
          c,
          await revokeExecution(useCaseContext(c, repos), { execId: c.req.param('execId'), body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/executions/:execId/result', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getExecutionResult(useCaseContext(c, repos), { execId: c.req.param('execId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/executions/:execId/export', requireAuth, async (c) => {
    try {
      const { fileName, workbook } = await exportExecutionWorkbook(useCaseContext(c, repos), {
        execId: c.req.param('execId'),
      });
      return new Response(workbook, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Content-Length': String(workbook.length),
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== Notifications & Todos ====================
  app.get('/notifications', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.notifications);
      return sendOk(c, await listNotifications(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/notifications/:id/read', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await markNotificationRead(useCaseContext(c, repos), { id: c.req.param('id') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/notifications/read-all', requireAuth, async (c) => {
    try {
      return sendOk(c, await markAllNotificationsRead(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/todos/summary', requireAuth, async (c) => {
    try {
      return sendOk(c, await getTodoSummary(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });
}
