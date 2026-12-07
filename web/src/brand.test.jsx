import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AIRLINE, findRetiredNames } from './brand/airlineBrand.js'
import App from './App.jsx'
import SignInForm from './SignInForm.jsx'
import diagram from './diagrams/mh-delegation-chain.json'
import { cast, fillCast } from './cast.js'
import { LAB_TITLE } from './labTitle.js'
import builtHtml from '../dist/index.html?raw'

describe('the airline brand renders in both sign-in presentations', () => {
  it('uses the airline name in the page heading', () => {
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: LAB_TITLE })).toBeInTheDocument()
  })

  it('builds the HTML title instead of shipping the Vite placeholder', () => {
    const page = document.createElement('template')
    page.innerHTML = builtHtml
    expect(page.content.querySelector('title')?.textContent).toBe(LAB_TITLE)
    expect(builtHtml).not.toContain('%LAB_TITLE%')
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
