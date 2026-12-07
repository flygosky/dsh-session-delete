/**
 * Browser half: a red delete (trash) button on every sidebar Session row plus
 * the confirmation dialog it raises.
 *
 * The button occupies the shipped hover strip at the end of a row
 * (`sidebar.workspaces.session.row.action`), so it appears on hover exactly
 * like Archive and Pin. The dialog lives in `shell.overlay`, the frame-wide
 * layer, because the row that raised it may unmount while the request is open.
 *
 * Deletion itself is the Host half's job (`index.js`): this half posts the
 * Session id to `/api/session-delete`, then refreshes the Session list and
 * strips the id from browser-side view orders so nothing keeps pointing at it.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-delete',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Dictionary namespace owned by this plugin. */
    const NS = 'sessionDelete'

    const zh = {
      action: '删除会话',
      confirmTitle: '删除这个会话？',
      confirmDesc: '「{title}」的完整对话记录会从磁盘上移除，之后无法恢复。',
      confirmFallbackTitle: '这个会话',
      confirmAction: '删除',
      cancel: '取消',
      deleting: '正在删除…',
      done: '已删除该会话',
      live: '这个会话正在跑任务。等它停下来，或先点停止，再删一次。',
      failed: '删除失败：{message}',
      unknownTitle: '未命名会话',
    }
    const en = {
      action: 'Delete session',
      confirmTitle: 'Delete this session?',
      confirmDesc: 'The full conversation log of “{title}” is removed from disk. This cannot be undone.',
      confirmFallbackTitle: 'this session',
      confirmAction: 'Delete',
      cancel: 'Cancel',
      deleting: 'Deleting…',
      done: 'Session deleted',
      live: 'This session is running a turn. Stop it or wait for it to finish, then delete again.',
      failed: 'Delete failed: {message}',
      unknownTitle: 'Untitled session',
    }

    /** Minimal snapshot store shared by the row button and the dialog. */
    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set(next) {
          value = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    /** Read one store value, re-rendering on change. */
    function useSnapshot(store) {
      const [, force] = React.useState(0)
      React.useEffect(() => store.subscribe(() => { force(n => n + 1) }), [store])
      return store.getSnapshot()
    }

    /**
     * Drop one Session id from browser-side view orders.
     * Only string arrays that contain the exact id are rewritten, so unrelated
     * local state is left untouched.
     * @param {string} sessionId - deleted Session id.
     */
    function pruneLocalOrders(sessionId) {
      let storage
      try { storage = window.localStorage } catch { return }
      if (storage === undefined) return
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index)
        if (key === null) continue
        const raw = storage.getItem(key)
        if (raw === null || raw.length > 1024 * 1024 || !raw.includes(sessionId)) continue
        let parsed
        try { parsed = JSON.parse(raw) } catch { continue }
        let changed = false
        const visit = (node) => {
          if (Array.isArray(node)) {
            for (let at = node.length - 1; at >= 0; at -= 1) {
              if (node[at] === sessionId) { node.splice(at, 1); changed = true }
              else visit(node[at])
            }
            return
          }
          if (node === null || typeof node !== 'object') return
          for (const value of Object.values(node)) visit(value)
        }
        visit(parsed)
        if (!changed) continue
        try { storage.setItem(key, JSON.stringify(parsed)) } catch { /* quota: leave it */ }
      }
    }

    /** Inline trash glyph matching the shipped 14px row icons. */
    function TrashIcon() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
        h('path', { d: 'M3 4.5h10' }),
        h('path', { d: 'M6.5 4.5V3.2h3v1.3' }),
        h('path', { d: 'M4.4 4.5l.6 8a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8' }),
        h('path', { d: 'M6.8 7v3.6M9.2 7v3.6' }),
      )
    }

    function RowDeleteButton({ sessionId, displayTitle, requestDelete, t }) {
      return h('button', {
        type: 'button',
        className: 'dsd-row-action',
        'aria-label': t('action'),
        title: t('action'),
        onClick: (event) => {
          event.preventDefault()
          event.stopPropagation()
          requestDelete(sessionId, displayTitle)
        },
      }, h(TrashIcon))
    }

    /**
     * The same action as a row in the Session's "..." menu. Hoverless devices
     * hide the hover strip, so the menu is their only way in.
     */
    function MenuDeleteItem({ sessionId, displayTitle, requestDelete, useMenuOpenState, t }) {
      const [, setMenuOpen] = useMenuOpenState()
      return h('button', {
        type: 'button',
        role: 'menuitem',
        className: 'dsd-menu-item',
        onClick: () => {
          setMenuOpen(false)
          requestDelete(sessionId, displayTitle)
        },
      }, h('span', { className: 'dsd-menu-icon' }, h(TrashIcon)), t('action'))
    }

    function ConfirmDialog({ request, settle, runDelete, t }) {
      const pending = useSnapshot(request)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)

      React.useEffect(() => {
        if (pending === null) { setBusy(false); setError(null) }
      }, [pending])

      React.useEffect(() => {
        if (pending === null) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape' && !busy) { event.stopPropagation(); settle() }
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [pending, busy, settle])

      React.useEffect(() => {
        if (notice === null) return undefined
        const timer = window.setTimeout(() => setNotice(null), 3200)
        return () => window.clearTimeout(timer)
      }, [notice])

      const toast = notice === null ? null : h('div', { className: 'dsd-toast', role: 'status' }, notice)

      if (pending === null) return toast

      const title = pending.displayTitle.trim() === '' ? t('unknownTitle') : pending.displayTitle
      const close = () => { if (!busy) settle() }
      const confirm = () => {
        setBusy(true)
        setError(null)
        runDelete(pending.sessionId).then((outcome) => {
          setBusy(false)
          if (outcome.ok) { settle(); setNotice(t('done')); return }
          setError(outcome.code === 'session-running' ? t('live') : t('failed', { message: outcome.message }))
        })
      }

      return h(React.Fragment, null,
        toast,
        h('div', { className: 'dsd-backdrop', role: 'presentation', onClick: close },
          h('div', {
            className: 'dsd-dialog',
            role: 'dialog',
            'aria-modal': true,
            'aria-labelledby': 'dsd-dialog-title',
            onClick: (event) => event.stopPropagation(),
          },
            h('div', { className: 'dsd-dialog-title', id: 'dsd-dialog-title' }, t('confirmTitle')),
            h('div', { className: 'dsd-dialog-desc' }, t('confirmDesc', { title })),
            error === null ? null : h('div', { className: 'dsd-dialog-error', role: 'alert' }, error),
            busy ? h('div', { className: 'dsd-dialog-status', role: 'status' }, t('deleting')) : null,
            h('div', { className: 'dsd-dialog-actions' },
              h('button', { type: 'button', className: 'dsd-btn', disabled: busy, onClick: close }, t('cancel')),
              h('button', { type: 'button', className: 'dsd-btn dsd-btn-danger', disabled: busy, onClick: confirm }, t('confirmAction')),
            ),
          ),
        ),
      )
    }

    const STYLE = `
.dsd-row-action{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:color .12s ease,background .12s ease}
.dsd-row-action:hover{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-interactive-bg-hover-danger)}
.dsd-row-action:focus-visible{outline:2px solid var(--dsw-alias-state-error-primary);outline-offset:1px}
.dsd-backdrop{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.32);pointer-events:auto}
.dsd-dialog{width:min(420px,calc(100vw - 48px));box-sizing:border-box;padding:22px 24px 18px;border-radius:16px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);box-shadow:var(--dsw-shadow-lv2);color:var(--dsw-alias-label-primary)}
.dsd-dialog-title{font-size:16px;font-weight:600;line-height:24px}
.dsd-dialog-desc{margin-top:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.dsd-dialog-error{margin-top:10px;font-size:13px;line-height:20px;color:var(--dsw-alias-state-error-primary)}
.dsd-dialog-status{margin-top:10px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsd-dialog-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:20px}
.dsd-btn{height:32px;padding:0 14px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;cursor:pointer}
.dsd-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsd-btn:disabled{opacity:.6;cursor:default}
.dsd-btn-danger:not(:disabled){color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.dsd-btn-danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger)}
.dsd-toast{position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:61;padding:9px 16px;border-radius:10px;background:var(--dsw-alias-bg-overlay);border:.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-shadow-lv2);font-size:13px;color:var(--dsw-alias-label-primary);pointer-events:none}
.dsd-menu-item{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-state-error-primary);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}
.dsd-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}
.dsd-menu-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px}
`
    const STYLE_TAG = 'dsh-session-delete/style.css'

    return {
      inject: ['slots', 'locale', 'sessions'],

      apply(ctx) {
        // Own stylesheet: one tag, removed with this plugin's run.
        ctx.effect(() => {
          if (document.querySelector(`style[data-plugin-css=${JSON.stringify(STYLE_TAG)}]`) === null) {
            const tag = document.createElement('style')
            tag.dataset.plugin = 'dsh-session-delete'
            tag.dataset.pluginCss = STYLE_TAG
            tag.textContent = STYLE
            document.head.appendChild(tag)
          }
          return () => {
            document.querySelectorAll(`style[data-plugin-css=${JSON.stringify(STYLE_TAG)}]`)
              .forEach((node) => { node.remove() })
          }
        }, 'session-delete: styles')

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-delete: dictionaries')

        const request = createStore(null)
        const requestDelete = (sessionId, displayTitle) => { request.set({ sessionId, displayTitle }) }
        const settle = () => { request.set(null) }

        const postDelete = async (sessionId) => {
          let response
          try {
            response = await fetch('api/session-delete', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId }),
            })
          } catch (error) {
            return { ok: false, code: 'network', message: error instanceof Error ? error.message : String(error) }
          }
          let body = {}
          try { body = await response.json() } catch { /* empty answer */ }
          if (!response.ok || body.ok !== true) {
            return {
              ok: false,
              code: typeof body.code === 'string' ? body.code : 'http',
              message: typeof body.code === 'string' ? body.code : `HTTP ${response.status}`,
            }
          }
          return { ok: true }
        }

        /** Whether the sidebar shows this Session as the open conversation. */
        const isOpenInMainView = (sessionId) => {
          const list = ctx.get('sessions')?.list.getSnapshot()
          const summary = list?.byId?.[sessionId]
          return (summary?.retainedBy?.mainView ?? 0) > 0
        }

        /** Leave the Session the user is deleting: open another one, or start blank. */
        const leaveSession = (sessionId) => {
          const uiWorkspace = ctx.get('uiWorkspace')
          if (uiWorkspace === undefined) return
          const list = ctx.get('sessions')?.list.getSnapshot()
          const alternative = (list?.ids ?? []).find((id) => id !== sessionId)
          if (alternative !== undefined) uiWorkspace.openSession(alternative)
          else uiWorkspace.startSession()
        }

        const sleep = (ms) => new Promise((resolve) => { window.setTimeout(resolve, ms) })

        const runDelete = async (sessionId) => {
          // Leave the Session before deleting it: the sidebar must not keep
          // showing a conversation whose log is about to disappear.
          if (isOpenInMainView(sessionId)) {
            try { leaveSession(sessionId) } catch { /* navigation refused */ }
            await sleep(120)
          }
          let outcome = await postDelete(sessionId)
          // A running turn keeps writing into the log being removed, so the Host
          // refuses until it stops. Give the cancel a moment and retry.
          if (!outcome.ok && outcome.code === 'session-running') {
            for (let attempt = 0; attempt < 10; attempt += 1) {
              await sleep(400)
              outcome = await postDelete(sessionId)
              if (outcome.ok || outcome.code !== 'session-running') break
            }
          }
          if (!outcome.ok) return outcome
          // Browser-side leftovers and the Host list, in that order: the row is
          // gone before anything re-reads the orders that used to name it.
          pruneLocalOrders(sessionId)
          try { await ctx.get('sessions')?.refresh() } catch { /* the list retries on its own */ }
          return { ok: true }
        }

        ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.row.action',
          id: 'session-delete',
          order: 300,
          locale: NS,
          inject: () => ({ requestDelete }),
        }, RowDeleteButton))

        ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'session-delete.menu',
          order: 700,
          locale: NS,
          inject: () => ({ requestDelete }),
        }, MenuDeleteItem))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'session-delete.confirm',
          order: 70,
          locale: NS,
          inject: () => ({ request, settle, runDelete }),
        }, ConfirmDialog))
      },
    }
  },
})
