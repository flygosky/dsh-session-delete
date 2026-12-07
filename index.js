/**
 * Host half of the sidebar session-delete plugin.
 *
 * One exact Fetch route under `/api` receives a Session id from the browser and
 * erases that Session for real:
 *
 *   1. refuse while the Session still runs or is still live in this process;
 *   2. unpin / unarchive it in the Workspace registry (otherwise the id lingers
 *      in the durable pin and archive sets forever);
 *   3. detach it from every Workspace account so the sidebar has no row to draw;
 *   4. delete the Session's own directory on disk (its JSONL/Zstd log);
 *   5. let the browser refresh the Session list.
 *
 * The append-only Session backend has no deletion API of its own, so step 4
 * removes the artifact the backend owns. `sessionQuery` reconciles its index
 * from the next persistence listing, which the refresh in step 5 triggers.
 */
import { rm } from 'node:fs/promises'
import { basename, dirname } from 'node:path'

/** The route the browser half posts to. */
const DELETE_PATH = '/api/session-delete'

/** Host services this plugin needs before it may run. */
export const inject = ['connection', 'sessionPersistence', 'workspaceRegistry', 'storageDomain']

/**
 * Build the request handler. Exported so the deletion path can be exercised
 * against a fake context without loading the whole Harness.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @returns {(request: Request) => Promise<Response>} the route handler.
 */
export function createHandler(ctx) {
  const reply = (status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

  return async function handleDelete(request) {
    let payload
    try {
      payload = await request.json()
    } catch {
      return reply(400, { ok: false, code: 'invalid-request' })
    }
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : ''
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(sessionId)) return reply(400, { ok: false, code: 'invalid-request' })

    // A Session whose Agent is running would keep writing into a log that is
    // about to disappear, so that one case is refused outright.
    const agent = ctx.get('agents')?.get(sessionId)
    if (agent?.status === 'running') return reply(409, { ok: false, code: 'session-running' })
    // An attached (idle) Session stays in this process's in-memory store after
    // its log is gone, so its sidebar row survives until a restart. The file
    // itself is removed either way; the answer says which case this was.
    const attached = ctx.get('sessions')?.get(sessionId) !== undefined

    const registry = ctx.workspaceRegistry
    try {
      await registry.unpinSession(sessionId)
      await registry.unarchiveSession(sessionId)
      for (const workspace of registry.list()) {
        if (workspace.sessionIds.includes(sessionId)) await workspace.detachSession(sessionId)
      }
    } catch (error) {
      ctx.logger.warn(`session-delete: registry cleanup failed for ${sessionId}: ${String(error)}`)
      return reply(500, { ok: false, code: 'registry-failed' })
    }

    let removedPath
    try {
      let snapshot
      try {
        snapshot = await ctx.sessionPersistence.stat(sessionId)
      } catch (error) {
        // No stored log left: the durable record is already gone, so the
        // requested end state holds and there is nothing to unlink.
        if (error?.name === 'SessionPersistenceNotFoundError') snapshot = undefined
        else throw error
      }
      const location = snapshot?.location
      if (location?.path !== undefined) {
        const directory = dirname(location.path)
        // Guard the recursive removal: only a Session-owned directory whose
        // artifact is the backend's own log file may be deleted. The shipped
        // backend writes `session.v4.jsonl.zstd` (or `session.jsonl` when
        // compression is off) inside a `session-<id>` directory.
        if (!/^session(\.[A-Za-z0-9]+)*\.jsonl(\.zstd)?$/u.test(basename(location.path))
          || !/^session-/u.test(basename(directory))) {
          ctx.logger.warn(`session-delete: refusing unexpected artifact path ${location.path}`)
          return reply(500, { ok: false, code: 'unexpected-artifact' })
        }
        await rm(directory, { recursive: true, force: true })
        removedPath = directory
      }
    } catch (error) {
      ctx.logger.warn(`session-delete: log removal failed for ${sessionId}: ${String(error)}`)
      return reply(500, { ok: false, code: 'delete-failed' })
    }

    // The projection checkpoint is a second copy of the conversation: its
    // `turnOutline` row keeps the prompts and the start of each answer. It is
    // keyed by Session id in a separate domain, so it survives the log deletion
    // unless it is dropped here too.
    let cacheDropped = false
    try {
      const domain = ctx.get('storageDomain')?.get('session_projcache')
      if (domain !== undefined) {
        cacheDropped = await domain.table('sessions').delete(sessionId)
      }
    } catch (error) {
      // The log is already gone; a stale checkpoint is inert because every read
      // revalidates it against the stored header. Report it, do not fail.
      ctx.logger.warn(`session-delete: projection record removal failed for ${sessionId}: ${String(error)}`)
    }

    ctx.logger.info(`session-delete: removed session ${sessionId}${removedPath === undefined ? '' : ` (${removedPath})`}${cacheDropped ? ' + projection record' : ''}`)
    return reply(200, { ok: true, sessionId, cacheDropped, attached })
  }
}

/**
 * Register the deletion route for this plugin's lifetime.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 */
export function apply(ctx) {
  const handler = createHandler(ctx)
  ctx.effect(() => ctx.connection.fetch.register({
    path: DELETE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: handler,
  }), 'session-delete: delete route')
}
