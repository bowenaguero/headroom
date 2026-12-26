# Changelog

## [0.7.0](https://github.com/bowenaguero/headroom/compare/v0.6.0...v0.7.0) (2026-12-26)


### Added

* lead with money left on plans that only have a monthly spend limit ([#19](https://github.com/bowenaguero/headroom/issues/19)) ([7a96f0b](https://github.com/bowenaguero/headroom/commit/7a96f0ba4df0445904cb19bf1f296839d4102470))
* **menu:** collapse the menu's sections by default, and refresh the README ([#31](https://github.com/bowenaguero/headroom/issues/31)) ([07b63b4](https://github.com/bowenaguero/headroom/commit/07b63b47864e53e9de125932c57f77b6d1441a05))
* **menu:** give the menu's sections one shape and slide them open ([#32](https://github.com/bowenaguero/headroom/issues/32)) ([08062cb](https://github.com/bowenaguero/headroom/commit/08062cbde78bab83667f64110c22b832fb95ee4e))
* restyle the menu and preferences with the Geist design system ([#20](https://github.com/bowenaguero/headroom/issues/20)) ([6bfcc61](https://github.com/bowenaguero/headroom/commit/6bfcc612a6fb0e50e6f30e704f85a0ad6cabd9c3))
* show Claude outages, session context and cache, and the week in the ring ([#27](https://github.com/bowenaguero/headroom/issues/27)) ([ca17ad3](https://github.com/bowenaguero/headroom/commit/ca17ad36041d031bf500c09d31832af8fc5f15e7))
* show the running version, and update from the preferences ([#22](https://github.com/bowenaguero/headroom/issues/22)) ([27e7ec4](https://github.com/bowenaguero/headroom/commit/27e7ec441c37195fe1a7e839f854a63b9c8cefbb))
* show what Claude Code is doing next to your usage ([#26](https://github.com/bowenaguero/headroom/issues/26)) ([8c026e3](https://github.com/bowenaguero/headroom/commit/8c026e38cbdeadd52e6f2f9909762eb35d446c8e))


### Fixed

* keep the top bar indicator visible when it names a limit ([#24](https://github.com/bowenaguero/headroom/issues/24)) ([ffceefb](https://github.com/bowenaguero/headroom/commit/ffceefbe6ca5e4a94533dd0e41bdf72ebd3e7c5d))
* **menu:** call the list of open sessions Sessions ([#29](https://github.com/bowenaguero/headroom/issues/29)) ([2d780ae](https://github.com/bowenaguero/headroom/commit/2d780aeddd6b9011d745427f5d17c2b865ebe461))

## [0.6.0](https://github.com/bowenaguero/headroom/compare/v0.5.1...v0.6.0) (2026-12-26)


### Added

* **menu:** collapse the menu's sections by default, and refresh the README ([#31](https://github.com/bowenaguero/headroom/issues/31)) ([07b63b4](https://github.com/bowenaguero/headroom/commit/07b63b47864e53e9de125932c57f77b6d1441a05))
* **menu:** give the menu's sections one shape and slide them open ([#32](https://github.com/bowenaguero/headroom/issues/32)) ([08062cb](https://github.com/bowenaguero/headroom/commit/08062cbde78bab83667f64110c22b832fb95ee4e))

## [0.5.1](https://github.com/bowenaguero/headroom/compare/v0.5.0...v0.5.1) (2026-12-26)


### Fixed

* **menu:** call the list of open sessions Sessions ([#29](https://github.com/bowenaguero/headroom/issues/29)) ([2d780ae](https://github.com/bowenaguero/headroom/commit/2d780aeddd6b9011d745427f5d17c2b865ebe461))

## [0.5.0](https://github.com/bowenaguero/headroom/compare/v0.4.1...v0.5.0) (2026-12-25)


### Added

* show Claude outages, session context and cache, and the week in the ring ([#27](https://github.com/bowenaguero/headroom/issues/27)) ([ca17ad3](https://github.com/bowenaguero/headroom/commit/ca17ad36041d031bf500c09d31832af8fc5f15e7))
* show what Claude Code is doing next to your usage ([#26](https://github.com/bowenaguero/headroom/issues/26)) ([8c026e3](https://github.com/bowenaguero/headroom/commit/8c026e38cbdeadd52e6f2f9909762eb35d446c8e))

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
