# Rime 词典实验记录

## 当前阶段

首期只验证「Rime 词典作为开放离线候选源」的读取、严格拼音查询与实验性声调标注；不嵌入 librime，不联网，不改用户词库。

## 已固定数据源

- 仓库：`rime/rime-pinyin-simp`
- 上游提交记录：见 `third_party/rime-pinyin-simp/UPSTREAM_COMMIT.txt`
- 许可证：Apache-2.0，完整 `LICENSE` 与 `AUTHORS` 随原始数据保存
- 原始文件：`third_party/rime-pinyin-simp/pinyin_simp.dict.yaml`
- 该原始词典目前只供实验／测试，不进入 VSIX（`.vscodeignore` 已排除 `third_party/**`），不会在未打包决策前增大用户安装包。

## 已实现实验适配器

`src/quickSuggestions/rimeLexicon.ts`：

- 解析 Rime 词典 `...` 之后的数据段；
- 只接受纯汉字词条与完整合法拼音音节序列；
- 权重读取用于每 key 内降序排列；
- 去除空格／撇号、统一小写与 `ü→v` 后按原始 Latin 串严格查 key；
- 不进行模糊音、同音错字扩展或分词预测；
- 使用现有 `pinyin-pro` 生成每词一条实验声调读数（如 妊娠 `[4,1]`、璀璨 `[3,4]`）；
- 支持可选声调模式精确过滤，`0`／`undefined` 为未知位置通配；
- 这是确定性的实验基准，不是完整多音词典；真正上线需引入经许可核验的带调词典以补充多音与变调。

## 实际数据验证

使用固定原始词典（真实运行，不是伪造样例）：

- 数据行：65,125；
- 通过当前校验并生成词条：60,000+；
- 多字词：45,000+；
- 解析/标注在当前环境约一秒内完成；
- 严格查询实测均能找到：
  - `renshen → 妊娠`，实验声调 `[4,1]`；
  - `cuican → 璀璨`，实验声调 `[3,4]`；
  - `gala → 旮旯`，实验声调 `[1,2]`；
  - `cun → 村`，实验声调 `[1]`。

## 测试

`tests/rime-lexicon.test.ts`：

1. 读取并解析真实固定词典，核对总行数与多字词规模；
2. 严格 key 查找并验证目标词、无调拼音、声调读数、空格输入和拒绝不存在后缀；
3. 验证声调模式过滤与通配。

全量套件已通过：31 个测试文件、407 项。

## 下一步

1. 确认哪些词库与声调来源最终可随扩展分发，并完善第三方声明；
2. 将过滤后的紧凑索引导入扩展资源，接入快捷建议候选查询；
3. 增加两字／多字词的声调串与结构、从属部件笔画、领域筛选；
4. 经真实用户样本评估候选排序、生僻专业词覆盖率与包体积；
5. 若标准 Rime 数据不足，再考虑用户词表导入或可选 librime 后端。

## 运行时索引进展

- `pnpm lexicon:build` 从固定原始词典确定性生成 `resources/rime-pinyin-simp.index.json.gz`；
- 65,125 条全部通过首版纯汉字、拼音音节校验，无跳过、无重复；压缩后约 637 KB；
- 紧凑格式只保存 `[text, syllables, weight, tones]`，运行时懒加载解码，不读取原始 YAML；
- `RimeLexiconService` 已接入扩展 `TrackingService`，提供 `queryQuickSuggestions(raw, tones?, limit?)`；
- 查询顺序：已启用捕获气泡（按 row/x 用户顺序）优先 → 严格拼音 Rime 词库补充；按目标去重；可选声调约束只过滤词库候选，不擅自丢弃用户捕获；
- 尚未接入 Webview 候选前端，也未重新打包；正式发布前需核对 Apache-2.0 数据与生成的派生索引的署名／许可说明。

## 真实扩展宿主验证
- 1970-01-01 真实 VS Code next 内核 host smoke 通过：出栈 ￥M@妊娠@ 后目标正文去壳、快捷建议存储登记 manual/enabled/第一二行；首次 queryQuickSuggestions('renshen') 懒加载 Rime 索引并把捕获的妊娠排在首位；'cuican' 能找到词库候选璀璨。
- 宿主 smoke 的装饰预览断言偶发首次失败，重跑通过；此项为已有已知时序波动，不代表 Rime 查询失败。

## 最终内核：描述查询第一版
- 新增 src/quickSuggestions/description.ts：纯确定性解析下排声调 v=1声/b=2声/n=3声/m=4声（后续确认替代旧数字声调）、结构 a/s/d/f/g/h/j/k、助记宏 ap→j / fp→g / sp→k、下排 z=1–5 / x=6–9 / c=≥10；各流独立指针、可任意交错、- 仅作为紧贴右侧值的跳位前缀。数字声调已正式弃用并释放给候选选择。
- 非法超字数、悬空跳位、未知符号和非法宏返回明确 code/index/message，不静默降级。
- 新增 CharacterEvidenceProvider 可注入接口与 MapCharacterEvidenceProvider 测试夹具；声调兼容多读音，结构/从属笔画缺少证据记入 unknown，不伪造匹配；捕获用户气泡不受实验词库过滤。
- queryQuickSuggestions 已接受 constraints/evidence；构字结构与笔画完整 IDS 数据因许可尚未核验，本版只提供接口与夹具，不打包全量数据。arabic 模式继续暂缓。
- 全量测试与类型检查在本地提交前执行。

## 候选选择与翻页
- V12 仅在 IME 最终坠落候选条可见且描述输入框未聚焦时截获普通数字 1–4，选当前页第 1–4 项；捕获项始终排最前，Ctrl+数字替换不变。
- 每页四项；逗号键翻下一页并在末页回绕；Esc 收起且不捕获、不替换；其他文本键继续正常输入并收起候选。
- quick-suggestions-ui E2E 已验证 1 选中捕获项、逗号翻页、Esc 关闭。
