# Host allow-list spec

**Status:** verified  **Owner:** curtismu7

## Goal
Refuse foreign Host headers before any Meridian route or static file so a DNS-rebinding page cannot read captured data or start Mock/Real flows. Follow `obo-lab-LAB/server/src/safety.js` (`hostCheck`): loopback names and validated, case-insensitive `LAB_ALLOWED_HOSTS` hostnames are accepted on any incoming port.

## Acceptance criteria (each one a runnable check)
1. Supertest requests using `127.0.0.1`, `localhost`, `[::1]`, and their non-default ports pass; the lab-specific proxy name is always allowed, including when `LAB_ALLOWED_HOSTS` adds only a custom hostname. Bracket suffixes, bracketed DNS/IPv4 names, and unterminated brackets get 403.
2. `evil.example` receives 403 `bad_host` on `GET /api/flow/captured`, `POST /api/flow/run`, and `/`; adding `X-Forwarded-Host` does not change that. Every case fails without the middleware and passes with it.
3. In Real mode with an injected stub flow, an evil Host cannot read captures or invoke `runStep`; an allowed proxy Host can use the stubbed route. No tenant call is made.
4. Fresh `npm ci && npm test` and a Docker build pass. A disposable container on `127.0.0.1:7721` proves loopback, proxy/configured Hosts, health, and foreign-Host 403 behavior. Port 7720 and its existing container are untouched.
5. An independent opencode review examines the exact committed diff; a draft PR records the results. No merge.

## Unhappy paths
- Missing or foreign Host: fail closed with 403 before body parsing, flow execution, or static serving.
- Hostname case and ports: normalize case and ignore ports; validate configured names at request time.
- Malformed `LAB_ALLOWED_HOSTS` entries (URLs or `name:port`) are logged once per app instance and ignored. Valid configured names, the proxy name, loopback, and health remain available; no malformed entry authorizes a foreign Host.
- Forged forwarding header: Host is the sole allow-list source; never trust `X-Forwarded-Host`.
- Upstream unavailable: out of scope; injected Real-flow stubs prove no flow is entered for a rejected request.

## Out of scope
- Same-origin write policy, proxy configuration, UI changes, live tenant/gateway checks, and PR #47's work.
- Rebuilding or restarting the owner's live Real container on 7720.

## Protected / must not break
- Existing Mock and Real flows, redaction, token and trace evidence, static hosting, healthcheck, and loopback-only Docker publishing.
- PR #47 and `server/src/app.js` conflict surface: add only a small self-contained middleware block near app creation.

## Verification plan
Write Host and Real-stub tests first; run them against original `app.js` to see RED, then against the fix to see GREEN. Run the full local gate sequentially because the Air is unreachable, build/boot an isolated no-env Docker image on 7721, inspect `/api/info` and `/api/health`, review the exact diff, and update the shared status rows. The owner performs any live Real check and merge decision.
