# 低代码贡献内置快捷字符组

内置命名组不再写死在 TypeScript 中。贡献者只需提交一个 JSON 文件，不需要改业务代码。

## 新增一个组

1. 在 `resources/shortcut-groups/contributions/` 新建 `<小写英文-id>.json`；
2. 按下面格式填写完整的 `Ctrl+5…=` 八键内容；
3. 本地执行：

   ```powershell
   pnpm groups:load
   ```

   它会生成 `src/kernel/builtinShortcutGroups.generated.ts`。请把生成文件与 JSON 一起提交。
4. 运行 `pnpm groups:load -- --check`、`pnpm typecheck`、`pnpm test`。

## JSON 格式

```json
{
  "schema": 1,
  "id": "my-symbols",
  "name": "我的符号组",
  "description": "可选的一句话说明。",
  "order": 20,
  "symbols": {
    "5": "α",
    "6": "β",
    "7": "→",
    "8": "≈",
    "9": "≤",
    "0": "≥",
    "-": "±",
    "=": "×"
  }
}
```

字段说明：

| 字段 | 要求 |
|---|---|
| `schema` | 固定为 `1` |
| `id` | 3–48位小写字母／数字／连字符，以字母开头；全局唯一；不能含 `default`（保留 id 除外） |
| `name` | 必填，1–40个可打印字符，加载时 trim |
| `description` | 可选，最多240字符；当前生成目录不携带描述，仅源 JSON 保存 |
| `order` | 可选整数，用于同优先级排序，越小越靠前 |
| `enabledByDefault` | 可选布尔，默认 `false`；只有保留的 `default` 组允许为 `true`，防止贡献内容自动挤占当前气泡栏 |
| `symbols` | 必填对象，**恰好**包含 `5,6,7,8,9,0,-,=`；不得有未知键；值必须是字符串 |

每个值可为空字符串（该键禁用），但一组至少有1个非空项。每项单行、最多120个 Unicode 字符；禁止换行、Tab、控制字符。不要填 HTML，界面按纯文本显示。

## 排序与初始状态

加载器按如下规则排序：

```text
保留 default 组最先
→ order 升序
→ id 字典序
```

- `default` 是首次初始化的启用组，id 与 `enabledByDefault:true` 均保留；
- 其他贡献组初始停用，进入靛蓝文件夹，由用户自行启用；
- 加载的目录用于新用户初始化和已有全局文件的 `builtinCatalogVersion` 一次性迁移；
- 用户删除内置组后不会因后续启动被强行重新加入；
- 用户可自定义内容、名称与位置；升级不会覆盖已有同 id 组内容。

## 校验与安全

`pnpm groups:load` 严格校验：

- JSON 可解析且根为对象；
- 不允许未声明字段（以 `$` 开头的说明字段除外）；
- 必填字段类型、长度、字符集；
- 八键完整、无未知键、无全空组；
- id 重复；
- 必须有 `default` 组；
- 贡献组不能默认启用。

校验失败会列出 `文件名: 原因` 并以非零退出码结束，不生成半成品。
加载器不会执行贡献 JSON 中任何代码、模板或脚本；只读取数据并生成不可变常量目录。

## 移除或修改

- 修改：改对应 JSON → `pnpm groups:load` → 提交 JSON 与生成文件；
- 删除贡献文件前先确认没有其他引用；
- `default.json` 是首次初始化回退，不能删除；
- 不要直接编辑 `src/kernel/builtinShortcutGroups.generated.ts`；`--check` 会检测生成目录是否过期。

## 本地导入与内置的区别

- **内置贡献**：经 PR 审核随扩展分发，默认停用（除经典默认组）；
- **用户本地导入**：在「快捷字符组」根视图选择 JSON，仅进入用户全局存储，不进入仓库或安装包。
