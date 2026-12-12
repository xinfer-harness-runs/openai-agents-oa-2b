import type { Locator } from '@playwright/test'
import { test, expect } from './fixtures.js'

async function bounds(element: Locator) {
  await expect(element).toBeVisible()
  return (await element.boundingBox())!
}

const felt = 'rgb(23, 75, 64)'
const gold = 'rgb(237, 199, 129)'

for (const width of [1280, 390]) {
  test('R75 home panel, navigation and guide at ' + width, async ({ page }) => {
    const phone = width === 390
    await page.setViewportSize({ width, height: phone ? 844 : 720 })
    await page.goto('/')
    const header = page.getByRole('banner')
    const brand = header.getByRole('link', { name: 'Guandan' })
    const badge = brand.locator('b')
    const bar = await bounds(header)
    expect([bar.x, bar.y, bar.width, bar.height]).toEqual([0, 0, width, phone ? 50 : 64])
    await expect(header).toHaveCSS('border-bottom-width', '1px')
    await expect(brand).toHaveAttribute('href', '/')
    await expect(brand).toHaveCSS('font-family', /Georgia/)
    await expect(badge).toHaveText('♣')
    await expect(badge).toHaveCSS('color', gold)
    await expect(badge).toHaveCSS('background-color', felt)
    const square = await bounds(badge)
    expect(square.width).toEqual(square.height)
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 243, 233)')
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(38, 56, 47)')
    const panel = page.locator('.hero')
    const rect = await bounds(panel)
    expect(rect.x).toBeGreaterThanOrEqual(14)
    expect(rect.x).toBeLessThanOrEqual(56)
    expect(width - rect.x - rect.width).toBeCloseTo(rect.x)
    await expect(panel).toHaveCSS('background-color', felt)
    const heading = page.getByRole('heading', { name: 'Guandan', exact: true })
    const title = await bounds(heading)
    await expect(heading.locator('span')).toHaveText('掼 蛋')
    const sentence = page.getByText('A partnership card game. Play from two to ace with three bots at your table.')
    await expect(sentence).toBeVisible()
    const fan = panel.locator('[aria-hidden="true"]').filter({ has: page.locator('.poster') })
    const cards = fan.locator('.poster')
    await expect(cards).toHaveCount(3)
    const transforms = new Set<string>()
    for (const [i, face] of ['K♠', '2♥', 'A♣'].entries()) {
      const card = cards.nth(i)
      expect((await card.innerText()).replace(/\s/g, '')).toContain(face)
      const box = await bounds(card)
      transforms.add(await card.evaluate(el => getComputedStyle(el).transform))
      if (phone) expect(box.y + box.height).toBeLessThanOrEqual(title.y)
      else expect(box.x).toBeGreaterThan(width / 2)
    }
    expect(transforms.size).toBe(3)
    if (!phone) {
      expect(rect.height).toBeGreaterThanOrEqual(530)
      expect(title.x + title.width).toBeLessThanOrEqual(width / 2)
    }
    const signin = page.getByRole('link', { name: 'Sign in' })
    await expect(signin).toHaveCSS('background-color', gold)
    const signup = await bounds(page.getByRole('link', { name: 'Sign up' }))
    const primary = await bounds(signin)
    expect(signup.x).toBeGreaterThan(primary.x + primary.width)
    expect(signup.y).toBeLessThan(primary.y + primary.height)
    await header.getByRole('button', { name: '中文' }).click()
    await expect(heading.or(page.getByRole('heading', { name: '掼蛋', exact: true }))).toContainText('Guandan')
    await expect(page.getByText('四人两队的升级牌局。与三位机器人同桌，从2一路打到A。')).toBeVisible()
    await header.getByRole('link', { name: '关于' }).click()
    const guide = page.getByRole('article')
    const column = await bounds(guide)
    expect(column.width).toBeLessThanOrEqual(760)
    expect(column.x * 2 + column.width).toBeCloseTo(width)
    await expect(guide.getByRole('heading', { level: 2 })).toHaveCount(3)
    for (const h of await guide.getByRole('heading').all()) {
      await expect(h).toHaveCSS('font-family', /Georgia/)
      if (await h.evaluate(el => el.tagName === 'H2')) await expect(h).toHaveCSS('border-top-width', '1px')
    }
  })
}

test('R75 signed-in actions fill the column with room voice beside its checkbox', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('session', 'layout-fixture'))
  await page.route('**/api/invitations', route => route.fulfill({ json: [] }))
  await page.goto('/')
  const start = await bounds(page.getByRole('button', { name: 'Start a table with three bots' }))
  const checkbox = await bounds(page.getByRole('checkbox', { name: 'Room voice' }))
  const create = await bounds(page.getByRole('button', { name: 'Create private table' }))
  expect(start.width).toBeCloseTo(360)
  expect(create.width).toBeCloseTo(start.width)
  expect(checkbox.x).toBeCloseTo(start.x)
  expect(checkbox.width).toBeLessThan(24)
  expect(checkbox.y).toBeGreaterThan(start.y + start.height)
  expect(create.y).toBeGreaterThan(checkbox.y + checkbox.height)
})

test('R76 invitation links and empty message follow the home panel', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('session', 'layout-fixture'))
  let invitations: { tableId: string, creatorName: string }[] = []
  await page.route('**/api/invitations', route => route.fulfill({ json: invitations }))
  await page.goto('/')
  const list = page.getByRole('list', { name: 'Invitations' })
  await expect(list).toBeAttached()
  await expect(list).toBeEmpty()
  await expect(page.getByText('No invitations yet.')).toBeVisible()
  const panel = await bounds(page.locator('.hero'))
  const heading = await bounds(page.getByRole('heading', { name: 'Invitations' }))
  expect(heading.y).toBeGreaterThan(panel.y + panel.height)
  invitations = [{ tableId: 'sample', creatorName: 'Lin' }]
  await page.reload()
  await expect(list.getByRole('link', { name: 'Lin' })).toHaveAttribute('href', '/tables/sample')
  await expect(page.getByText('No invitations yet.')).toHaveCount(0)
})

for (const width of [1280, 390]) {
  test('R76 sheets, fields, links and seats at ' + width, async ({ page }) => {
    const phone = width === 390
    await page.setViewportSize({ width, height: phone ? 844 : 720 })
    await page.addInitScript(() => localStorage.setItem('session', 'layout-fixture'))
    await page.route('**/api/config', route => route.fulfill({ json: { email: true, siteKey: null } }))
    await page.route('**/api/tables/sample', route => route.fulfill({
      json: { seats: [{ name: 'Lin' }, 'bot', 'model', 'empty'], creator: true, seat: 0 }
    }))
    for (const [path, title] of [
      ['/signup', 'Sign up'], ['/signin', 'Sign in'],
      ['/forgot-password', 'Reset password'], ['/tables/sample', 'Private table']
    ]) {
      await page.goto(path)
      const sheet = page.locator('.sheet')
      const box = await bounds(sheet)
      expect(box.width).toBeLessThanOrEqual(500)
      expect(box.x * 2 + box.width).toBeCloseTo(width)
      if (phone) expect(box.x).toBeCloseTo(14)
      await expect(sheet).toHaveCSS('background-color', 'rgb(255, 253, 245)')
      await expect(sheet).toHaveCSS('border-top-color', felt)
      await expect(sheet).toHaveCSS('border-top-width', '5px')
      const heading = sheet.getByRole('heading', { name: title })
      await expect(heading).toHaveCSS('font-family', /Georgia/)
      const form = await bounds(sheet.locator('form'))
      for (const field of await sheet.locator('form label').all()) {
        const label = await bounds(field)
        const input = await bounds(field.locator('input'))
        expect(input.width).toBeCloseTo(form.width)
        expect(input.y).toBeGreaterThan(label.y + 8)
      }
      const button = sheet.locator('form button')
      expect((await bounds(button)).width).toBeCloseTo(form.width)
      if (path === '/tables/sample') {
        const seats = sheet.getByRole('listitem')
        await expect(seats).toHaveCount(4)
        for (const [i, name] of ['Lin', 'bot', 'AI player', 'empty'].entries()) {
          await expect(seats.nth(i)).toContainText('Seat ' + (i + 1))
          await expect(seats.nth(i).locator('strong')).toHaveText(name)
        }
        const [a, b, c, d] = await Promise.all((await seats.all()).map(bounds))
        expect(a.y).toBe(b.y)
        expect(c.y).toBe(d.y)
        expect(c.y).toBeGreaterThan(a.y)
        expect(b.x).toBeGreaterThan(a.x)
        const add = await bounds(sheet.getByRole('button', { name: 'Add bot' }))
        const ai = await bounds(sheet.getByRole('button', { name: 'Add AI player' }))
        expect(ai.y).toBeCloseTo(add.y)
        const start = sheet.getByRole('button', { name: 'Start match' })
        await expect(start).toHaveCSS('background-color', gold)
        expect((await bounds(start)).y).toBeGreaterThan(ai.y + ai.height)
      } else {
        await expect(button).toHaveCSS('background-color', gold)
        const links = sheet.getByRole('link')
        const first = await bounds(links.first())
        expect(first.x).toBeCloseTo(form.x)
        expect(first.y).toBeGreaterThan(form.y + form.height)
        if (path === '/signin') {
          const last = await bounds(links.last())
          expect(last.x + last.width).toBeCloseTo(form.x + form.width)
          expect(last.y).toBe(first.y)
        }
      }
    }
  })
}

test('R76 reset page keeps its sheet when email is unavailable', async ({ page }) => {
  await page.route('**/api/config', route => route.fulfill({ json: { email: false, siteKey: null } }))
  await page.goto('/forgot-password')
  const sheet = page.locator('.sheet')
  await expect(sheet.getByRole('heading', { name: 'Reset password' })).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(sheet.getByRole('textbox')).toHaveCount(0)
  await page.getByRole('button', { name: '中文' }).click()
  await expect(sheet.getByRole('heading', { name: '重置密码' })).toBeVisible()
})

test('R76 verification, refusal and code controls stay in the account sheet', async ({ page }) => {
  await page.route('**/api/config', route => route.fulfill({ json: { email: true, siteKey: 'fixture' } }))
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.turnstile = {
      render(el, options) { el.textContent = 'Verification'; options.callback('verified'); return 'widget' },
      remove() {}
    }`
  }))
  for (const [path, submit, endpoint, next] of [
    ['/signup', 'Sign up', 'signup', 'Confirm'],
    ['/forgot-password', 'Send code', 'password/forgot', 'Reset password']
  ]) {
    let status = 403
    await page.route('**/api/' + endpoint, route => route.fulfill({ status, json: {} }))
    await page.goto(path)
    const form = page.locator('.sheet form')
    await form.getByLabel('Email').fill('design@example.org')
    if (path === '/signup') {
      await form.getByLabel('Password').fill('longpassword')
      await form.getByLabel('Display name').fill('Lin')
    }
    const widget = form.getByText('Verification')
    const button = form.getByRole('button', { name: submit })
    const check = await bounds(widget)
    expect((await bounds(button)).y).toBeGreaterThanOrEqual(check.y + check.height)
    await button.click()
    await expect(form.getByRole('alert')).toHaveCSS('color', 'rgb(150, 61, 51)')
    status = 200
    await button.click()
    await expect(form.getByLabel('Code')).toBeVisible()
    const nextButton = form.getByRole('button', { name: next })
    await expect(nextButton).toHaveCSS('background-color', gold)
    expect((await bounds(nextButton)).width).toBeCloseTo((await bounds(form)).width)
  }
})

for (const width of [1280, 390]) {
  test('R75 runtime build label follows the translated brand at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 })
    await page.goto('/')
    const header = page.getByRole('banner')
    for (const name of ['Guandan', '掼蛋']) {
      const brand = header.getByRole('link', { name: name + ' oa-2', exact: true })
      const label = brand.getByText('oa-2', { exact: true })
      await expect(label).toBeVisible()
      await expect(label).toHaveCSS('color', 'rgb(107, 110, 104)')
      await expect(label).toHaveCSS('font-family', /sans-serif/)
      const title = await bounds(brand.getByText(name, { exact: true }))
      const tag = await bounds(label)
      expect(tag.x).toBeGreaterThanOrEqual(title.x + title.width)
      expect(tag.y + tag.height / 2).toBeGreaterThan(title.y)
      expect(tag.y + tag.height / 2).toBeLessThan(title.y + title.height)
      expect(tag.height).toBeLessThan(title.height)
      if (name === 'Guandan') await header.getByRole('button', { name: '中文' }).click()
    }
    await header.getByRole('link', { name: '关于' }).click()
    await expect(header.getByRole('link', { name: '掼蛋 oa-2', exact: true })).toBeVisible()
  })
}

test('R75 empty build label leaves just the brand name beside the club', async ({ page }) => {
  await page.route('**/about', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/data-build-label="[^"]*"/, 'data-build-label=""')
    await route.fulfill({ response, body })
  })
  await page.goto('/about')
  const brand = page.getByRole('banner').getByRole('link', { name: 'Guandan', exact: true })
  await expect(brand).toHaveText(/^♣\s*Guandan$/)
})
