# Electron resolves the effective theme; the snapshot carries only the setting

The theme setting is a user preference (follow system, dark, or light). The effective theme, dark or light at this moment, is derived from that preference and the operating system's appearance. Electron is the single resolver: the main process passes the preference through unchanged, and both the main process and the renderer read the effective theme from Electron and subscribe to its changes. The snapshot carries the preference but never the effective theme. The snapshot transports state owned by the main process. The effective theme is owned by Electron and is directly observable in the renderer, so routing it through the snapshot would add a second copy that can fall out of sync.

## Considered Options

- **Resolve in the Workbench and publish through the snapshot**: the Workbench would depend on the system appearance, a concern outside coordination (ADR 0007). Each change would need a round trip through the main process, and during that window the rendered styles and the snapshot would disagree.
- **Resolve independently in each process**: two resolution paths must stay equivalent and each must track system appearance changes. Any divergence shows up as an inconsistent theme across the window chrome, the page, and the terminals.
- **Resolve in the main process and push the result over a dedicated channel**: this adds an IPC channel that only relays a value the renderer can already observe.

## Consequences

- The effective theme is the one piece of presentation state the renderer does not take from the snapshot. This exception is intentional and should not be removed for uniformity.
- Correct propagation from the setting to the rendered page depends on Electron and is verifiable only in the desktop suite. Tracking live changes in the system appearance is delegated to Electron and is outside test coverage.
