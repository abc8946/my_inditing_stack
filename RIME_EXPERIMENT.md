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

## 两行候选：当前页与逗号后预览
- 候选浮层一次显示两行：第一行高亮编号1–4为当前页；第二行暗淡显示按下逗号后的下一页（保留捕获实线★／词库虚线），该预览行候选可直接鼠标点击。
- 仅一页时只显示第一行；逗号后原第二行晋升为当前页重新编号1–4，新的第二行预览再下一页并在末页回绕第一页；数字1–4仍只选当前页。
- Chromium IME E2E 已覆盖：初始同时展示6候选（4当前+2预览），逗号后当前行2项编号1/2、第二行预览4项，Esc不捕获、数字1选捕获项、一步撤销。

## 候选捕获指示灯与开关
- 候选浮层标题最左新增用户可控指示灯：● 绿色发光=捕获开启；○ 灰色=不捕获。点击灯本身切换并保存到 Webview localStorage，选择候选后按当前状态决定是否调用 capture。
- 捕获关闭时仍可正常使用候选替换与一步撤销，只是不登记快捷建议；已有捕获仍优先展示。
- Chromium E2E 已检查默认开启、点击切换为不捕获（○/不捕获）、再切回开启、以及选择捕获正常。

## 极简贴光标悬浮候选
- 移除候选标题与说明文字；浮窗改为贴当前输入拉丁串光标下方（底部空间不足时改到光标上方），不再固定右下角或流出面板。
- 第一行最左仅保留绿色●捕获指示灯（灰○=不捕获，可点击切换），后接编号1–4候选；捕获候选也显示实验声调。第二行以，▸开头提前显示逗号后的候选。
- 实际 Chromium 截图记录：artifacts/quick-suggestion-ui-v4-caret-floating.png；E2E 继续通过且检查两行、指示灯、翻页、Esc、数字选择。

## 两行固定位置、交替高亮的分页（最终交互）
- 第一页高亮第一行，第二行暗淡预览下一页；预览行同样显示1–4编号但降亮度，数字键只选当前高亮行。
- 按逗号：不搬移第二行，高亮交给第二行；第一行暗淡刷新为再下一页。再按：高亮回第一行原位置，第二行更新为下一页；高亮按页交替。
- 当前为最后一页时，另一预览行留空但保留行高；再次按逗号回到第一页重新初始化两行。仅一页时候选不拦截逗号。
- 捕获绿色●随当前高亮行显示；预览行无灯。数字1–4映射高亮页的候选，预览编号仅提示。
- quick suggest UI E2E 验证：初始页4亮+2暗预览均带编号；按逗号后原第二行变当前高亮、第一行最后页留空；再按逗号回第一行高亮并恢复两行。

## 前端完整接线（进阶模式第一版）
- 顶排新增「◈ 快捷建议 N」与红色「语音优化 ▾」，仅鼠标、tabindex=-1；普通模式语音按钮禁用，高谬可打开。新手模式隐藏候选浮层、顶排入口与快捷建议气泡栏，仅保留内核数据。
- 快捷建议弹层列出全部启用／停用条目，显示来源、行位、次数；支持行位循环、停用、恢复，经既有宿主桥即时回写存储并更新第三行自动替换目标。
- 红色语音配置弹层：启用／关闭套件、标点保留／闭合清除、数字不处理／中文数字；设置持久化到 Webview localStorage，启动时回送 set-voice-suite。
- 点外或 Esc 关闭弹层；真实 Chromium E2E 验证管理动作、语音运行时设置与持久化、新手隔离，并留存 v6 实际运行截图。

## 顶排单行压缩
- 修正扩展控制插入位置：位于既有 .rl-top 同一行，不再另起一行。
- 快捷建议入口缩为青色「◈ N」（N为启用数量，无启用项只显示◈），完整语义移入 title/aria-label；语音入口缩为红色「语音 ▾」+状态圆点。
- Backspace切换显示为「⌫ 跟随·字符」等紧凑图标标签，完整 Backspace 语义保留在 aria-label/title。
- Chromium 实测1214px宽所有控件中心y=110同一行，scrollWidth=clientWidth无裁切；E2E断言单行、无裁切、标签与完整可访问名称。截图：v7-compact-toolbar.png、v7-candidates.png。

## 恢复受管气泡面板分割线
- 根因：快捷建议独立栏作为普通流子元素覆盖在受管 .v12-bubble-panel 上，挡住了红色第三行阈值线并让两类气泡碰撞。
- 修复：managedActivation 时快捷建议作为青色虚线子层加入原三行气泡面板，排在同排普通气泡之后；旧独立栏只用于非受管模式。
- 原顶排底部分隔线、第二三行间红色提示线及底部边界全部恢复；红线和普通气泡 DOM/CSS未改。E2E验证red divider背景/位置、无独立覆盖层、快速与普通气泡同排不重叠。

## 双文件夹与右侧操作区整理
- 停用快捷建议不再显示为底部灰色气泡；它们进入独立青色小文件夹（数量角标、颜色帽、展开抽屉列表、点选恢复）。普通琥珀气泡仍进入上方红色小文件夹。
- 两个文件夹从61×42缩为44×30，在右侧面板左缘上下排列；受管普通文件夹在上，青色快捷文件夹在下；未启用普通气泡管理时青色文件夹使用上方槽位。
- 右侧操作区为文件夹留出57px左轨和细分隔线；Tab替换提示精简为 Tab 替换…；Enter 出栈改成独立蓝色圆角按钮，靠右清晰摆放，不再与大文件夹相撞。
- 快速建议层在所有 renderFunctionPane 重建后统一重绘，菜单开关/文件夹切换不会意外丢失已启用快捷气泡。
- E2E：底部停用pills为0；仅启用项在气泡面板；快捷文件夹角标/颜色帽恢复、展开抽屉恢复；两文件夹≤44×30、上下不重叠、位于面板内且避开Enter按钮；原分割线/两行候选回归保持通过。截图 v8 更新。

## 顶排标签再整理（2812e72）
- Backspace 可见标签去掉“跟随”：跟随状态只显示 `⌫ 字符`／`⌫ Token`，独立状态保留 `⌫ 字符·独立`／`⌫ Token·独立`；完整“跟随…”语义仍在 aria-label 与 title。
- 快捷建议按钮恢复明确文字：青色 `◈ 快捷建议 N`；红色语音按钮显示 `语音优化 ▾` 加状态点，不再像孤立指示灯。
- E2E 验证标签正确、仍单行且无裁切；v8 实际截图同步更新。

## 语音优化双段按钮（0.7.1）
- 顶排红色控件拆为「语音优化」主按钮＋右侧 `▾`：高谬模式下主按钮点击一次立即开启／关闭并持久化；`▾` 只打开配置下拉（标点保留／闭合清除，数字不处理／中文数字）。下拉显示当前状态，不再重复开关。普通模式两段禁用。
- Chromium E2E 验证主按钮一次开、再一次关、第三次开并写入 runtime/localStorage；点击主按钮不打开下拉；箭头打开下拉；截图 artifacts/quick-suggestion-ui-v9-voice-split.png。
- 本地 VSIX 0.7.1 已打包并安装，打包产物中确认包含 v12-voice-toggle-btn 实现。

## 键盘焦点层与 ├ 气泡入口（0.8.0）
- 常驻 Tab 恢复主链：编辑器 → 字符/Token组 → 普通/高谬组 → 替换… → 删除粒度 → 快捷建议 → 语音优化（主体一键开关，箭头不进顺序）→ ↹气泡 → 新手模式 → ? → Enter出栈。
- 启用气泡、颜色帽、抽屉项均移出常驻 Tab；顶排入口 Enter 只移交焦点。层内顺序：普通别名气泡(row/x)→红文件夹→快捷建议气泡(row/x)→青文件夹→别名设置…；Tab 循环，Esc 逐级退出并回入口。
- 别名 Enter 循环默认词；快捷气泡 Enter 循环行位；文件夹 Enter 展开聚焦停用项，Enter 恢复，Esc 回文件夹节点。重绘按 data-layer-key 恢复焦点。
- F2 别名或点击别名设置节点打开小弹层：别名组切换、已有候选点选设为默认。新增 runtime.setAliasDefault / set-alias-default 命令并加入 host 持久化回调，可撤销。
- 新增 scripts/v12-keyboard-gateway-e2e.mjs；Chromium E2E 通过（常驻动作序列、层内循环、别名循环与 F2 设置、文件夹抽屉、Esc 返回）。全量单元测试32文件422项通过；本地0.8.0已打包安装。

## 键盘层收束（0.8.1）
- 去掉顶层及键盘层独立「别名设置…」节点；别名设置入口仅保留在别名气泡上的 F2（Enter 仍快速循环默认词）。
- 层顺序：普通别名气泡 → 红色普通停用文件夹 → 启用的快捷建议气泡 → 青色快捷停用文件夹 → 回绕。E2E同步断言无独立节点。
- 复核 Ctrl+5…=：默认颜文字已在 kernel/quickSymbols.ts 与 V12 handleQuickHotkey 实现，工作区配置可改写；v12-quick-hotkeys-e2e（22 checks）通过，并支持 V12_HOTKEYS_URL。

## 最终综合用户场景回归

- 新增独立重写的 `scripts/final-user-scenarios-e2e.mjs`（`pnpm scenarios:final`，可用 `V12_SCENARIOS_URL` 指向隔离实例）；每个场景使用全新浏览器上下文，监听未捕获页面错误。
- 11 个真实 Chromium 场景全部通过：1）直接英文不触发、IME 组合中不查询不弹层、最终释放查询与两行候选；2）逗号交接高亮、末页空预览保留行高、数字只选高亮行、一步撤销；3）Esc 不捕获、绿色灯关闭后只替换不学习、偏好跨刷新保留；4）仅在当前拉丁串区间替换，周围文字与光标正确；5）顶排单行、明确标签、Backspace 不显示“跟随”、语音普通禁用、高谬一键开关/配置/跨刷新持久化；6）常驻 Tab 完整序列、气泡层顺序/回绕、快捷气泡 Enter 行位、青文件夹抽屉恢复与 Esc 分层；7）别名 Enter 循环、F2 设置已有默认、Tab 受控；8）普通锚点红文件夹展开/真实恢复、红分割线与不重叠布局；9）快捷右键停用进文件夹、抽屉恢复、菜单恢复、左键行位、无底部灰气泡且不改正文；10）新手模式全部隔离与切回恢复；11）Ctrl+5 颜文字与替换面板原三步 Tab 路径。
- 同时通过：`pnpm typecheck`；单元/组件 Vitest 32 文件 422 项；`pnpm suggest:ui`；`pnpm gateway:v12`；`pnpm hotkeys:v12`（22 checks）；`pnpm voice:kernel`；`pnpm replacement:v12`（18 assertions）；V12 workflow E2E；V12 resilience E2E（5 suites，含900步混合操作不变量）。
- 旧 `scripts/v12-scenario-e2e.mjs` 首个 character-token 族仍断言 Token 模式下从字符游标4按右移到5（逐字保护），与当前内核单测 `v2-editor-units.test.ts` 中 `你好世界` 按词 token →6 的现行规则不符；属遗留断言，未为通过而更改内核或整套旧脚本。
- 测试中确认：多个停用项叠为颜色帽时，最上层帽可直接点选；被其覆盖的下层项通过展开文件夹抽屉列表恢复，避免强制点击假通过。

## 三模式 UI 与快捷键气泡（0.9.0 第一版）

- 内部布局三态：novice（新手·简洁）、novice-full（新手完整·guided）、advanced（进阶）。旧原始 profile=novice 迁移到 novice-full；新保存 novice 带 profileVersion:2，不误迁移；设置页和宿主消息都支持三值。
- 简单新手：沿用基础面板，IME 坠落候选仍开放且带普通中文标题、组数、记住开关状态和按键提示；新上下文默认不自动捕获；保留显式切换。
- 新手完整：复用 advanced 模板、控件与气泡层，底部随内容增高显示常驻操作表；快捷键气泡显示 Ctrl+5 → 内容；捕获默认保守关闭。高级保持96px紧凑模板。
- 快捷键气泡：由 view.state.quickSymbols 按5,6,7,8,9,0,-,=顺序派生非空项。进阶显示 `5> …`，引导显示 `Ctrl+5 → …`；点击发送 insert-text 与 Ctrl+热键同义、一步撤销；不在快捷建议 store、不进入气泡焦点层或拖拽；换行Tab显示可见符号，原始值保存并可插入；HTML只按文本呈现。清空对应值隐藏该气泡，全部为空托盘消失、高度恢复96。
- 托盘独立在高级气泡区下方；普通/快捷气泡仍占原三轨，红分割线仍可见。独立非受管快捷建议栏在托盘上方停放。
- 新增 scripts/v12-three-modes-e2e.mjs（pnpm modes:v12）5场景通过；suggest:ui、gateway:v12、hotkeys:v12、voice:kernel、scenarios:final（更新简单新手预期后11场景）通过；typecheck与全量32文件423单测通过。截图 artifacts/three-modes-novice.png、three-modes-guided.png、three-modes-advanced.png。

## 快捷键气泡回归普通气泡面板（0.9.1）
- 删除独立托盘及增高；进阶恢复96px。完整布局（managed 与非 managed）统一使用同一 .v12-bubble-panel；非 managed 时面板无普通锚点，仍容纳快捷建议与快捷键气泡。
- 快捷键气泡为淡靛蓝实边圆角胶囊，高20、圆角10，进阶 `5> 内容`／引导 `Ctrl+5 → 内容`。逐行 first-fit 避让普通/快捷气泡，6px间距，自动落在0/22/44三轨；不进入拖拽/焦点层，不捕获，点击插入同 Ctrl 宏可撤销。
- 配置变更重绘自动重排；清空某项即隐藏并让后续补位，全空无快捷键层也不增高。引导204px仅用于操作表，表格在面板下方，不与气泡重叠。
- modes:v12 5场景、scenarios:final 11场景、suggest:ui、gateway:v12、hotkeys:v12 22 checks、voice:kernel、typecheck、全量32文件423单测通过。截图 three-modes-advanced.png／three-modes-guided.png 更新为普通气泡布局。

## 快捷键气泡只保留按键前缀（0.9.2）
- 显示统一为 `5 ⤙ < ྀི`／`6 =￣ω￣=`，去掉可见的 `Ctrl+`、`→`、`>`；减号／等号键映射显示 `- 内容`／`= 内容`。title/aria-label 保留 Ctrl 完整提示。
- 最大宽度统一120px、内边距6px、字号10.5px；仍高20圆角10胶囊。实测默认8项宽度45–99px（旧引导最宽149px）。
- modes:v12 5场景更新并通过；截图 three-modes-advanced/guided.png 更新。typecheck、全量单测与打包验证见发布记录。

## Ctrl 按住提示与自定义持久化气泡（0.10.0）
- Ctrl 事件只做观察：window keydown/keyup capture、blur、visibilitychange；Control keydown 且无 Alt/Meta 才显示底部固定长栏，不 preventDefault。Ctrl+Alt/AltGr 不显示；松键/失焦隐藏。栏 pointer-events:none，不抢焦点或鼠标。
- 提示栏使用全部生效 quickSymbols（默认＋自定义，空值忽略），每项键帽＋内容文本；持续按住 Ctrl 按5会正常插入并保留栏，松开才移除。截图 artifacts/ctrl-hold-hint.png。
- 新增 kernel quickSymbols helpers customQuickSymbolKeys/normalizeQuickSymbolCustomKeys；StateRuntime.settings.quickSymbolCustomKeys、SessionState投影、workspace配置字段/持久化、extension传入运行时。
- 气泡只渲染自定义且有效的键：未改动的默认颜文字不出现在面板，仍可通过 Ctrl 或提示栏使用。空值禁用，自定义回默认值以后不再作为自定义气泡。
- E2E modes:v12 6场景通过（新增按住/松键/AltGr/blur、默认提示全8项、自定义仅气泡2项）；hotkeys:v12 22 checks、scenarios:final 11场景、typecheck、全量32文件423单测通过。截图 three-modes-advanced/guided.png 更新为仅自定义气泡。

## Ctrl 提示栏贴输入栈边界（0.10.1）
- 0.10.0 固定 bottom:8px 是相对 Webview 视口，实测输入栈 app bottom204、viewport420 时栏在412留有208px断层，已修正。
- renderCtrlHintBar 后 positionCtrlHintBar 读取 appEl rect：left/width 精确等于输入栈，优先 top=app.bottom+5；若下方余量不足（below+28>innerHeight-4），回退为 app.bottom-height-4 在输入栈内底部上浮，保证不被裁切。resize 时重算。
- E2E 断言 x/width 对齐 app、y=app.bottom+5 且远离视口底；截图 ctrl-hold-hint.png 更新为 y209、宽1178，直接贴在输入栈底(y204)下方。

## Ctrl 提示栏改为临时覆盖层（0.10.2）
- 取消优先放到输入栈下方留白；始终 `top=max(4, app.bottom-height-4)`，x/width 对齐 app。场景实测 app bottom204、viewport420 时长栏 top172..200，覆盖底部操作行是预期；常态无栏不占空间。
- E2E modes:v12 6场景通过；几何断言更新为提示栏完全位于输入栈 bounds 内、底边距4px，并仍验证松键/失焦即消失。截图 ctrl-hold-hint.png 更新为覆盖状态。全量单测与打包见发布。

## 0.11.0 全局快捷字符组与个人偏好第一版
- 新增 kernel/shortcutGroups 纯模型：稳定组 id、完整8键、placements(enabled/row/x/color)、不存 gid；queue 按 row→x→id 动态 gid；cycle 仅启用组循环；标签第一非空完整内容。
- ShortcutGroupsStore 写入 globalStorage/shortcut-groups.json；首次可用旧工作区有效 quickSymbols 播种，之后文件为权威；StateRuntime.setShortcutGroups 同步有效 quickSymbols；宿主回调保存。
- V12：Ctrl↑↓、淡靛蓝组气泡按实际 placement 定位、右键停用/点击激活、第三靛蓝文件夹及 x 抽屉、三文件夹36×21、颜色帽8×10独立可点；HTML5 拖拽入栏计算 row/x，栏内重排 gid，拖回靛蓝抽屉/图标停用。
- SettingsWebviewProvider：全局组编辑器（标签、8键、新建、复制、恢复默认、删除、保存）；单测验证脚本可编译及 save-groups 消息落全局回调。
- preferences.json：GlobalPreferencesStore 原子写；profile/编辑删除等全局覆盖；语音与捕获通过 dataset 初始注入/save-global-preferences 回写；legacy.*Imported 标记控制旧 localStorage 一次性导入。
- E2E：groups:v12 6场景、hotkeys:v12 22 checks、scenarios:final 11场景、settings-groups-ui 1项、全量35文件434项、typecheck。旧 modes:v12 不再适用。已知：真实 VS Code 安装环境偏好/设置保存与多窗口监听未人工验证。

## 0.12.0 雾凇拼音原样内置可选插件（第一阶段）
- 下载 codeload 固定提交归档 upstream.tar.gz，实测16,786,446 bytes，SHA256 AD55A020D6DE3D3A4CD26FA4411B6C7D546865A14D952F14F1C848E77C71D672。tar列表206项；上游README许可证节 GPL-3.0 only；独立 Credits 列 Unihan/essay/THUOCL/Tencent/melt/radical等混合许可，完整归档与声明保留。
- pack.json schema1；manifest parser 校验 pinned40位hex、archive大小/hash格式、bundled true/default disabled/unmodified/adapter；GlobalPreferences.lexiconPlugins 缺省{}、值仅显式true启用；设置页列出并写全局。
- LexiconPluginRegistry 仅对 enabled=true 的 providers 调用 query；Promise.allSettled隔离失败；过滤spoofed source和重复，尊重limit；abort返回[]。实际rime-ice Provider未实现，启用暂不贡献候选（目标未完成）。
- pnpm typecheck；37文件444项单测；VSIX 18,018,794 bytes，内含归档与原SHA一致，已本地安装0.12.0。

## 0.12.1 雾凇拼音实际适配器
- src/extension/rimeIceProvider.ts：内存解压 tar.gz（不落盘）、verify size/SHA256；从 rime_ice.dict.yaml import_tables 解析8105/base/ext/tencent/others五表；只读 text/code/weight 文本，忽略 Lua/schema/patch。首次全量建索引本机单测约2.7s，后续查询复用。dispose清空索引。
- LexiconPluginRegistry实例与RimeIceLexiconProvider接入extension；StateSessionHost quick-suggestions-query支持Promise候选。保留tracking基础候选优先，追加启用插件额外候选去重并保持声调约束；默认未启用时provider.state not-loaded且不读归档。
- 新增 tests/rime-ice-provider.test.ts 5项：真实归档哈希/size、文本表解析、未启用不加载、启用后查阿房宫选表、完整五表renshen查询。全量38文件449项、typecheck通过。VSIX0.12.1 18,023,732 bytes。

## 0.12.2 设置视图拆分
- package.json activitybar容器 textCreationInputStackSettings 增加根视图 shortcutGroupsView（快捷字符组）、lexiconPluginsView（词库插件）；工作区 settingsView 恢复纯工作区配置并移除旧单键快捷符号输入。
- globalSettingsViews.ts 独立提供 ShortcutGroupsViewProvider（全局草稿/标签/新建复制恢复删除保存/通知runtime）和 LexiconPluginsViewProvider（全局开关/固定版本与许可/刷新）。extension注册与持久层回调独立；workspace保存不再携带global编辑。
- 测试更新到新视图：38文件450项，typecheck通过。VSIX0.12.2 18,025,058 bytes，已安装。

## 0.13.0 命名字符组与两行限制
- ShortcutGroup.name可选；shortcutGroupName优先trim名称否则第一首项。气泡显示gid+名称；提示栏当前组名称。
- BUILTIN_NAMED_GROUPS经典/开心/卖萌/无奈四组，仅经典启用；builtinCatalogVersion1一次性迁移添加缺失内置为停用，保留旧组内容，不自动复活已删除内置（版本已标记）。
- normalize placements row2折叠到row1；拖拽计算row clamp0..1，普通快捷气泡仍三行。
- 快捷字符组根视图增加名称输入、新建/复制带名、导入JSON按钮：解析groups或数组，最多40字符名称，缺键为空，空组跳过，新id停用不覆盖，保存才写全局。
- typecheck/全量38文件451项通过。VSIX0.13.0 18,028,125 bytes已安装。说明：导入文件脚本及新版拖拽仅单测/语法校验，未做真实VS Code点验；旧 browser groups E2E因内置组/行约束未更新，不是全通过状态。

## 0.13.1 快捷字符组改用 Pointer Capture 拖动
- groupDrag状态独立于普通bubbleDrag；handleGroupPointerDown/Move/Up绑定到v12-group-bubble与[data-drag-group](caps/抽屉项)。阈值4px，setPointerCapture，拖动结束240ms suppress click防止误激活/误点击启用；移动时grab样式与浮层。
- 启用组向右拖到第三排测试：甲组从row0→目标第三排，实际style.top22px(row1)、placement.row1、gid从1变3且保持active；从靛蓝抽屉停用组指针拖到面板第三排落点row1 x102，启用后gid3；乙组指针拖到靛蓝抽屉停用，剩余丙/甲重排gid1/2。Chromium pointer mouse down/move/up真实测试通过；尚未在安装后的VS Code人工验证。
- 全量38文件451项、typecheck通过；VSIX0.13.1 18,029,319 bytes SHA256 7A1D8254B7794D4460A94320CEC945F8440ABAED8B349C479EBB90F13F71532B，已安装。

## 0.14.0 低代码PR贡献字符组加载器
- resources/shortcut-groups/contributions/{default,builtin-cheerful,builtin-cute,builtin-shrug}.json为来源；scripts/load-shortcut-group-contributions.mjs校验并生成 src/kernel/builtinShortcutGroups.generated.ts；shortcutGroups导入生成目录，删除硬编码预设。
- 校验 schema1/id3-48/name1-40/description<=240/order整数/仅default可enabledByDefault/恰好八键/每值单行<=120无控制/至少一个非空/未知字段/重复id/必须有default；错误按文件报告退出1；--check防止过期。pnpm groups:load脚本。
- docs/SHORTCUT-GROUP-CONTRIBUTIONS.md流程与示例；tests/shortcut-group-loader.test.ts 3项。全量39文件454项、typecheck、groups:load --check通过；VSIX0.14.0 18,034,167 bytes已安装。

## 0.14.1 栈内上下键按行首导航
- StateRuntime.moveToAdjacentLineStart(-1|1)：拒绝pendingCommit；E态exitToT arrow；重置windowY1；逻辑行由\n确定，向上到上一行首（首行中间到0），向下到下一行首含末尾空行；无目标返回false，清除选区；不改正文/撤销。
- KernelCommand新增move-line-start，applyStateKernelCommand调用；V12普通↑↓dispatch栈内命令，Shift↑↓仍moveTargetCursor(select)，Alt↑↓仍moveActiveLine，Ctrl↑↓组。
- 单测line-start-navigation 3项；Chromium真实按键从第四行18→第三行7→空行6→首行0→空行6→第三行7→第四行15→15，通过。全量40文件457项、typecheck、VSIX0.14.1 18,035,159 bytes已安装。
