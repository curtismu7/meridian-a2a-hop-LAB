export default function ModeBanner({ source = 'mock', banner }) {
  const description = banner || (source === 'mock'
    ? 'Simulation: every issuer, door and tool on this page is local. Nothing leaves this machine.'
    : 'Real mode: the configured identity and gateway systems may be contacted; responses and redacted evidence are shown.')
  return <section className="banner simulation" aria-label="Mode and source">
    <span className={`shell-badge${source === 'real' ? ' shell-badge--real' : ''}`} data-testid="mode-badge">{source === 'real' ? 'Real' : 'Mock'}</span>
    {' '}{description}
  </section>
}
