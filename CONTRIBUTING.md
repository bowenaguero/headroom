# Contributing

Bug reports, ideas and pull requests are welcome. For anything bigger than a small fix, please open an issue first so we can agree on the approach. Setup, tests and the project layout are in the [README](README.md#contributing).

## Commit messages

Releases are automated from commit messages on `main`, so they follow [Conventional Commits](https://www.conventionalcommits.org/). Pull requests are squash-merged, so it's the **pull request title** that counts:

```
<type>(optional scope): <what changed, for a user>
```

| Type | Use it for | Release |
| --- | --- | --- |
| `feat` | A new feature or visible improvement | Minor (0.3.0 → 0.4.0), listed under **Added** |
| `fix` | A bug fix | Patch (0.3.0 → 0.3.1), listed under **Fixed** |
| `perf` | A performance improvement | Patch, listed under **Changed** |
| `docs`, `refactor`, `test`, `ci`, `build`, `style`, `chore` | Everything else | None, and not in the changelog |

A breaking change gets a `!` after the type (`feat!: drop GNOME 45`) or a `BREAKING CHANGE:` footer. While Headroom is below 1.0, that bumps the minor version.

The description becomes a line in the changelog, so write it for users: `feat: show extra usage in the top bar`, not `feat: add extraUsage field to panel.js`.

## Releases

Merging to `main` doesn't release anything by itself. A bot keeps a `chore: release x.y.z` pull request open with the next version and changelog; merging it publishes the release. See [docs/install.md](docs/install.md#making-a-release-maintainers) for details.
