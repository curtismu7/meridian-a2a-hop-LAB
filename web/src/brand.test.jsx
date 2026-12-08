import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AIRLINE, findRetiredNames } from './brand/airlineBrand.js'
import App from './App.jsx'
import SignInForm from './SignInForm.jsx'
import diagram from './diagrams/mh-delegation-chain.json'
import { cast, fillCast } from './cast.js'
import { LAB_TITLE } from './labTitle.js'

vi.mock('vite', () => ({ defineConfig: (config) => config }))
vi.mock('@vitejs/plugin-react', () => ({ default: () => ({ name: 'test-react' }) }))

const { default: viteConfig } = await import('../vite.config.js')

describe('the airline brand renders in both sign-in presentations', () => {
  it('uses the airline name in the page heading', async () => {
    window.history.replaceState(null, '', '#step-through')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: LAB_TITLE })).toBeInTheDocument()
  })

  it('substitutes the HTML title instead of shipping the Vite placeholder', async () => {
    const transform = viteConfig.plugins.find((plugin) => plugin.name === 'lab-title')?.transformIndexHtml
    const source = readFileSync('index.html', 'utf8')
    const transformed = await (typeof transform === 'function' ? transform(source) : transform?.handler(source))
    const page = document.createElement('template')
    page.innerHTML = transformed
    expect(page.content.querySelector('title')?.textContent).toBe(LAB_TITLE)
    expect(transformed).not.toContain('%LAB_TITLE%')
  })

  it('uses the full airline name in the Real credential form', () => {
    render(<SignInForm flowStatus="USERNAME_PASSWORD_REQUIRED" demoUser="jordan.ellis" onSubmit={() => {}} />)
    expect(screen.getByRole('heading', { name: `Sign in to ${AIRLINE.name}` })).toBeInTheDocument()
  })

  it('fills the diagram from the shared cast', () => {
    expect(fillCast(diagram.title)).toBe(`${AIRLINE.name}: one hop at a time`)
    expect(Object.values(cast).join(' ')).not.toContain(['Mer', 'idian'].join('') + ' Pay')
    expect(findRetiredNames(JSON.stringify(diagram))).toEqual([])
  })
})
