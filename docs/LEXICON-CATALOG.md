# 开源词库／汉字数据源清单

本清单把“可随扩展内置的数据”“适合推荐用户自行安装的输入方案”和“许可证尚不允许直接分发的数据”分开。代码仓库的许可证不一定覆盖仓库全部数据，下载和再分发前应以各数据文件自身的声明为准。本清单不构成法律意见。

## 一、可直接内置的数据

### 1. 已收入仓库：mozillazg/pinyin-data（单字拼音／多音字）

- 来源：https://github.com/mozillazg/pinyin-data
- 固定提交：`5294a278fbb187bd8fe966b7e83151e0416f22b3`
- 仓库许可证：MIT，全文已保存 `third_party/open-lexicons/mozillazg-pinyin-data/LICENSE`。
- 上游 README 说明数据从 Unihan 的多个拼音字段整理而来，涉及历史来源；再分发时应保留上游 LICENSE 与本清单来源，不把数据宣称为本项目原创。
- 已收集到仓库但不随运行包加载：
  - `pinyin.txt` — 985,564 bytes — SHA256 `5242BB4FB1EFE352A9EEDA8276C00CB6A503560F2C4A579382E9E2691E9846DC`
  - `kMandarin_8105.txt` — 168,050 bytes — SHA256 `3538219DB8EF4809E8DE51C82655AEDABACBC54F92ACBE6A0E6925156F845F76`
- 建议用途：`pinyin.txt` 可做单字兜底读音表；`kMandarin_8105.txt` 只覆盖通用规范汉字，体积小，适合轻量分片。
- 必须保留“字符可能有多个读音”的事实，不能只取第一个音作唯一正读。声调过滤默认用有证据的读音集合；词级读音优先于逐字兜底。
- 体积小、来源固定、MIT 明确，列为第一批内置候选。当前仅 vendor 原始来源，尚未生成运行时索引，也不修改其原始文件。

### 2. Unicode Unihan Database（声调／总笔画／部首属性）

- 来源：https://www.unicode.org/charts/unihan.html ，许可证：https://www.unicode.org/license.txt （Unicode License）。
- 建议只抽取需要的字段形成项目自制派生表，不分发完整 Unihan：
  - `kMandarin`：常见普通话读音，可作缺省首读兜底；
  - `kHanyuPinyin`：多音及释义位置，保留全部读音；
  - `kTotalStrokes`：整字／部件总笔画，用于 IDS 属部部件计数；
  - `kRSUnicode`：部首＋残余笔画，可辅助校验，但不等同于结构或属部笔画；
  - 简繁／异体映射可辅助规范化。
- 建议列为可直接内置的上游字段源。构建时必须固定 Unicode 版本，保留 Unicode 许可证与归属。未提取的字段不打包；不要将 Unihan 单字读音当作词级声调消歧证据。
- 目前尚未下载、未计算哈希、未抽取字段。

### 3. CC-CEDICT（词级带调拼音）

- 下载页：https://www.mdbg.net/chinese/dictionary?page=cc-cedict
- 官方页面明确：Creative Commons Attribution-ShareAlike 4.0 International。
- 适合：词组带调拼音、多音词条；可作声调证据与开源术语导入的原始来源之一。
- 可以内置，但属于有归属与相同方式共享义务的数据。若内置派生的声调索引，应：
  - 标明来源、许可证与是否修改；
  - 保留原始归属与上游链接；
  - 对衍生声调数据按相同许可证提供，并说明获取原始数据的方法；
  - 不把 CC-CEDICT 数据错误标成 MIT。
- 目前尚未完整下载入库；只有官方许可证文字已核对。

### 4. mozillazg/phrase-pinyin-data 的 `cc_cedict.txt`（仅限来源清晰子集）

- 来源：https://github.com/mozillazg/phrase-pinyin-data
- 固定提交：`99b9fa87503f6598c94dd7c083c170b71675410b`
- 仓库声明 MIT；README 说明数据文件来源不同：`cc_cedict.txt` 来自 CC-CEDICT，`pinyin.txt` 是短语数据，另含来自其他网站的词典文件。
- 建议只考虑 `cc_cedict.txt` 这一来源清晰的派生文件，并同时遵守 CC-CEDICT 的 CC BY-SA 4.0；不建议把 `zdic_cibs.txt`、`zdic_cybs.txt`、`large_pinyin.txt` 直接内置，因为其上游抓取数据的再分发授权不明确。
- 本文件约 2,680,510 bytes，许可证虽已核对但下载未在审计时限内完成，**未 vendor、未计算最终哈希**。下一轮可重试下载并逐条校验。

### 5. Hanzi Writer Data／Make Me a Hanzi 字形数据（可选内置，注意许可证）

- Hanzi Writer Data：https://github.com/chanind/hanzi-writer-data
  - `ARPHICPL.TXT` 已读取：数据适用 Arphic Public License；
  - 笔画 SVG 路径可用于统计笔画数量，但体积大，不应直接整库塞入扩展；
  - 若取派生笔画数/带，需按许可证作出修改说明、保留许可文本并确保修改数据按相同条件可得。
- Make Me a Hanzi：https://github.com/skishore/makemeahanzi
  - `dictionary.txt`：LGPL-3.0-or-later（本项目 COPYING 声明）；
  - `graphics.txt`：Arphic Public License；
  - 项目总仓库体积很大，列为用户可选或离线构建阶段使用，不建议默认内置。
- 结论：只有在落实许可证合规后才内置由字形路径派生的笔画数；第一版优先 Unihan `kTotalStrokes`。

### 6. OpenCC（简繁／地区字形规范化，可选内置）

- 仓库：https://github.com/BYVoid/OpenCC ，仓库声明 Apache-2.0。
- 用途：转换简繁与地区字形，统一术语写法；不是声调证据，也不是笔画或结构数据。
- OpenCC 代码许可证已核对；内嵌字典各自来源与声明仍需单独审计，不因代码 Apache 就假定所有字典同样宽松。
- 建议作为规范化依赖候选，可选内置或不内置，按许可审计结果决定。

## 二、明确禁止直接内置的候选

### 1. cjkvi/cjkvi-ids（IDS 结构拆解，当前不可直接内置）

- 仓库：https://github.com/cjkvi/cjkvi-ids
- `ids.txt` 文件头：`Copyright (c) 2014-2017 CJKVI Database / Based on CHISE IDS Database`。
- GitHub API 未检测到许可证，根目录无 LICENSE 文件；仅有版权声明不等于授予再分发许可。
- 它的 IDS 数据正是我们结构推导最需要的，但在获得明确许可之前：
  - 不 vendor、不打包、不生成派生的随包数据；
  - 不要因为公开可下载就认定开源可再分发；
  - 可以作为研究与开发测试对手数据，或联系维护方确认许可证；
  - 若用户自行取得并安装，需自行确认授权，扩展不代分发。
- 结论：这是当前结构与属部笔画数据最大的许可阻塞项，建议优先寻找明确开源许可的 IDS 替代或联系上游。

### 2. 商业词典抓取或来源混合的“开源”文件

- 来源标注为汉典、国学大师、商业输入法导出的数据，即使仓库 MIT/Unlicense，不能自动视为原始词表已开放再分发。
- 不采集搜狗、微软、百度等商业输入法导出词库作为扩展内置词库；不建议在应用内提供一键下载此类词表。

## 三、建议用户自行安装的开源输入方案／语言模型

以下只提供说明与上游链接，默认不内置；用户按自己的输入法安装。许可证取自 GitHub 仓库 API 元数据，具体每个数据文件以其仓库声明为准。

| 方案 | 上游 | 适用方向 | 许可证 | 建议 |
|---|---|---|---|---|
| 朙月拼音 rime-luna-pinyin | https://github.com/rime/rime-luna-pinyin | 通用拼音输入、词组 | LGPL-3.0 | 可选安装，作为更多普通词汇来源，不当作专业术语权威 |
| 地球拼音 rime-terra-pinyin | https://github.com/rime/rime-terra-pinyin | 带调拼音输入与普通词 | LGPL-3.0 | 可选安装，适合用户想要更丰富带调输入时参考 |
| 八股文 rime-essay-simp | https://github.com/rime/rime-essay-simp | 简化字词频／上下文语言模型 | LGPL-3.0 | 可选安装，适合上下文排序研究；不直接提供专业词义或可靠声调证据 |
| 袖珍简化字拼音 rime-pinyin-simp | https://github.com/rime/rime-pinyin-simp | 基础拼音候选 | Apache-2.0 | 已内置派生索引；无需重复安装 |
| 雾凇拼音 rime-ice | https://github.com/iDvel/rime-ice | 长期维护的综合简体 Rime 配置 | GPL-3.0 | 推荐有 Rime 经验用户自行安装；体量大且 GPL，不默认打包进本扩展 |
| 白霜拼音 rime-frost | https://github.com/gaboolic/rime-frost | 高质量语料统计的综合词库 | GPL-3.0 | 推荐愿意自行配置 Rime 的用户安装；体量大且 GPL，不默认打包 |
| 五笔画 rime-stroke | https://github.com/rime/rime-stroke | 五笔画输入方案 | LGPL-3.0 | 只作输入方案可选，不是“笔顺笔画数”证据表，不拿来替代属部笔画数据 |

### 五笔／Rime 方案与证据数据的区别

普通 Rime 输入方案提供的是“编码 → 候选词”或语言模型。它们通常不能直接回答：

```text
某个字的属部部件是什么、属部有几画、该词在词典中的哪条读音是规范首选
```

因此：

- Rime 方案可推荐给用户作为可选输入体验／词频模型；
- 不能因为安装了 rime-stroke 或 rime-essay，就把它们当作结构、属部笔画或词级声调真值；
- qwer 专业领域包应是经过许可证审计、带术语状态与读音来源的独立索引，不是直接把某个综合 Rime 词库整个塞进槽位。

## 四、首批专业领域词库的收集策略

截至本次核查，没有把任何来源不清的中文专业术语表列为“可直接内置”。专业领域词库建议采用以下来源优先级：

1. 政府／公共机构以开放许可发布的术语数据，逐个确认许可文本与适用范围；
2. 学术机构以 CC BY／CC0／MIT 等明确许可发布的数据集；
3. 开源项目自建并明确许可的术语表，要求带术语来源、版本、领域；
4. 用户自行从有权使用的开放资料导入；导入后保存在用户全局术语文件，不随扩展分发。

每个候选必须先记录：canonical、variants、pinyin/tones、domain、status（preferred/accepted/deprecated/forbidden）、source、version、license、SHA256。只有来源与许可证核实后才可进入内置领域包。

## 五、建议的落地顺序与体积控制

1. **先内置 mozillazg/pinyin-data**：体积小、MIT 已核实，生成字符读音分片，保留全部读音来源。
2. **再抽取 Unihan 字段**：用于单字读音兜底与总笔画计数，固定 Unicode 版本与许可证；运行时只加载紧凑派生表。
3. **续下载并审计 CC-CEDICT**：作为词级带调读音来源，内置派生数据时按 CC BY-SA 4.0 履行归属与相同方式共享。
4. **IDS 数据另案解决许可**：在取得明确许可前，不随包分发，真实结构／属部推导只能在开发测试夹具或用户自备数据上验证。
5. **可选输入方案只列推荐**：rime-luna-pinyin、rime-terra-pinyin、rime-essay-simp 等由用户自行安装；雾凇拼音／白霜拼音因体积和 GPL 尤其不默认内置。
6. **专业领域词库先用户导入**：不把未知来源的医法工术语表冒充开源内置数据。

机器可读的同类清单见 `docs/lexicon-catalog.json`。

## 六、0.12.0 状态更新：雾凇拼音已内置为可选插件

- iDvel/rime-ice 已固定提交 `1b6b7d8f02889df9a7fb17e6597bcb4b3835c8f9` 原样打包在 `resources/lexicon-packs/rime-ice/upstream.tar.gz`，未裁剪、未修改；不再只是“建议自行安装”。
- 归档 SHA256 `AD55A020D6DE3D3A4CD26FA4411B6C7D546865A14D952F14F1C848E77C71D672`，16,786,446 bytes；VSIX 0.12.0 为 18,018,794 bytes，包内归档哈希与原件一致。
- 默认停用，全局 preferences.lexiconPlugins 记录启用；本阶段只完成内置插件清单、设置页开关、许可归属与 fail-closed 候选贡献注册表。实际解析雾凇词表的 adapter 尚未接入，因此启用尚不会贡献候选。
- 上游 README 声明 GPL-3.0-only，但 Credits 明确包含 Unicode/LGPL/MIT/Apache/CC BY 3.0 等混合来源；完整归档、LICENSE、README、Credits 与 NOTICE 均保留，不宣称整库为单一 GPL。
