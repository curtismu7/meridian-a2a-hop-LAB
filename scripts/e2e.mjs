#!/usr/bin/env node
// E2E: Playwright happy path over the running app (Phase 1 fills in the hop steps).
import { chromium } from 'playwright'

const base = process.env.BASE_URL || 'http://127.0.0.1:7720'
const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto(base)
await page.waitForLoadState('networkidle')
await page.getByTestId('console-view').waitFor({ state: 'visible' })
await page.getByTestId('nav-steps').click()
// Preparation stays mounted (with its conversation) but is hidden by its host.
// Select the landmark of the visible walkthrough, not that retained Console's duplicate id.
const title = await page.textContent('main.page h1')
if (!/one hop at a time/i.test(title)) {
  console.error(`unexpected h1: ${title}`)
  process.exit(1)
}
console.log(`e2e ok: ${title}`)
await browser.close()
