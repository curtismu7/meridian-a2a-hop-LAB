import { AIRLINE } from './brand/airlineBrand.js'
import ModeBanner from './ModeBanner.jsx'

// Real-mode pi.flow credentials go to this app's server, which drives the PingOne
// flow server-side. The browser never talks to the authorization server directly.
export default function SignInForm({ flowStatus, demoUser, onSubmit, source = 'mock', banner = '', simulation = false }) {
  return <>
    {simulation && <ModeBanner source={source} banner={banner} />}
    <div className="hop" data-testid="sign-in-form">
      <header className="hop-head">
        <h2>{`Sign in to ${AIRLINE.name}`}</h2>
        <p className="hop-blurb">
          Native PingOne flow ({flowStatus}). Your credentials go to this app's server, which drives the
          PingOne flow; the browser never talks to the authorization server directly.
        </p>
      </header>
      <form
        className="request"
        onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.target)
          onSubmit({ username: f.get('username'), password: f.get('password') })
        }}
      >
        <div className="req-row">
          <input name="username" aria-label="Username" placeholder="Username" defaultValue={demoUser} autoComplete="username" />
        </div>
        <div className="req-row">
          <input name="password" type="password" aria-label="Password" placeholder="Password" autoComplete="current-password" />
        </div>
        <button type="submit" className="send">
          Sign in
        </button>
      </form>
    </div>
  </>
}
