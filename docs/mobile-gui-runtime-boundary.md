# Mobile GUI Runtime Boundary

Mobile operating systems are valid GUI targets, but they are not valid Kyuubiki
runtime hosts.

This is a product boundary, not a temporary implementation gap. iOS and Android
permission models do not provide the process, filesystem, socket, installer, or
long-running service control that Kyuubiki needs for local agents and orchestra.
The mobile surface should therefore be treated as a WebView control client.

## Allowed mobile role

A mobile GUI may:

- open Hub or Workbench as a WebView surface
- select a remote backend target
- authenticate to an orchestrator, gateway, or compatible service
- author and inspect workflows
- submit jobs to a remote runtime
- observe agents, mesh state, logs, progress, and results through public APIs
- export or share client-side reports when the platform allows it
- request credential operations through native secure-storage handles

## Forbidden mobile role

A mobile GUI must not:

- install or repair local Kyuubiki runtimes
- host orchestra
- host a Rust agent
- assume `localhost` is the execution backend
- write hidden runtime state outside visible app storage
- expose raw private keys, SSH keys, or long-lived tokens to the WebView layer
- bypass backend contracts by importing runtime internals

## Architectural consequence

The same GUI code should run in desktop WebView, browser, and mobile WebView
hosts, but the capabilities are different:

- desktop WebView can manage local workstation runtimes through Installer
- browser can control same-origin or configured remote backends
- mobile WebView can only control remote backends

Credential storage follows the same split. Desktop shells may use the
Kyuubiki-owned `.kyuubiki/credentials` sandbox, but mobile shells should bind
credentials through platform secure storage and pass only opaque handles,
fingerprints, and configured/not-configured state into the WebView. The
frontend should never assume that a mobile credential is a readable file path.

This is why GUI and runtime must stay decoupled. Mobile support is only viable
if Workbench is a stable client of backend contracts rather than a wrapper around
local agent processes.

## Implementation anchor

The frontend capability contract lives in:

- `apps/frontend/src/lib/api/gui-runtime-capabilities.ts`

Mobile host detection takes precedence over a native bridge. A mobile host
**or** a mobile manifest narrows both capability listings and binding selection.
The current policy accepts only explicitly mobile-supported Orchestra HTTP
control and read-only offline bundles. A read-only bundle alone does not
enable remote execution. A host probe describes the surface; it does not grant
server permissions.

It also exposes a backend-target decision helper so mobile shells can reject
`localhost`, `127.0.0.0/8`, and `[::1]` backend targets before users accidentally
point the WebView at a runtime that can only exist on a desktop host.

For [study and workflow exchange](app-runtime-boundaries.md#workbench-and-headless-exchange),
the host supplies document operations and backend clients. A future mobile
host can omit file picking or saving, or bind them to platform dialogs, without
changing the job format or loading Lese to read a receipt. There is no mobile
shell, OS document picker or device acceptance implied by these contract tests.

For [study continuation](app-runtime-boundaries.md#what-survives-changing-hosts),
keep the verified archive, automation grant and host attachment separate.
The browser adapter currently requires an approved desktop parent. A future
host must supply its own lifecycle events and fresh approval against the same
accessible project library. A pasted reference is neither permission to run
nor an instruction to connect to the former host.
