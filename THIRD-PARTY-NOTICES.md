# Third-Party Notices

The packaged extension bundles the following third-party libraries. Each is
distributed under the MIT License, reproduced below with its copyright notice.

## jsonc-parser 3.3.1

Copyright (c) Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## pinyin-pro 3.29.5

MIT License

Copyright (c) 2022-present zh-lx

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## sortablejs 1.15.7

MIT License

Copyright (c) 2019 All contributors to Sortable

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## rime-pinyin-simp (experimental lexicon data)

- Source: https://github.com/rime/rime-pinyin-simp
- Pinned upstream commit: 615f87326eb3a03bc529c1e0c63b2f6bd30fa456
- License: Apache License 2.0; full text and AUTHORS are vendored at third_party/rime-pinyin-simp/LICENSE and AUTHORS.
- Source file pinyin_simp.dict.yaml is read-only experimental source data. `resources/rime-pinyin-simp.index.json.gz` is a derived compact index (normalized records plus pinyin-pro experimental tone readings) for the extension runtime; raw third_party source files are not shipped.
- Modifications: normalized fields, ordering for lookup, and added experimental deterministic tone readings. Original data file is unmodified.

## mozillazg/pinyin-data (vendored development source, not yet loaded by runtime)

- Source: https://github.com/mozillazg/pinyin-data
- Pinned commit: 5294a278fbb187bd8fe966b7e83151e0416f22b3
- License: MIT; full text is at third_party/open-lexicons/mozillazg-pinyin-data/LICENSE.
- Vendored unmodified sources: pinyin.txt (985,564 bytes, SHA256 5242BB4FB1EFE352A9EEDA8276C00CB6A503560F2C4A579382E9E2691E9846DC), kMandarin_8105.txt (168,050 bytes, SHA256 3538219DB8EF4809E8DE51C82655AEDABACBC54F92ACBE6A0E6925156F845F76).
- Modifications: none. These raw source tables are currently vendored for open-lexicon intake only; no runtime index has yet been generated from them.
- Upstream README states the data is assembled from Unihan pinyin fields; original upstream licensing and attribution are retained.
- Full audit and optional recommendation list: docs/LEXICON-CATALOG.md and docs/lexicon-catalog.json.

## iDvel/rime-ice (雾凇拼音) — bundled optional GPL-3.0-only lexicon archive

- Source: https://github.com/iDvel/rime-ice
- Pinned commit: 1b6b7d8f02889df9a7fb17e6597bcb4b3835c8f9
- Distributed file: resources/lexicon-packs/rime-ice/upstream.tar.gz (unmodified upstream source archive; 16,786,446 bytes; SHA256 AD55A020D6DE3D3A4CD26FA4411B6C7D546865A14D952F14F1C848E77C71D672).
- Upstream README license declaration: GPL-3.0 (only). Full GNU GPLv3 text is bundled at resources/lexicon-packs/rime-ice/LICENSE. The original upstream README and Credits are bundled unmodified alongside it.
- Modifications: none. The archive is packaged as an optional, default-disabled plugin. First-stage integration does not execute Lua or other upstream code and does not yet contribute candidates. The AGPL-3.0-only extension and this GPL-3.0-only plugin are distributed together with upstream notices retained; the plugin is not relicensed. See resources/lexicon-packs/rime-ice/NOTICE.md. This notice is not legal advice.
- Mixed sources: upstream others/docs/Credits.md credits Unihan (Unicode License V3), rime-essay-simp (LGPL-3.0), THUOCL (MIT), Tencent word vectors (CC BY 3.0), melt_eng (Apache-2.0), rime-radical-pinyin and individual Lua authors under GPL-3.0/MIT/LGPL-3.0 as listed inside the untouched archive. Those components retain their own notices and licenses.
