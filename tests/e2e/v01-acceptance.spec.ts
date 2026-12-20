import { test, expect, _electron as electron } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { makePdf } from '../fixtures/make-pdf'

test('offline desktop learning loop', async ({ baseURL }, info) => {
  expect(baseURL).toBeUndefined()
  const root = await mkdtemp(join(tmpdir(), 'sinter-e2e-'))
  const ws = join(root, 'project'),
    data = join(root, 'profile')
  await mkdir(ws)
  await mkdir(data)
  const server = createServer((req, res) => {
    if (req.url === '/paper.pdf' || req.url === '/inline.pdf') {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': req.url === '/inline.pdf' ? 'inline' : 'attachment; filename="paper.pdf"'
      })
      res.end(
        makePdf([Array.from({ length: 10 }, (_, i) => ({ x: 60, y: 730 - i * 22, size: 12, text: 'Visible light and atmospheric scattering.' }))])
      )
    } else {
      res.setHeader('Content-Type', 'text/html')
      res.end(
        '<title>Light</title><article><h1>Light</h1><p>' +
          'Short wavelengths are scattered by the atmosphere. '.repeat(10) +
          '</p><a href="/paper.pdf">PDF</a></article>'
      )
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error()
  const url = 'http://127.0.0.1:' + address.port
  const entry = resolve('out/fixture/index.js')
  expect(await readFile(entry, 'utf8')).toContain('The sky scatters light.')
  const launch = () =>
    electron.launch({
      args: [entry, '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
      env: { ...process.env, SINTER_USER_DATA_DIR: data, SINTER_BACKGROUND: '1' }
    })
  let app = await launch()
  try {
    const page = await app.firstWindow()
    page.on('pageerror', (e) => console.error(e.message))
    await app.evaluate(({ dialog }, ws) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [ws] })
    }, ws)
    await page.getByText('New Workspace…').click()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('Browser').click()
    const input = page.getByPlaceholder('Enter a web address, or search with Google…')
    await input.fill(url)
    await input.press('Enter')
    await expect(page.locator('[data-tab-id^="web_"]')).toContainText('Light')
    const guestVisible = () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.contentView.children.some((v) => v.getVisible() && v.getBounds().width > 0)
      )
    await expect.poll(guestVisible).toBe(true)
    await page.keyboard.press('Meta+k')
    await expect.poll(guestVisible).toBe(false)
    await page.keyboard.press('Escape')
    await expect.poll(guestVisible).toBe(true)
    await app.evaluate(({ Menu, webContents }, url) => {
      const guest = webContents.getAllWebContents().find((w) => w.getURL().startsWith(url))!
      const original = Menu.prototype.popup
      Menu.prototype.popup = function () {
        Menu.prototype.popup = original
        this.items[0]!.click()
      }
      guest.sendInputEvent({ type: 'mouseDown', x: 60, y: 60, button: 'right', clickCount: 1 })
      guest.sendInputEvent({ type: 'mouseUp', x: 60, y: 60, button: 'right', clickCount: 1 })
    }, url)
    await expect(page.getByText('Why is the sky blue?', { exact: true })).toBeVisible()
    await page
      .getByRole('button', { name: /Explore ↗/ })
      .first()
      .click()
    const chat = page.getByPlaceholder('Ask a question or type /q to queue it')
    await chat.fill('/q More light?')
    await chat.press('Enter')
    await expect(page.locator('article').filter({ hasText: 'More light?' })).toHaveCount(1)
    await button('Link page').click()
    await expect(page.getByTestId('attachment-chip')).toContainText('This turn only')
    await chat.fill('Explain')
    await chat.press('Enter')
    await page.getByRole('button', { name: 'Only add to the queue: What is scattering?' }).click()
    await page
      .locator('[data-source=session]')
      .last()
      .evaluate((el) => window.getSelection()?.selectAllChildren(el))
    await page.keyboard.press('Meta+j')
    const queue = async () => JSON.parse(await readFile(join(ws, '.workbench/queue.json'), 'utf8')) as { source: string; status: string }[]
    await expect.poll(async () => new Set((await queue()).map((q) => q.source)).size).toBe(4)
    await expect(button('Link page')).toBeVisible()
    await chat.fill('Continue')
    await chat.press('Enter')
    await expect.poll(async () => (await queue()).every((q) => q.status === 'suspected_resolved')).toBe(true)
    let resolved = 0
    for (const q of await queue()) {
      expect(q.status).toBe('suspected_resolved')
      await button('Confirm resolution').first().click()
      await expect.poll(async () => (await queue()).filter((x) => x.status === 'resolved').length).toBe(++resolved)
    }
    await button('Compile now').click()
    const concept = () => readFile(join(ws, 'concepts/optics.md'), 'utf8')
    await expect.poll(concept).toContain('status: mastered')
    await expect.poll(concept).toContain('Compiled')
    await page.getByTestId('left-tree').getByText('Optics', { exact: true }).click()
    // R-DESK-06: a concept opens for reading; editing is one click away.
    await expect(page.getByTestId('concept-read')).toBeVisible()
    await button('Edit').click()
    await page.getByLabel('Markdown').fill('Preserved draft')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
    await button('Cancel').click()
    await expect(page.getByLabel('Markdown')).toHaveValue('Preserved draft')
    await page.locator('[data-tab-id="c_01"] button').click()
    await button('Cancel').click()
    await expect(page.getByLabel('Markdown')).toHaveValue('Preserved draft')
    await page.getByLabel('Markdown').fill('Manual edit')
    await button('Save ⌘S').click()
    await expect.poll(concept).toContain('Manual edit')
    await page.keyboard.press('Meta+Shift+z')
    await page
      .getByRole('dialog')
      .getByText(/Edited a concept/)
      .first()
      .click()
    await button('Restore').click()
    await button('Confirm restore').click()
    await expect.poll(concept).toContain('Compiled')
    for (const text of ['One', 'Two', 'Three']) {
      await page.keyboard.press('Meta+Shift+f')
      const field = page.getByPlaceholder('What happened?')
      await field.fill(text)
      await field.press('Enter')
      await expect(field).toHaveCount(0)
    }
    const file = join(root, 'report.md')
    await page.keyboard.press('Meta+k')
    // R-DESK-09: the palette's results are options.
    await page.getByRole('option', { name: 'Export Test Diagnostic Report' }).click()
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' })
    })
    await button('Save .md…').click()
    await expect(page.getByText('Export cancelled')).toBeVisible()
    expect(await readdir(root)).not.toContain('report.md')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, file)
    await button('Save .md…').click()
    await expect.poll(() => readFile(file, 'utf8').catch(() => '')).toContain('Three')
    const report = await readFile(file, 'utf8')
    expect(report.match(/^## /gm)).toHaveLength(3)
    expect(report).toContain('latest_snapshot_id')
    expect(report).toContain('anchor_trace_id')
    expect(report).toEqual(await page.getByRole('dialog').locator('pre').textContent())
    await page.keyboard.press('Escape')
    expect(await readFile(join(ws, 'INDEX.md'), 'utf8')).toContain('Optics')
    await page.locator('[data-tab-id^="web_"]').click()
    await expect.poll(guestVisible).toBe(true)
    const pdf = () =>
      app.evaluate(({ webContents }, url) => {
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().startsWith(url))!
          .downloadURL(url + '/paper.pdf')
      }, url)
    await app.evaluate(async ({ webContents }, url) => {
      const guest = webContents.getAllWebContents().find((w) => w.getURL().startsWith(url))!
      await guest.executeJavaScript("getSelection().selectAllChildren(document.querySelector('h1'))")
      guest.focus()
      guest.sendInputEvent({ type: 'keyDown', keyCode: 'J', modifiers: ['meta'] })
      guest.sendInputEvent({ type: 'keyUp', keyCode: 'J', modifiers: ['meta'] })
    }, url)
    await expect.poll(() => readFile(join(ws, '.workbench/queue.json'), 'utf8')).toContain('"browser"')
    await input.fill(url + '/inline.pdf')
    await input.press('Enter')
    await expect
      .poll(() =>
        app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().endsWith('/inline.pdf') && !w.isLoading()))
      )
      .toBe(true)
    await button('Ingest page').click()
    await expect.poll(async () => (await readdir(join(ws, 'raw'))).filter((f) => f.endsWith('.pdf')).length).toBe(1)
    await input.fill(url + '/')
    await input.press('Enter')
    await expect(page.locator('[data-tab-id^="web_"]')).toContainText('Light')
    await pdf()

    await expect.poll(async () => await readFile(join(ws, 'concepts/optics.md'), 'utf8')).toContain('.pdf')
    await expect.poll(async () => (await readdir(join(ws, 'raw'))).filter((f) => f.endsWith('.pdf')).length).toBe(2)
    await page.getByRole('switch', { name: 'Save downloads to sources' }).uncheck()
    await expect.poll(async () => JSON.parse(await readFile(join(ws, '.workbench/workspace_state.json'), 'utf8')).auto).toBe(false)
    const off = await app.evaluate(
      ({ webContents }, url) =>
        new Promise<boolean>((done) => {
          const guest = webContents.getAllWebContents().find((w) => w.getURL().startsWith(url))!
          guest.session.once('will-download', (e, item) => {
            const empty = !item.getSavePath()
            e.preventDefault()
            done(empty)
          })
          guest.downloadURL(url + '/paper.pdf')
        }),
      url
    )
    expect(off).toBe(true)
    expect((await readdir(join(ws, 'raw'))).filter((f) => f.endsWith('.pdf'))).toHaveLength(2)
    const other = join(root, 'other')
    await mkdir(other)
    await app.evaluate(({ dialog }, other) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [other] })
    }, other)
    await page.keyboard.press('Meta+o')
    await expect(page.getByTestId('no-session')).toBeVisible()
    expect(await readdir(join(other, 'raw'))).toEqual([])
    await page.locator('[aria-haspopup=menu]').click()
    await page.getByRole('menuitem', { name: /project/ }).click()
    await expect(input).toHaveValue(url + '/')
    await app.close()
    app = await launch()
    const reopened = await app.firstWindow()
    await expect(reopened.getByPlaceholder('Enter a web address, or search with Google…')).toHaveValue(url + '/')
    await expect(reopened.getByRole('switch', { name: 'Save downloads to sources' })).not.toBeChecked()
    await expect(reopened.locator('[data-tab-id^="sess_"]')).toHaveCount(1)
    await reopened.locator('[data-tab-id^="sess_"]').click()
    await expect(reopened.getByTestId('chat-view')).toBeVisible()
    const firstTab = reopened.locator('[data-tab-id^="sess_"]').first()
    await reopened
      .getByRole('button', { name: /Explore ↗/ })
      .first()
      .click()
    const secondTab = reopened.locator('[data-tab-id^="sess_"]').last()
    await expect(reopened.locator('[data-tab-id^="sess_"]')).toHaveCount(2)
    const area = (await reopened.locator('[data-pane=center]').boundingBox())!
    const from = (await secondTab.boundingBox())!
    await reopened.mouse.move(from.x + 8, from.y + 9)
    await reopened.mouse.down()
    await reopened.mouse.move(area.x + area.width - 14, area.y + 200, { steps: 30 })
    await reopened.mouse.up()
    await expect(reopened.locator('[data-pane=center] [role=tablist]')).toHaveCount(2)
    await firstTab.click()
    const inputs = reopened.getByPlaceholder('Ask a question or type /q to queue it').filter({ visible: true })
    await expect(inputs).toHaveCount(2)
    await inputs.first().fill('Left')
    await inputs.last().fill('Right')
    await expect(inputs.first()).toHaveValue('Left')
    await expect(inputs.last()).toHaveValue('Right')
    await reopened.screenshot({ path: info.outputPath('split.png') })
    // R-DESK-08: an idle, saved session closes without a question.
    await secondTab.locator('button').click()
    await expect(reopened.getByRole('dialog')).toHaveCount(0)
    await expect(inputs).toHaveCount(1)
    await expect(inputs.first()).toHaveValue('Left')
    await inputs.first().fill('')
    await reopened.getByRole('tab', { name: 'Graph' }).click()
    await expect(reopened.locator('.react-flow__node').first()).toBeVisible()
    for (const width of [1280, 720]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setSize(width, 720), width)
      await expect.poll(() => reopened.evaluate(() => innerWidth)).toBe(width)
      for (const lang of ['en', 'zh-CN']) {
        if ((await reopened.locator('html').getAttribute('lang')) !== lang) await reopened.locator('button[title^="Switch Language"]').click()
        for (const theme of ['light', 'dark']) {
          if ((await reopened.locator('html').getAttribute('data-theme')) !== theme)
            await reopened.locator('button[aria-label^="Switch Theme"],button[aria-label^="切换主题"]').click()
          await expect(reopened.locator('html')).toHaveAttribute('data-theme', theme)
          await expect(reopened.locator('html')).toHaveAttribute('lang', lang)
          expect(
            await reopened
              .locator('header')
              .first()
              .evaluate((el) => el.scrollWidth <= el.clientWidth)
          ).toBe(true)
          await reopened.evaluate(async () => {
            await document.fonts.ready
            await Promise.allSettled(
              document
                .getAnimations()
                .filter((a) => a.effect?.getTiming().iterations !== Infinity)
                .map((a) => a.finished)
            )
          })
          await reopened.screenshot({ path: info.outputPath([width, lang, theme].join('-') + '.png') })
        }
      }
    }
  } catch (e) {
    const page = await app.firstWindow()
    await page.screenshot({ path: info.outputPath('failure.png') }).catch(() => {})
    console.log((await page.locator('body').innerText()).slice(-1150))
    const dir = join(ws, '.workbench/logs')
    for (const name of await readdir(dir).catch(() => [])) {
      if (name.endsWith('.jsonl')) await info.attach('fixture.log', { body: await readFile(join(dir, name)), contentType: 'text/plain' })
    }
    throw e
  } finally {
    server.close()
    await app.close()
    await rm(root, { recursive: true, force: true })
  }
})
