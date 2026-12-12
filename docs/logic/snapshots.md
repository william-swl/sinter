# 快照与回退（R-SNAP）

AI 编译和用户手动编辑共用一条时间轴：`.workbench/history/timeline.jsonl`，每行一条快照记录。

```json
{"snapshot_id":"snap_01J...","ts":"2026-12-12T08:15:00.000Z","actor":"system","reason":"compile sess_c_02","affected_files":["concepts/a.md"],"absent":[],"trace_id":"tr_01J..."}
```

### R-SNAP-01 快照保存变更前的完整副本

每次写盘前，把本次受影响、且当时存在的文件完整复制到 `.workbench/history/<snapshot_id>/<相对路径>`；当时不存在的文件记入 `absent`。然后在 `timeline.jsonl` 末尾追加一行记录。`snapshot_id` 为 `snap_` + ULID，因此按时间有序。

### R-SNAP-02 回退本身也可以撤销

回退到快照 S 时，先对「当前状态」打一个新快照（`actor: user`，`reason: rollback to <S>`），再恢复 S 中的文件。所以回退之后还能回退到回退之前。

### R-SNAP-03 回退会删除快照时不存在的文件

快照 S 的 `absent` 列表中的文件，在回退时被删除；`affected_files` 中有副本的文件被恢复为副本内容。

示例：编译新建了 `concepts/b.md`（快照记 `absent: ["concepts/b.md"]`）。回退后 `b.md` 被删除。

### R-SNAP-04 写盘严格按调用顺序串行

同一工作区的多次 `commit` 排队执行，后一次在前一次完成（含快照）后才开始。两次几乎同时修改同一文件时，最终内容是后调用者的内容，且时间轴里有两条记录。

### R-SNAP-05 时间轴按新到旧列出

`listTimeline` 返回所有记录，最新的在前；损坏的行被跳过，不影响其余记录。
