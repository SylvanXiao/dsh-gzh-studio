# -*- coding: utf-8 -*-
# 修复：handoff 每次运行都新建待办导致重复堆积。改为按 title+workflow_id 复用开放待办。
import io, sys
p = 'src/index.ts'
t = io.open(p, encoding='utf-8', newline='').read()
reps = []
def rep(name, old, new):
    reps.append((name, old, new))

# 1) 新增 upsertTask 方法（放在 addTask 之前）
rep('add-upsert-method',
"""  async addTask(task) {
    const tasks = await readJson(TASKS_FILE, [])
    const t = { id: randomUUID(), status: 'open', created_at: new Date().toISOString(), ...task }
    tasks.unshift(t)
    await writeJson(TASKS_FILE, tasks)
    return t
  }""",
"""  // 同一标题 + 工作流的开放待办只保留一条：定时任务天天跑也不会堆重复待办。
  async upsertTask(task) {
    const tasks = await readJson(TASKS_FILE, [])
    const i = tasks.findIndex(x => x.status === 'open' && x.title === task.title && x.workflow_id === task.workflow_id)
    if (i >= 0) {
      tasks[i] = { ...tasks[i], instruction: task.instruction, run_id: task.run_id, updated_at: new Date().toISOString() }
      await writeJson(TASKS_FILE, tasks)
      return tasks[i]
    }
    const t = { id: randomUUID(), status: 'open', created_at: new Date().toISOString(), ...task }
    tasks.unshift(t)
    await writeJson(TASKS_FILE, tasks)
    return t
  }
  async addTask(task) {
    const tasks = await readJson(TASKS_FILE, [])
    const t = { id: randomUUID(), status: 'open', created_at: new Date().toISOString(), ...task }
    tasks.unshift(t)
    await writeJson(TASKS_FILE, tasks)
    return t
  }""")

# 2) handoff 改用 upsertTask
rep('handoff-upsert',
"""        const task = await this.addTask({
          title: template(step.title || '待办', vars),""",
"""        const task = await this.upsertTask({
          title: template(step.title || '待办', vars),""")

for name, old, new in reps:
    n = t.count(old)
    if n != 1:
        print('ERROR %s: expected 1, got %d' % (name, n), file=sys.stderr); sys.exit(1)
    t = t.replace(old, new); print('patched:', name)
io.open(p, 'w', encoding='utf-8', newline='').write(t)
print('done')
