# Bundled optional lexicon plugin: iDvel/rime-ice

This resource directory distributes an unmodified upstream source archive. The extension does not claim authorship or ownership of its contents.

- Project: 雾凇拼音 / rime-ice
- Upstream: https://github.com/iDvel/rime-ice
- Pinned commit: `1b6b7d8f02889df9a7fb17e6597bcb4b3835c8f9`
- Original upstream archive: https://codeload.github.com/iDvel/rime-ice/tar.gz/1b6b7d8f02889df9a7fb17e6597bcb4b3835c8f9
- Archive file: `upstream.tar.gz`
- Bytes: 16,786,446
- SHA256: `AD55A020D6DE3D3A4CD26FA4411B6C7D546865A14D952F14F1C848E77C71D672`
- Modifications to archive: none. `upstream.zip` naming in the design notes is superseded by the actual untouched GitHub `.tar.gz` source archive.
- Upstream project license declaration: GPL-3.0-only; the full GNU GPLv3 text is reproduced in `LICENSE`. The archive's `UPSTREAM-README.md` and `UPSTREAM-CREDITS.md` are unmodified copies for offline notice.

## Combined distribution

The extension's original code is AGPL-3.0-only. The combined distribution retains the upstream GPL-3.0-only license and notices for the plugin; the plugin is not relicensed as AGPL. AGPLv3 and GPLv3 are designed to be combinable under AGPLv3 section 13 while complying with the GPLv3 terms for GPL-covered components. Consult project counsel for any commercial redistribution. No technical restriction is added to the plugin source or archive.

The exact upstream source (including build/config/data source files) is retained verbatim in this package at the pinned commit. Extension-side loader code and build/audit scripts are available in the project source under AGPL-3.0-only.

## Other licenses inside the upstream archive

This is not a single-license repository in practice. The upstream `others/docs/Credits.md` (preserved verbatim as `UPSTREAM-CREDITS.md`) credits at least the following separate sources and licenses; the original archive with all file-level notices is retained unmodified:

- Unicode Unihan — Unicode License V3;
- rime-essay-simp — LGPL-3.0;
- THUOCL — MIT;
- Tencent word vectors — CC BY 3.0, attribution to Tencent AI Lab, organized by @Huandeep;
- melt_eng code/lexicon — Apache-2.0, @tumuyan;
- rime-radical-pinyin components/search Lua — GPL-3.0, @mirtlecn (source files also contain copyright headers);
- unicode Lua component — MIT, @shewer;
- number/renminbi uppercase Lua — LGPL-3.0, @98wubi;
- additional credits including public-domain materials, community proofreading and contributors as listed in the upstream Credits and README.

The root GPL-3.0 text does not erase third-party attribution or other-license obligations. Preserve the whole archive, `UPSTREAM-CREDITS.md`, `UPSTREAM-README.md`, and `LICENSE` when redistributing this pack. If any upstream file's provenance is later found insufficiently clear, obtain permission or remove/replace that component in a new pinned version rather than relabeling it.

## First-version runtime boundary

- Bundled in the extension package; default globally disabled.
- The host may verify the archive size/SHA256 and read text tables only after explicit enablement.
- No upstream Lua, scripts, patches or theme code is executed by the extension.
- The user's own Rime installation directory and personal user databases are not read or modified.
- After explicit opt-in, the host-side rime-ice adapter verifies the archive in memory and parses only the plain tab-separated dictionary tables imported by `rime_ice.dict.yaml`. Its contributions join the existing quick-suggestion query as additional candidates; disabling the plugin releases the adapter index and stops contributions. No upstream Lua, scripts, YAML executable features or patches are evaluated.
