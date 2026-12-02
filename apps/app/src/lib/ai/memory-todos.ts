// 메모리 할일 백엔드 — 시험과 더미 모드(VITE_MOCK=1)에서 Cali 서버 대신 쓴다.
// 반복 할일 완료는 서버(apps/server/src/todos/routes.ts)처럼 다음 회차를 만들고 완료한 쪽의 반복을 비운다.

import { nextOccurrence, type Todo, type TodoList } from "@cali/shared";
import type { TodoBackend } from "./todo-tools";

export interface MemoryTodosState {
  lists: TodoList[];
  /** 미완료 */
  todos: Todo[];
  /** 완료(최근 순) */
  completed: Todo[];
}

export function createMemoryTodos(
  lists: TodoList[],
  seed: Todo[] = [],
  onChange?: (s: MemoryTodosState) => void,
): TodoBackend & { state: () => MemoryTodosState } {
  let all = seed.map((t) => ({ ...t }));
  let n = Math.max(0, ...seed.map((t) => t.id));
  let itemN = Math.max(0, ...seed.flatMap((t) => t.checklist.map((c) => c.id)));
  const nowIso = () => new Date().toISOString();
  const state = (): MemoryTodosState => ({
    lists: [...lists],
    todos: all.filter((t) => !t.completedAt),
    completed: all
      .filter((t) => t.completedAt)
      .toSorted((a, b) => b.completedAt!.localeCompare(a.completedAt!)),
  });
  const changed = () => onChange?.(state());
  const find = (id: number) => {
    const t = all.find((x) => x.id === id);
    if (!t) throw new Error("Not Found");
    return t;
  };
  const put = (t: Todo) => {
    all = all.map((x) => (x.id === t.id ? t : x));
    return t;
  };
  const items = (
    drafts: { id?: number; title: string; checked: boolean }[],
    prev: Todo["checklist"] = [],
  ) =>
    drafts.map((d) => ({
      id: d.id ?? ++itemN,
      title: d.title,
      checkedAt: d.checked
        ? (prev.find((p) => p.id === d.id)?.checkedAt ?? nowIso())
        : null,
    }));

  return {
    state,
    list: async () => {
      const s = state();
      return { lists: s.lists, todos: s.todos };
    },
    completed: async () => state().completed,
    async create(body) {
      const t: Todo = {
        id: ++n,
        listId: body.listId,
        title: body.title,
        memo: body.memo ?? "",
        dueDate: body.dueDate ?? null,
        importance: body.importance ?? "normal",
        repeat: body.repeat ?? null,
        reminderAt: body.reminderAt ?? null,
        completedAt: null,
        checklist: items(body.checklist ?? []),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      all.push(t);
      changed();
      return t;
    },
    async update(id, body) {
      const base = find(id);
      const { checklist, ...rest } = body;
      const t = put({
        ...base,
        ...rest,
        ...(checklist ? { checklist: items(checklist, base.checklist) } : {}),
        updatedAt: nowIso(),
      });
      changed();
      return t;
    },
    async complete(id) {
      const base = find(id);
      let next: Todo | null = null;
      if (base.repeat && base.dueDate) {
        next = {
          ...base,
          id: ++n,
          dueDate: nextOccurrence(base.dueDate, base.repeat),
          reminderAt: null,
          checklist: base.checklist.map((c) => ({ ...c, checkedAt: null })),
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        all.push(next);
      }
      const todo = put({ ...base, repeat: null, completedAt: nowIso() });
      changed();
      return { todo, next };
    },
    async reopen(id) {
      const t = put({ ...find(id), completedAt: null });
      changed();
      return t;
    },
    async remove(id) {
      find(id);
      all = all.filter((t) => t.id !== id);
      changed();
    },
  };
}
