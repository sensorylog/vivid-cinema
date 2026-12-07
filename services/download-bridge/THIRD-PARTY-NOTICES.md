# Third-party notices

## Gopeed

- Project: Gopeed
- Version: v2.0.0
- Pinned source commit: `6f8cb78d404b39256afea22bf7981b58b92587cb`
- Source: https://github.com/GopeedLab/gopeed/tree/6f8cb78d404b39256afea22bf7981b58b92587cb
- License: GNU General Public License v3.0 (GPL-3.0)
- The deployment Compose file uses the upstream `liwei2633/gopeed:v2.0.0` image, pinned by its multi-platform manifest digest. The upstream Gopeed source and license are available at the linked source repository.

Vivid communicates with Gopeed through its documented private REST API. The Vivid Gopeed client does not import Gopeed code or link Gopeed libraries.

## CT-SaaS

- Project: CT-SaaS
- Source: https://github.com/vinzabe/CT-SaaS
- License: GNU Affero General Public License v3.0 (AGPL-3.0)

CT-SaaS source is not vendored or built into this branch. The Vivid control plane implements selected service-level patterns after auditing CT-SaaS; its active torrent engine's `DownloadAll()` behavior is not used.

This notice is informational and is not legal advice. Before distributing combined software or deploying a modified upstream component, review the applicable license obligations with qualified counsel.
