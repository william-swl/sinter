import { browserShortcut } from '../../shared/shortcuts'
import { decodeHtml, webPageToRaw, withProvenance } from '../ingest/html'
import { WebContentsView, session, Menu, clipboard, shell, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import { bounds, BrowserAction, webUrl, type BrowserUpdate } from '../../shared/browser'
import type { AppServices } from '../services'
import type { Workspace } from '../workspace/workspace'
import { Downloads } from './session'
import { fetchDocument, pageContent, pdfText } from './l1'
import { SEARCH_TIMEOUT_MS, webSearch, type SearchHit, type SearchPage } from './search'
import { isPublicLink } from '../sources/fetcher'
import { slugify } from '../learning/slug'
import { saveState } from '../workspace/state'

const pages = z.record(z.string(), z.object({ url: z.string(), title: z.string(), history: z.array(z.string()), index: z.number().int() }))
type Guest = { view: WebContentsView; ws: Workspace; id: string; zh: boolean; pdf: boolean }
/** How much of a page is attached to a chat message. */
const READ_LIMIT = 12000
/** Most redirects a quiet read follows. */
const MAX_HOPS = 5

/** Why an ingest from the page menu did not happen, in the words of the notice the page shows. */
function ingestNotice(e: Error): NonNullable<BrowserUpdate['notice']> {
  return e.message === 'Private address' ? 'privateAddress' : e.message === 'Empty page' ? 'emptyPage' : /too large/i.test(e.message) ? 'documentTooLarge' : 'unreadable'
}

/** R-FW-03: the one empty, in-memory session every quiet read uses (no `persist:` prefix, so nothing reaches disk). Every request it makes, subresources included, is checked to be public before it leaves. */
let hiddenSession: Electron.Session | undefined
function hiddenSessionFor(): Electron.Session {
  if (hiddenSession) return hiddenSession
  const ses = session.fromPartition('hidden-search')
  ses.webRequest.onBeforeRequest((details, callback) => {
    if (details.url.startsWith('devtools:') || details.url.startsWith('data:') || details.url.startsWith('blob:')) return callback({})
    if (!webUrl(details.url) && !/^wss?:/i.test(details.url)) return callback({ cancel: true })
    isPublicLink(details.url.replace(/^ws/i, 'http')).then(
      (ok) => callback({ cancel: !ok }),
      () => callback({ cancel: true })
    )
  })
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
  hiddenSession = ses
  return ses
}

export class BrowserOrchestrator {
  private guests = new Map<string, Guest>()
  private downloads: Downloads
  private partition = session.fromPartition('persist:workbench-browser')
  private pages: z.infer<typeof pages> = {}
  constructor(
    private services: AppServices,
    private window: () => BrowserWindow | null
  ) {
    this.downloads = new Downloads(services)
    this.partition.webRequest.onHeadersReceived((details, callback) => {
      const guest = Array.from(this.guests.values()).find((g) => g.view.webContents.id === details.webContentsId)
      if (guest && details.resourceType === 'mainFrame')
        guest.pdf = Object.entries(details.responseHeaders ?? {}).some(
          ([key, values]) => key.toLowerCase() === 'content-type' && values.some((v) => v.includes('application/pdf'))
        )
      callback({})
    })
    this.partition.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
    this.partition.on('will-download', (_, item, wc) => {
      const g = Array.from(this.guests.values()).find((g) => g.view.webContents === wc)
      if (!g) return
      this.downloads.accept(item, g.ws.root, g.ws.desktop.auto !== false, (ok, file) => this.emit(g, { notice: ok ? 'download' : 'downloadFailed', ...(file ? { file } : {}) }))
    })
  }
  async opened(ws: Workspace) {
    this.pages = pages.safeParse(ws.desktop.pages).data ?? {}
    await this.downloads.resume(ws.root)
  }
  /** R-FW-03: reads a search page in a view nobody sees (it is never added to the window), and closes it again. It has its own empty, in-memory session: no login of the person's reaches a page it is sent on to. */
  private readHidden: SearchPage['open'] = async (url, signal) => {
    const view = new WebContentsView({
      webPreferences: { session: hiddenSessionFor(), preload: join(__dirname, '../preload/browser.js'), sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    const wc = view.webContents
    let timer: NodeJS.Timeout | undefined
    let stop: (() => void) | undefined
    let hops = 0
    let settled = false
    try {
      // The first address is held to the same rule as every hop.
      if (!webUrl(url) || !(await isPublicLink(url))) throw new Error('Blocked address')
      return await Promise.race([
        (async () => {
          await new Promise<void>((resolve, reject) => {
            // R-FW-03: a redirect or a script's jump is held until its target is known to be public (the check looks the name up, so it cannot be answered on the spot); only then is it followed.
            const stay = (e: Electron.Event, to: string) => {
              // A frame inside the page cannot steer the page itself: a public jump of a frame is left alone, a private one is refused, and neither costs the page a hop.
              if ((e as Electron.Event & { isMainFrame?: boolean }).isMainFrame === false) {
                if (!webUrl(to)) e.preventDefault()
                return
              }
              e.preventDefault()
              if (!webUrl(to) || ++hops > MAX_HOPS) return reject(new Error('Blocked address'))
              void isPublicLink(to).then(
                (ok) => {
                  if (settled || wc.isDestroyed()) return
                  if (!ok) return reject(new Error('Blocked address'))
                  try {
                    wc.loadURL(to).catch(onLoadError)
                  } catch (err) {
                    reject(err)
                  }
                },
                reject
              )
            }
            const onLoadError = (err: { code?: string }) => {
              // A load that was cut short to follow a checked redirect is not a failure.
              if (err?.code !== 'ERR_ABORTED') reject(err)
            }
            wc.on('will-navigate', stay)
            wc.on('will-redirect', stay)
            wc.setWindowOpenHandler(() => ({ action: 'deny' }))
            wc.once('did-finish-load', () => resolve())
            // Only the page itself failing counts: a blocked image or a frame that was cut short does not.
            wc.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
              if (isMainFrame && code !== -3) reject(new Error(description))
            })
            wc.loadURL(url).catch(onLoadError)
          })
          const page = await pageContent(wc)
          return { url: page.url, title: page.title, markdown: page.markdown_content }
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Search timed out')), SEARCH_TIMEOUT_MS)
          stop = () => reject(new Error('Search timed out'))
          signal.addEventListener('abort', stop, { once: true })
        })
      ])
    } finally {
      settled = true
      clearTimeout(timer)
      if (stop) signal.removeEventListener('abort', stop)
      if (!wc.isDestroyed()) wc.close()
      const ses = hiddenSessionFor()
      void ses.clearStorageData().catch(() => undefined)
      void ses.clearCache().catch(() => undefined)
    }
  }
  /** R-FW-03: the quiet web search the domain framework uses; it throws `SearchDegraded` when a page needs a person. */
  search(queries: string[], signal: AbortSignal): Promise<SearchHit[]> {
    return webSearch({ open: this.readHidden }, queries, { signal, isPublic: (u) => isPublicLink(u) })
  }
  closeAll() {
    for (const g of this.guests.values()) this.close(g)
  }
  private close(g: Guest) {
    this.guests.delete(g.id)
    const win = this.window()
    if (win && !win.isDestroyed()) win.contentView.removeChildView(g.view)
    if (!g.view.webContents.isDestroyed()) g.view.webContents.close()
  }
  private emit(g: Guest, update: Omit<BrowserUpdate, 'id'>) {
    const win = this.window()
    if (win && !win.isDestroyed() && this.services.manager.current === g.ws) win.webContents.send('browser:update', { id: g.id, ...update })
  }
  private persist(ws: Workspace) {
    if (ws !== this.services.manager.current) return
    ws.desktop.pages = this.pages
    void saveState(ws.writer, ws.desktop)
  }
  private mount(ws: Workspace, id: string, zh: boolean) {
    const view = new WebContentsView({
      webPreferences: {
        session: this.partition,
        preload: join(__dirname, '../preload/browser.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    const g = { view, ws, id, zh, pdf: false } as Guest
    this.guests.set(id, g)
    view.setVisible(false)
    const win = this.window()
    if (!win || win.isDestroyed()) {
      view.webContents.close()
      this.guests.delete(id)
      throw new Error('No window to show the page in')
    }
    win.contentView.addChildView(view)
    const wc = view.webContents
    const allow = (e: Electron.Event, url: string) => {
      if (!webUrl(url)) {
        e.preventDefault()
        this.emit(g, webUrl(g.view.webContents.getURL()) ? { notice: 'blocked' } : { state: 'blocked' })
      }
    }
    wc.on('will-navigate', (e, url) => allow(e, url))
    wc.on('will-redirect', (e, url) => allow(e, url))
    wc.setWindowOpenHandler(({ url }) => {
      this.emit(g, webUrl(url) ? { open: url } : webUrl(g.view.webContents.getURL()) ? { notice: 'blocked' } : { state: 'blocked' })
      return { action: 'deny' }
    })
    const sync = () => {
      const url = webUrl(wc.getURL())
      if (!url || this.guests.get(id) !== g) return
      const title = wc.getTitle() || url
      const all = wc.navigationHistory.getAllEntries().map((e) => e.url)
      const history = all.filter((s) => webUrl(s))
      // The entries that are not web addresses are left out, so the position of the open page is counted among the ones that stay.
      const index = all.slice(0, wc.navigationHistory.getActiveIndex()).filter((s) => webUrl(s)).length
      this.pages[id] = { url, title, history, index }
      this.emit(g, { url, title, canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() })
      this.persist(ws)
    }
    wc.on('did-start-navigation', (_e, _url, inPlace, main) => {
      // A new document starts from scratch: what the last one was (a PDF) says nothing about this one.
      if (main && !inPlace) g.pdf = false
      if (main) this.emit(g, { state: 'loading' })
    })
    wc.on('did-navigate', sync)
    wc.on('did-navigate-in-page', () => {
      sync()
      this.emit(g, { state: 'ready' })
    })
    wc.on('page-title-updated', sync)
    wc.on('did-finish-load', () => {
      sync()
      this.emit(g, { state: 'ready' })
    })
    wc.on('did-fail-load', (_, code, _message, url, main) => {
      if (main && code !== -3) this.emit(g, { state: 'failed', ...(webUrl(url) ? { failedUrl: url } : {}) })
    })
    wc.on('before-input-event', (e, input) => {
      const shortcut = browserShortcut(input, process.platform === 'darwin')
      if (shortcut === 'queue') {
        e.preventDefault()
        void this.queue(g).catch(() => this.emit(g, { notice: 'queueFailed' }))
      } else if (shortcut) {
        e.preventDefault()
        this.window()?.webContents.focus()
        this.emit(g, { shortcut })
      }
    })
    wc.on('context-menu', (_, params) => {
      const item = (url?: string) => ({
        label: url ? (g.zh ? '摄入目标链接' : 'Ingest link') : g.zh ? '摄入当前页面' : 'Ingest current page',
        click: () => void this.ingest(g, url).catch((e: Error) => this.emit(g, { notice: ingestNotice(e) }))
      })
      const link = webUrl(params.linkURL)
      Menu.buildFromTemplate([
        item(),
        ...(link
          ? [
              item(link),
              { label: g.zh ? '在新标签页打开链接' : 'Open link in new tab', click: () => this.emit(g, { open: link }) },
              { label: g.zh ? '复制链接地址' : 'Copy link address', click: () => clipboard.writeText(link) }
            ]
          : []),
        { type: 'separator' },
        ...(params.isEditable ? [{ role: 'cut' as const }] : []),
        { role: 'copy' },
        ...(params.isEditable ? [{ role: 'paste' as const }] : []),
        { role: 'selectAll' }
      ]).popup()
    })
    const saved = this.pages[id]
    if (saved && webUrl(saved.url)) {
      const entries = saved.history.filter((u) => webUrl(u)).map((url) => ({ url, title: url }))
      if (entries[saved.index]?.url === saved.url)
        void wc.navigationHistory.restore({ entries, index: saved.index }).catch(() => this.navigate(g, saved.url))
      else this.navigate(g, saved.url)
    }
    this.emit(g, { auto: ws.desktop.auto !== false })
    return g
  }
  private navigate(g: Guest, input: string) {
    const url = webUrl(input)
    if (url) void g.view.webContents.loadURL(url).catch(() => this.emit(g, { state: 'failed' }))
    else this.emit(g, webUrl(g.view.webContents.getURL()) ? { notice: 'blocked' } : { state: 'blocked' })
  }
  private async queue(g: Guest) {
    const { selected, url } = await pageContent(g.view.webContents)
    if (!selected || !webUrl(url)) return this.emit(g, { notice: 'empty' })
    if (g.ws !== this.services.manager.current) return
    await this.services
      .learning()
      .queue.add({ question: selected, source: 'selection', source_ref: { type: 'browser', id_or_url: url, excerpt: selected } })
    this.emit(g, { notice: 'queued' })
  }
  private async ingest(g: Guest, link?: string) {
    const wc = g.view.webContents
    const url = webUrl(link ?? wc.getURL())
    if (!url) throw new Error('Invalid address')
    // A link is fetched with the browser's own session, which can reach the local network: only public addresses are followed.
    if (link && !(await isPublicLink(url))) throw new Error('Private address')
    // A root address (`/`) or an untitled page has no name to give: the file would be a hidden `.pdf`.
    const name = slugify(link ? new URL(url).pathname : wc.getTitle()) || 'document'
    let saved: string | undefined
    if (link || g.pdf || /\.(pdf|docx|xlsx|pptx)($|[?#])/i.test(url)) {
      // The page in front of the person is fetched again here with the browser's session. Its own address is the one they are already looking at, but a redirect on the way must not lead into the local network.
      const { extension, bytes, contentType, url: finalUrl } = await fetchDocument(wc, url, undefined, isPublicLink)
      // R-ING-23: a web page is stored as Markdown with its source; documents keep their own format. The address recorded is where the bytes came from, after redirects.
      if (extension === '.html') {
        const page = webPageToRaw(decodeHtml(bytes, contentType), { url: finalUrl, fallbackTitle: name, retrievedAt: new Date().toISOString() })
        // The page's own title names the file; the address only when it has none.
        saved = await this.downloads.save(g.ws.root, (slugify(page.title) || name) + '.md', Buffer.from(page.markdown), finalUrl)
      } else saved = await this.downloads.save(g.ws.root, name + extension, bytes, finalUrl)
    } else {
      const doc = await pageContent(wc)
      if (!doc.markdown_content.trim()) throw new Error('Empty page')
      const markdown = withProvenance(doc.markdown_content, { source_url: doc.url, title: doc.title, retrieved_at: doc.extracted_at })
      saved = await this.downloads.save(g.ws.root, name + '.md', Buffer.from(markdown), doc.url)
    }
    this.emit(g, { notice: 'download', manual: true, ...(saved ? { file: saved } : {}) })
  }
  async handle(input: unknown) {
    const a = BrowserAction.parse(input)
    const ws = this.services.workspace(a.root)
    const g = this.guests.get(a.id) ?? (a.op === 'mount' ? this.mount(ws, a.id, !!a.zh) : null)
    if (!g || g.ws !== ws) return ''
    const wc = g.view.webContents
    if (a.zh !== undefined) g.zh = a.zh
    switch (a.op) {
      case 'bounds': {
        const win = this.window()
        if (!win || !a.rect) break
        const { width: w, height: h } = win.getContentBounds()
        const rect = bounds(a.rect, w, h, win.webContents.zoomFactor)
        if (rect.width && rect.height) g.view.setBounds(rect)
        g.view.setVisible(!!(rect.width && rect.height && a.enabled))
        break
      }
      case 'close':
        this.close(g)
        break
      case 'go':
        this.navigate(g, a.url ?? '')
        break
      case 'reload':
        wc.reload()
        break
      case 'stop':
        wc.stop()
        // A stopped load fires no event of its own; the toolbar must not keep waiting for one.
        this.emit(g, { state: 'ready' })
        break
      case 'external': {
        // R-BRW-04: hand the page's own address (never one sent by the page) to the system browser.
        // A page that never loaded has no address of its own yet; then the one that was asked for (checked the same way) is used.
        const url = webUrl(wc.getURL()) ?? (a.url ? webUrl(a.url) : null)
        if (url) void shell.openExternal(url)
        break
      }
      case 'back':
        wc.navigationHistory.goBack()
        break
      case 'forward':
        wc.navigationHistory.goForward()
        break
      case 'auto':
        ws.desktop.auto = !!a.enabled
        this.persist(ws)
        for (const guest of this.guests.values()) if (guest.ws === ws) this.emit(guest, { auto: !!a.enabled })
        break
      case 'ingest':
        await this.ingest(g)
        break
      case 'select':
        await this.queue(g)
        break
      case 'read': {
        const url = wc.getURL()
        const title = wc.getTitle() || ''
        // Why nothing was read is part of the answer, so the chat can say it instead of one vague message.
        if (!webUrl(url)) return JSON.stringify({ error: 'empty' })
        let text: string
        try {
          // The document is fetched again with the browser's own session, which can reach the local network: only a public address, and only public redirects.
          if ((g.pdf || /\.pdf($|[?#])/i.test(url)) && !(await isPublicLink(url))) throw new Error('Private address')
          text =
            g.pdf || /\.pdf($|[?#])/i.test(url)
              ? await pdfText((await fetchDocument(wc, url, undefined, isPublicLink)).bytes)
              : await pageContent(wc).then((d) => d.selected || d.markdown_content)
        } catch (e) {
          const message = (e as Error).message
          return JSON.stringify({ error: message === 'Page changed' ? 'changed' : message === 'Document too large' ? 'tooLarge' : message === 'No document' || /timeout|aborted/i.test(message) ? 'timeout' : 'failed' })
        }
        // Address, page title and text, so the chat can say what was attached and how much of it.
        // The page moved on while it was being read: its text is not that of the address and title taken at the start.
        if (wc.getURL() !== url) return JSON.stringify({ error: 'changed' })
        if (!text.trim()) return JSON.stringify({ error: 'empty' })
        // A page longer than what is attached says how long it really was, so the cut is not a surprise.
        return JSON.stringify({ url, title, text: text.slice(0, READ_LIMIT), ...(text.length > READ_LIMIT ? { total: text.length } : {}) })
      }
    }
    return ''
  }
}
