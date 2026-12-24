# Changelog

## [0.4.1](https://github.com/bowenaguero/headroom/compare/v0.4.0...v0.4.1) (2026-12-24)


### Fixed

* keep the top bar indicator visible when it names a limit ([#24](https://github.com/bowenaguero/headroom/issues/24)) ([ffceefb](https://github.com/bowenaguero/headroom/commit/ffceefbe6ca5e4a94533dd0e41bdf72ebd3e7c5d))

## [0.4.0](https://github.com/bowenaguero/headroom/compare/v0.3.0...v0.4.0) (2026-12-24)


### Added

* lead with money left on plans that only have a monthly spend limit ([#19](https://github.com/bowenaguero/headroom/issues/19)) ([7a96f0b](https://github.com/bowenaguero/headroom/commit/7a96f0ba4df0445904cb19bf1f296839d4102470))
* restyle the menu and preferences with the Geist design system ([#20](https://github.com/bowenaguero/headroom/issues/20)) ([6bfcc61](https://github.com/bowenaguero/headroom/commit/6bfcc612a6fb0e50e6f30e704f85a0ad6cabd9c3))
* show the running version, and update from the preferences ([#22](https://github.com/bowenaguero/headroom/issues/22)) ([27e7ec4](https://github.com/bowenaguero/headroom/commit/27e7ec441c37195fe1a7e839f854a63b9c8cefbb))

## [Unreleased]

### Added

- Plans whose only limit is a monthly spend cap, such as a Claude Enterprise seat, now show that limit: in the top bar, in the menu with its reset date and pace, and in alerts.

## [0.3.0] - 2026-12-21

### Added

- A local usage history, with a chart of the current session in the menu.
- A forecast of when you'll run out, based on your recent burn rate.
- A notification when a limit resets after running high.
- Claude Code usage by project and model.
- Top bar shortcuts: scroll to switch limits, middle-click to refresh, and a hotkey to open the menu.

### Changed

- The refresh pace now follows your activity, and backs off on errors.
- A design pass: clearer hierarchy in the menu, and preferences split into pages.
- Releases now include a `SHA256SUMS` file and a build provenance attestation.

## [0.2.0] - 2026-12-20

First public release.
