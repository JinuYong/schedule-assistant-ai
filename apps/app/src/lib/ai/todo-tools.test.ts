import { describe, expect, it } from "vitest";
import type { Todo } from "@cali/shared";
import type { ToolImpl } from "./agent";
import { createMemoryTodos } from "./memory-todos";
import { createTodoTools } from "./todo-tools";

// 2026-11-27(금) 10:00 KST
const NOW = Date.parse("2026-11-27T10:00:00+09:00");

const todo = (
  t: Partial<Todo> & Pick<Todo, "id" | "listId" | "title">,
): Todo => ({
  memo: "",
  dueDate: null,
  importance: "normal",
  repeat: null,
  reminderAt: null,
  completedAt: null,
  checklist: [],
  createdAt: "2026-11-20T00:00:00.000Z",
  updatedAt: "2026-11-20T00:00:00.000Z",
  ...t,
});

function setup() {
  const backend = createMemoryTodos(
    [
      { id: 1, name: "작업" },
      { id: 2, name: "개인" },
    ],
    [
      todo({ id: 1, listId: 1, title: "보고서 쓰기", dueDate: "2026-11-28" }),
      todo({
        id: 2,
        listId: 2,
        title: "장보기",
        memo: "우유",
        checklist: [
          { id: 7, title: "계란", checkedAt: "2026-11-26T00:00:00.000Z" },
        ],
      }),
      todo({
        id: 3,
        listId: 2,
        title: "운동",
        dueDate: "2026-11-27",
        repeat: { type: "weekly", interval: 1, weekdays: [5] },
      }),
    ],
  );
  const tools = createTodoTools({ backend, now: () => NOW });
  const t = (name: string) =>
    tools.find((x) => x.spec.name === name) as ToolImpl;
  return { backend, t };
}

type Listed = {
  lists: string[];
  todos: { id: string; title: string; list: string }[];
};

describe("할일 도구", () => {
  it("list_todos: 목록 이름·t 머리글자 id·거르기", async () => {
    const { t } = setup();
    const all = (await t("list_todos").run({})) as Listed;
    expect(all.lists).toEqual(["작업", "개인"]);
    expect(all.todos.map((x) => [x.id, x.title, x.list])).toEqual([
      ["t1", "보고서 쓰기", "작업"],
      ["t2", "장보기", "개인"],
      ["t3", "운동", "개인"],
    ]);
    // 메모·체크리스트에 있는 말로도 찾는다
    const byItem = (await t("list_todos").run({ query: "계 란" })) as Listed;
    expect(byItem.todos.map((x) => x.id)).toEqual(["t2"]);
    const byList = (await t("list_todos").run({ list: "개인" })) as Listed;
    expect(byList.todos.map((x) => x.id)).toEqual(["t2", "t3"]);
    await expect(t("list_todos").run({ list: "회사" })).rejects.toThrow(
      "목록이 없다",
    );
  });

  it("create_todo: 기본은 첫 목록, 알림은 KST → UTC, 체크리스트", async () => {
    const { t, backend } = setup();
    const r = await t("create_todo").run({
      title: "우유 사기",
      list: "개인",
      dueDate: "2026-11-28",
      reminder: "2026-11-28T09:00:00+09:00",
      important: true,
      checklist: ["저지방", " "],
    });
    expect(t("create_todo").describe?.({}, r)).toBe(
      "할일 추가 · 우유 사기 · 11/28(토) · 개인",
    );
    const made = backend.state().todos.at(-1)!;
    expect(made).toMatchObject({
      listId: 2,
      dueDate: "2026-11-28",
      importance: "high",
      reminderAt: "2026-11-28T00:00:00.000Z",
    });
    expect(made.checklist.map((c) => c.title)).toEqual(["저지방"]);

    await t("create_todo").run({ title: "메일 답장" });
    expect(backend.state().todos.at(-1)).toMatchObject({
      listId: 1,
      dueDate: null,
    });
  });

  it("create_todo: 반복은 마감일(없으면 오늘)에서 첫 회차를 잡는다", async () => {
    const { t, backend } = setup();
    // 오늘 금요일, 매주 월·수 → 첫 회차 다음 주 월요일
    await t("create_todo").run({
      title: "영어",
      repeat: "weekly",
      repeatWeekdays: [1, 3],
    });
    expect(backend.state().todos.at(-1)).toMatchObject({
      dueDate: "2026-11-30",
      repeat: { type: "weekly", interval: 1, weekdays: [1, 3] },
    });
    await t("create_todo").run({
      title: "월세",
      repeat: "monthly",
      dueDate: "2026-12-05",
    });
    expect(backend.state().todos.at(-1)).toMatchObject({
      dueDate: "2026-12-05",
      repeat: { type: "monthly", interval: 1, on: { kind: "day", day: 5 } },
    });
    await expect(
      t("create_todo").run({ title: "x", repeat: "hourly" }),
    ).rejects.toThrow("repeat는");
  });

  it("update_todo: 확인 문장에 바뀌는 것, 빈 문자열은 지우기, 체크리스트는 덧붙임", async () => {
    const { t, backend } = setup();
    const q = await t("update_todo").confirm?.({
      id: "t1",
      dueDate: "2026-11-30",
      important: true,
      list: "개인",
    });
    expect(q).toBe(
      "‘보고서 쓰기’ 할일을 고칠까요?\n목록 → 개인 · 마감 → 11/30(월) · 중요 표시",
    );
    await t("update_todo").run({ id: "t1", dueDate: "" });
    expect(backend.state().todos.find((x) => x.id === 1)?.dueDate).toBeNull();

    await t("update_todo").run({ id: "t2", checklistAdd: ["두부"] });
    const items = backend.state().todos.find((x) => x.id === 2)!.checklist;
    expect(items.map((c) => [c.id, c.title, !!c.checkedAt])).toEqual([
      [7, "계란", true],
      [8, "두부", false],
    ]);
    await expect(t("update_todo").run({ id: "t2" })).rejects.toThrow(
      "바꿀 내용이 없다",
    );
    await expect(t("update_todo").confirm?.({ id: "t99" })).rejects.toThrow(
      "할일이 없다",
    );
  });

  it("complete_todo: 반복이면 다음 회차, reopen_todo로 되돌린다", async () => {
    const { t, backend } = setup();
    const r = await t("complete_todo").run({ id: "t3" });
    expect(t("complete_todo").describe?.({}, r)).toBe(
      "할일 완료 · 운동 · 다음 12/4(금)",
    );
    expect(backend.state().completed.map((x) => x.id)).toEqual([3]);
    // 완료 목록에서 찾아 되돌린다
    const done = (await t("list_todos").run({ completed: true })) as Listed;
    expect(done.todos.map((x) => x.id)).toEqual(["t3"]);
    await t("reopen_todo").run({ id: "t3" });
    expect(backend.state().completed).toEqual([]);
  });

  it("delete_todo: 확인 문장 → 삭제", async () => {
    const { t, backend } = setup();
    expect(await t("delete_todo").confirm?.({ id: "2" })).toBe(
      "‘장보기’ 할일을 삭제할까요?",
    );
    await t("delete_todo").run({ id: "t2" });
    expect(backend.state().todos.map((x) => x.id)).toEqual([1, 3]);
    await expect(t("delete_todo").run({ id: "보고서" })).rejects.toThrow(
      "모르는 할일 id",
    );
  });
});
