// 할일·메모 도구의 실제 백엔드. 고친 뒤엔 메인 창 화면 store를 다시 읽힌다(AI는 메인 창에서만 돈다).

import { api } from "@/lib/api";
import { useAccountStore } from "@/store/account";
import { memoApi, memoToken, useMemosStore } from "@/store/memos";
import { useTodosStore } from "@/store/todos";
import { memoBackendFrom, type MemoBackend } from "./memo-tools";
import type { TodoBackend } from "./todo-tools";

function sessionToken(): string {
  const t = useAccountStore.getState().session?.token;
  if (!t)
    throw new Error(
      "Cali 서버에 로그인하지 않았다. 설정에서 Google 계정을 연결해야 한다",
    );
  return t;
}

/** Cali 서버 할일 */
export function serverTodoBackend(): TodoBackend {
  const refresh = (completed = false) => {
    const s = useTodosStore.getState();
    void s.fetchTodos();
    if (completed) void s.fetchCompleted();
  };
  return {
    list: () => api.todos(sessionToken()),
    completed: async () => (await api.completedTodos(sessionToken())).todos,
    async create(body) {
      const { todo } = await api.createTodo(sessionToken(), body);
      refresh();
      return todo;
    },
    async update(id, body) {
      const { todo } = await api.updateTodo(sessionToken(), id, body);
      refresh();
      return todo;
    },
    async complete(id) {
      const r = await api.completeTodo(sessionToken(), id);
      refresh(true);
      return r;
    },
    async reopen(id) {
      const { todo } = await api.reopenTodo(sessionToken(), id);
      refresh(true);
      return todo;
    },
    async remove(id) {
      await api.deleteTodo(sessionToken(), id);
      refresh(true);
    },
  };
}

/**
 * 메모(서버, 더미 모드면 메모 store의 메모리 API). 편집기에서 기다리는 저장을 먼저 보내고 읽어
 * 덧붙이기가 방금 친 글자를 덮지 않게 하고, 고친 뒤엔 열린 메모를 다시 연다.
 */
export function appMemoBackend(): MemoBackend {
  const base = memoBackendFrom(memoApi, memoToken);
  const store = () => useMemosStore.getState();
  return {
    search: async (q) => {
      await store().flush();
      return base.search(q);
    },
    get: async (id) => {
      await store().flush();
      return base.get(id);
    },
    async create(body) {
      const memo = await base.create(body);
      void store().syncExternal(memo.id);
      return memo;
    },
    async update(id, body) {
      const memo = await base.update(id, body);
      await store().syncExternal(id);
      return memo;
    },
    async remove(id) {
      await base.remove(id);
      await store().syncExternal(id, true);
    },
  };
}
