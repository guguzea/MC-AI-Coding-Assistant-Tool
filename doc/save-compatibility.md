# Java 旧存档兼容性夹具 / Java save compatibility fixtures

## 准备样本 / Prepare samples

1. 在与玩家世界隔离的测试工程里导出旧版 SavedData 或单个方块实体。保留旧副本，用你自己的测试或迁移流程处理另一份副本，再导出迁移后的记录。 In an isolated test project, export one old SavedData record or block entity. Keep the before copy, run your own migration on a separate copy, and export the after record.
2. 用 NBT 编辑器的二进制导出功能或项目测试导出器生成 Java 大端二进制 NBT，分别保存为 `old.nbt` 和 `new.nbt`。以下 SNBT 只展示结构，不能改扩展名当二进制。 Export Java big-endian binary NBT using an NBT editor or your own exporter. The SNBT below shows structure, not file contents; renaming text does not create binary NBT.
3. 准备只包含测试副本和规则的专用目录。不要把玩家存档、整世界或区块放进去。 Put the disposable copies and rules in a dedicated directory. Do not use a live save, full world, or chunk.

### SavedData 样本 / SavedData samples

旧样本在前，新样本在后 / Before, then after:

```snbt
{DataVersion:3465,data:{energy:120L,machine:"example:old_machine"}}
{DataVersion:3955,data:{energy:120L,machine:"example:machine"}}
```

保存为 / Save as `rules.json`:

```json
{
  "schema": "mc-skill/save-compatibility@1",
  "kind": "saved_data",
  "source": {
    "minecraftVersion": "1.20.1",
    "dataVersion": 3465
  },
  "target": {
    "minecraftVersion": "1.21.1",
    "dataVersion": 3955
  },
  "rules": [
    {
      "op": "preserve",
      "oldPath": [
        "energy"
      ]
    },
    {
      "op": "id_rename",
      "oldPath": [
        "machine"
      ],
      "oldId": "example:old_machine",
      "newId": "example:machine"
    }
  ]
}
```

### 方块实体样本 / Block entity samples

使用 `kind: "block_entity"`，将示例重命名规则的 `oldPath` 改为 `["id"]`。如果导出的片段没有 `DataVersion`，用该次导出的实际数据版本包裹单条实体记录。 Use `kind: "block_entity"` and change the example rename rule to `oldPath: ["id"]`. If the isolated export lacks `DataVersion`, wrap it with the actual data version of the export.

```snbt
{DataVersion:3465,data:{id:"example:old_machine",energy:120L,x:0,y:64,z:0}}
{DataVersion:3955,data:{id:"example:machine",energy:120L,x:0,y:64,z:0}}
```

根标签必须是复合标签，包含精确匹配规则的 `TAG_Int DataVersion` 和 `data` 复合标签。`minecraftVersion` 用于说明，不校验它与 `DataVersion` 的映射；仅升级模组时可用相同版本。 Both root compounds must contain the exact declared `TAG_Int DataVersion` and a `data` compound. `minecraftVersion` is descriptive, not a checked mapping; versions may be identical in a mod-only upgrade.

路径相对于 `data`，字符串是复合标签键，非负整数是列表索引，例如 `["tanks", 0, "amount"]`。`newPath` 可选，默认等于 `oldPath`。`preserve` 核对类型和值，`120L`（long）不等于 `120`（int）；`id_rename` 对比两份样本上的显式旧、新资源 ID，不是全局注册表迁移。 Paths are relative to `data`. Use strings for compound keys and nonnegative integers for list indexes. `newPath` defaults to `oldPath`. `preserve` compares type and value; a long is not an int. `id_rename` checks explicit resource IDs in the samples, not a global registry migration.

## CLI / MCP

在仓库根目录运行，先构建 MCP 服务，再替换下列授权目录。 Run from the repository root after building the MCP server; replace the authorized directory.

```powershell
$env:MC_SKILL_SAVE_FIXTURE_ROOT = 'F:/mod-fixtures/save-upgrade'
node mcp-server/dist/cli.js validate_project --workflow=save-compatibility --oldSaveSample=old.nbt --newSaveSample=new.nbt --saveRulesPath=rules.json
```

```bash
export MC_SKILL_SAVE_FIXTURE_ROOT=/absolute/path/to/mod-fixtures/save-upgrade
node mcp-server/dist/cli.js validate_project --workflow=save-compatibility --oldSaveSample=old.nbt --newSaveSample=new.nbt --saveRulesPath=rules.json
```

使用 MCP 时，在服务进程启动前设置同一个环境变量。不需要 `projectPath`。 For MCP, set the same environment variable before starting the server process. No `projectPath` is needed.

```json
{
  "name": "validate_project",
  "arguments": {
    "workflow": "save-compatibility",
    "oldSaveSample": "old.nbt",
    "newSaveSample": "new.nbt",
    "saveRulesPath": "rules.json"
  }
}
```

三个输入必须是授权绝对根目录下的不同相对路径，只允许普通文件，不走链接。支持未压缩、gzip、zlib；单个 NBT 输入最多 2 MiB，另限制解压大小、嵌套深度和解析规模。 Inputs must be distinct relative paths to regular files in the authorized absolute root, without links. Raw, gzip, and zlib are supported. Each NBT input is limited to 2 MiB; expansion, nesting, and parse scale are also bounded.

逐项结果：`preserved` 保留、`migrated` 明示迁移、`failed` 缺失或不符、`unverified` 未核实。只在 `verdict` 为 `passed` 时算通过；`failed`、`missing_prerequisite`、`unverified` 均不通过，CLI 非零退出。 For CI, require CLI exit zero or MCP `verdict: "passed"`. A missing field or a silently reset value does not pass.

不运行游戏或 Java、不执行作者代码、不写入文件、不联网。不支持 Bedrock、Anvil 区域文件、整世界、自动 DataFixer。仅证明这些样本里的声明项，不证明迁移器确实运行、不保证所有旧世界兼容。 No game, Java, author code, file writes, or network. No Bedrock, Anvil regions, whole worlds, or automated DataFixer. A pass covers the declared assertions on the two fixtures, not migration provenance or every old world.
