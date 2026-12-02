// AI 할일 도구: 조회·추가·수정·완료·되돌리기·삭제. 실제 호출은 백엔드(Cali 서버·더미·시험)에 맡긴다.
//
// id는 서버 id에 머리글자를 붙여(t12) 준다 — 숫자가 짧아 별칭 표 없이도 모델이 틀리지 않는다.
// 마감일은 날짜(YYYY-MM-DD), 알림은 한국 시간 ISO로 주고받고 서버로는 UTC로 보낸다.

import {
  firstOccurrence,
  todoRepeat,
  weekdayOf,
  type CreateTodoBody,
  type Todo,
  type TodoList,
  type TodoRepeat,
  type TodosResponse,
  type UpdateTodoBody,
} from "@cali/shared";
import { defaultRepeat, reanchorRepeat, repeatLabel } from "@/lib/todo-form";
import type { ToolImpl } from "./agent";
import type { JsonSchema } from "./types";
import { dayLabel, kstDate, kstIso, parseKst } from "./calendar-time";

export interface TodoBackend {
  /** 목록 전부 + 미완료 할일 */
  list(): Promise<TodosResponse>;
  /** 최근에 완료한 할일 */
  completed(): Promise<Todo[]>;
  create(body: CreateTodoBody): Promise<Todo>;
  update(id: number, body: UpdateTodoBody): Promise<Todo>;
  /** 반복 할일이면 next에 다음 회차 */
  complete(id: number): Promise<{ todo: Todo; next: Todo | null }>;
  reopen(id: number): Promise<Todo>;
  remove(id: number): Promise<void>;
}

export interface TodoToolDeps {
  backend: TodoBackend;
  now?: () => number;
}

/** 한 번에 돌려줄 할일 수 */
const LIST_LIMIT = 80;
/** 완료한 할일은 최근 것만 */
const COMPLETED_LIMIT = 30;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const squash = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export const todoRef = (id: number) => `t${id}`;

function parseTodoRef(v: unknown): number {
  const m = /^t?(\d+)$/i.exec(str(v)?.trim() ?? "");
  if (!m)
    throw new Error("모르는 할일 id다. list_todos로 먼저 찾아서 그 id를 써라");
  return Number(m[1]);
}

const quote = (t: Pick<Todo, "title">) => `‘${t.title}’`;

/** 반복 단순 값 → 서버 형식. base는 마감일(없으면 오늘) */
const REPEAT_KINDS = [
  "none",
  "daily",
  "weekdays",
  "weekends",
  "weekly",
  "monthly",
  "monthly_last_day",
  "yearly",
] as const;

function buildRepeat(
  kind: string,
  base: string,
  a: Record<string, unknown>,
): TodoRepeat | null {
  const interval =
    typeof a.repeatInterval === "number" && a.repeatInterval >= 1
      ? Math.floor(a.repeatInterval)
      : 1;
  const weekdays = Array.isArray(a.repeatWeekdays)
    ? a.repeatWeekdays.filter(
        (d): d is number => Number.isInteger(d) && d >= 0 && d <= 6,
      )
    : [];
  let r: unknown;
  switch (kind) {
    case "none":
      return null;
    case "daily":
      r = { type: "daily", days: "all" };
      break;
    case "weekdays":
      r = { type: "daily", days: "weekdays" };
      break;
    case "weekends":
      r = { type: "daily", days: "weekends" };
      break;
    case "weekly":
      r = {
        type: "weekly",
        interval,
        weekdays: weekdays.length ? weekdays : [weekdayOf(base)],
      };
      break;
    case "monthly":
      r = { ...defaultRepeat("monthly", base), interval };
      break;
    case "monthly_last_day":
      r = { type: "monthly", interval, on: { kind: "lastDay" } };
      break;
    case "yearly":
      r = defaultRepeat("yearly", base);
      break;
    default:
      throw new Error(`repeat는 ${REPEAT_KINDS.join("·")} 중 하나`);
  }
  const parsed = todoRepeat.safeParse(r);
  if (!parsed.success) throw new Error("반복 값이 맞지 않다");
  return parsed.data;
}

function checkDate(v: string, name: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`${name}은 YYYY-MM-DD`);
  return v;
}

/** 도구의 알림 값 → 서버(UTC ISO). 날짜만 오면 그날 09:00 */
function reminderToServer(v: string): string {
  const s = /^\d{4}-\d{2}-\d{2}$/.test(v.trim())
    ? `${v.trim()}T09:00:00+09:00`
    : v;
  return new Date(parseKst(s)).toISOString();
}

function findList(lists: TodoList[], name: string): TodoList {
  const q = squash(name);
  const list =
    lists.find((l) => squash(l.name) === q) ??
    lists.find((l) => squash(l.name).includes(q) || q.includes(squash(l.name)));
  if (!list)
    throw new Error(
      `‘${name}’ 목록이 없다(목록: ${lists.map((l) => l.name).join(", ")})`,
    );
  return list;
}

/** 모델에 보여 줄 할일 한 건 */
function view(t: Todo, lists: TodoList[]) {
  return {
    id: todoRef(t.id),
    title: t.title,
    list: lists.find((l) => l.id === t.listId)?.name ?? "",
    ...(t.dueDate ? { dueDate: t.dueDate } : {}),
    ...(t.importance === "high" ? { important: true } : {}),
    ...(t.repeat ? { repeat: repeatLabel(t.repeat) } : {}),
    ...(t.reminderAt ? { reminder: kstIso(Date.parse(t.reminderAt)) } : {}),
    ...(t.memo ? { memo: t.memo } : {}),
    ...(t.checklist.length
      ? {
          checklist: t.checklist.map((c) => ({
            title: c.title,
            done: c.checkedAt !== null,
          })),
        }
      : {}),
    ...(t.completedAt
      ? { completedAt: kstIso(Date.parse(t.completedAt)) }
      : {}),
  };
}

/** 할일 한 줄: "우유 사기 · 11/28(토)" */
function line(t: Pick<Todo, "title" | "dueDate">) {
  return t.dueDate ? `${t.title} · ${dayLabel(t.dueDate)}` : t.title;
}

export function createTodoTools(deps: TodoToolDeps): ToolImpl[] {
  const { backend } = deps;
  const today = () => kstDate(deps.now?.() ?? Date.now());

  /** 미완료에서 찾고, 없으면 최근 완료에서 */
  async function findTodo(ref: unknown, opts?: { completed?: boolean }) {
    const id = parseTodoRef(ref);
    const { lists, todos } = await backend.list();
    let todo = todos.find((t) => t.id === id);
    if (!todo && opts?.completed !== false)
      todo = (await backend.completed()).find((t) => t.id === id);
    if (!todo) throw new Error("그 id의 할일이 없다. list_todos로 다시 찾아라");
    return { todo, lists };
  }

  /** 수정 인자 → 서버 본문 + 확인 문장용 변경 목록 */
  function buildUpdate(
    todo: Todo,
    lists: TodoList[],
    a: Record<string, unknown>,
  ) {
    const body: UpdateTodoBody = {};
    const changes: string[] = [];
    const title = str(a.title)?.trim();
    if (title && title !== todo.title) {
      body.title = title;
      changes.push(`제목 → ${title}`);
    }
    const listName = str(a.list);
    if (listName) {
      const list = findList(lists, listName);
      if (list.id !== todo.listId) {
        body.listId = list.id;
        changes.push(`목록 → ${list.name}`);
      }
    }
    const due = str(a.dueDate);
    let dueDate = todo.dueDate;
    if (due !== undefined) {
      dueDate = due.trim()
        ? checkDate(due.trim().slice(0, 10), "dueDate")
        : null;
      if (dueDate !== todo.dueDate) {
        body.dueDate = dueDate;
        changes.push(dueDate ? `마감 → ${dayLabel(dueDate)}` : "마감 지우기");
      }
    }
    const kind = str(a.repeat);
    let repeat = todo.repeat;
    if (kind !== undefined) {
      repeat = buildRepeat(kind, dueDate ?? today(), a);
      body.repeat = repeat;
      changes.push(repeat ? `반복 → ${repeatLabel(repeat)}` : "반복 끄기");
    } else if (body.dueDate && repeat) {
      // 마감일을 옮기면 마감일에서 뽑은 반복 값(매월 날짜 등)도 따라간다
      body.repeat = repeat = reanchorRepeat(repeat, body.dueDate);
    }
    // 반복이 있으면 마감일을 패턴에 맞는 첫 회차로(폼과 같은 규칙)
    if (repeat && (body.repeat !== undefined || body.dueDate !== undefined)) {
      const first = firstOccurrence(dueDate ?? today(), repeat);
      if (first !== todo.dueDate) body.dueDate = first;
      else delete body.dueDate;
    }
    const important = bool(a.important);
    if (important !== undefined && important !== (todo.importance === "high")) {
      body.importance = important ? "high" : "normal";
      changes.push(important ? "중요 표시" : "중요 해제");
    }
    const reminder = str(a.reminder);
    if (reminder !== undefined) {
      body.reminderAt = reminder.trim() ? reminderToServer(reminder) : null;
      const at = body.reminderAt && kstIso(Date.parse(body.reminderAt));
      changes.push(
        at ? `알림 → ${dayLabel(at)} ${at.slice(11, 16)}` : "알림 끄기",
      );
    }
    const memo = str(a.memo);
    if (memo !== undefined && memo !== todo.memo) {
      body.memo = memo;
      changes.push(memo ? "메모 바꾸기" : "메모 지우기");
    }
    const add = Array.isArray(a.checklistAdd)
      ? a.checklistAdd.filter(
          (x): x is string => typeof x === "string" && !!x.trim(),
        )
      : [];
    if (add.length) {
      body.checklist = [
        ...todo.checklist.map((c) => ({
          id: c.id,
          title: c.title,
          checked: c.checkedAt !== null,
        })),
        ...add.map((title) => ({ title: title.trim(), checked: false })),
      ];
      changes.push(`체크리스트에 추가 → ${add.join(", ")}`);
    }
    return { body, changes };
  }

  const listTodos: ToolImpl = {
    spec: {
      name: "list_todos",
      description:
        "할일을 조회한다(기본은 미완료 전부). 할일을 고치거나 완료·삭제하기 전에 id를 얻으려면 먼저 부른다. 결과의 lists는 목록 이름들",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "제목·메모에 들어간 말로 거르기(선택)",
          },
          list: { type: "string", description: "이 목록만(선택)" },
          completed: {
            type: "boolean",
            description: "true면 최근에 완료한 할일을 조회(되돌리기용)",
          },
        },
      },
    },
    async run(a) {
      const { lists, todos } = await backend.list();
      const all = bool(a.completed)
        ? (await backend.completed()).slice(0, COMPLETED_LIMIT)
        : todos;
      const listName = str(a.list);
      const list = listName ? findList(lists, listName) : undefined;
      const q = str(a.query) ? squash(str(a.query)!) : "";
      const hits = all.filter(
        (t) =>
          (!list || t.listId === list.id) &&
          (!q ||
            squash(t.title).includes(q) ||
            squash(t.memo).includes(q) ||
            t.checklist.some((c) => squash(c.title).includes(q))),
      );
      return {
        lists: lists.map((l) => l.name),
        todos: hits.slice(0, LIST_LIMIT).map((t) => view(t, lists)),
        ...(hits.length > LIST_LIMIT ? { truncated: hits.length } : {}),
      };
    },
  };

  const repeatProps: Record<string, JsonSchema> = {
    repeat: {
      type: "string",
      enum: [...REPEAT_KINDS],
      description:
        "반복. weekly는 repeatWeekdays(없으면 마감일 요일), monthly는 마감일의 날짜, yearly는 마감일의 월·일. none은 반복 끄기",
    },
    repeatWeekdays: {
      type: "array",
      items: { type: "integer" },
      description: "weekly 반복 요일(0=일 … 6=토)",
    },
    repeatInterval: {
      type: "integer",
      description: "weekly·monthly의 간격(2면 2주마다·2개월마다). 기본 1",
    },
  };

  const createTodoTool: ToolImpl = {
    spec: {
      name: "create_todo",
      description:
        "할일을 추가한다. 사용자가 '할일'·'투두'로 넣어 달라고 했을 때 쓴다(시각이 있는 약속은 일정)",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          list: {
            type: "string",
            description: "목록 이름(사용자가 말했을 때만). 없으면 첫 목록",
          },
          dueDate: { type: "string", description: "마감일 YYYY-MM-DD(선택)" },
          important: { type: "boolean" },
          reminder: {
            type: "string",
            description:
              "알림 시각 ISO 8601(예: 2026-11-28T09:00:00+09:00, 선택)",
          },
          memo: { type: "string" },
          checklist: {
            type: "array",
            items: { type: "string" },
            description: "체크리스트 항목들(선택)",
          },
          ...repeatProps,
        },
        required: ["title"],
      },
    },
    mutates: true,
    async run(a) {
      const title = str(a.title)?.trim();
      if (!title) throw new Error("title이 필요하다");
      const { lists } = await backend.list();
      const listName = str(a.list);
      const list = listName ? findList(lists, listName) : lists[0];
      if (!list) throw new Error("할일 목록이 없다");
      const due = str(a.dueDate)?.trim();
      let dueDate = due ? checkDate(due.slice(0, 10), "dueDate") : null;
      const kind = str(a.repeat);
      const repeat = kind ? buildRepeat(kind, dueDate ?? today(), a) : null;
      if (repeat) dueDate = firstOccurrence(dueDate ?? today(), repeat);
      const reminder = str(a.reminder)?.trim();
      const checklist = Array.isArray(a.checklist)
        ? a.checklist
            .filter((x): x is string => typeof x === "string" && !!x.trim())
            .map((t) => ({ title: t.trim(), checked: false }))
        : [];
      const todo = await backend.create({
        listId: list.id,
        title,
        memo: str(a.memo)?.trim() ?? "",
        dueDate,
        importance: bool(a.important) ? "high" : "normal",
        repeat,
        reminderAt: reminder ? reminderToServer(reminder) : null,
        checklist,
      });
      return view(todo, lists);
    },
    describe: (_a, r) => {
      const x = r as { title: string; dueDate?: string; list: string };
      return `할일 추가 · ${line({ title: x.title, dueDate: x.dueDate ?? null })} · ${x.list}`;
    },
  };

  const updateTodoTool: ToolImpl = {
    spec: {
      name: "update_todo",
      description:
        "할일을 고친다. 바꿀 것만 넣는다(빈 문자열은 지우기). 앱이 사용자에게 확인을 받으니 따로 묻지 말고 바로 부른다",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "list_todos 결과의 id(t12 등)" },
          title: { type: "string" },
          list: { type: "string", description: "옮길 목록 이름" },
          dueDate: {
            type: "string",
            description: "YYYY-MM-DD, 빈 문자열이면 마감 지우기",
          },
          important: { type: "boolean" },
          reminder: {
            type: "string",
            description: "ISO 8601, 빈 문자열이면 알림 끄기",
          },
          memo: { type: "string" },
          checklistAdd: {
            type: "array",
            items: { type: "string" },
            description: "체크리스트에 덧붙일 항목들",
          },
          ...repeatProps,
        },
        required: ["id"],
      },
    },
    mutates: true,
    async confirm(a) {
      const { todo, lists } = await findTodo(a.id, { completed: false });
      const { changes } = buildUpdate(todo, lists, a);
      return `${quote(todo)} 할일을 고칠까요?\n${changes.join(" · ") || "바뀌는 내용 없음"}`;
    },
    async run(a) {
      const { todo, lists } = await findTodo(a.id, { completed: false });
      const { body } = buildUpdate(todo, lists, a);
      if (!Object.keys(body).length) throw new Error("바꿀 내용이 없다");
      return view(await backend.update(todo.id, body), lists);
    },
    describe: (_a, r) => {
      const x = r as { title: string; dueDate?: string };
      return `할일 수정 · ${line({ title: x.title, dueDate: x.dueDate ?? null })}`;
    },
  };

  const completeTodoTool: ToolImpl = {
    spec: {
      name: "complete_todo",
      description:
        "할일을 완료한다(확인 없이 바로, 되돌릴 수 있다). 사용자가 끝냈다고 분명히 말했을 때만. 반복 할일이면 다음 회차가 생긴다",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "list_todos 결과의 id" },
        },
        required: ["id"],
      },
    },
    mutates: true,
    async run(a) {
      const { todo, lists } = await findTodo(a.id, { completed: false });
      const { next } = await backend.complete(todo.id);
      return {
        completed: todoRef(todo.id),
        title: todo.title,
        ...(next ? { next: view(next, lists) } : {}),
      };
    },
    describe: (_a, r) => {
      const x = r as { title: string; next?: { dueDate?: string } };
      return `할일 완료 · ${x.title}${x.next?.dueDate ? ` · 다음 ${dayLabel(x.next.dueDate)}` : ""}`;
    },
  };

  const reopenTodoTool: ToolImpl = {
    spec: {
      name: "reopen_todo",
      description:
        "완료한 할일을 미완료로 되돌린다. id는 list_todos(completed: true) 결과에서",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    },
    mutates: true,
    async run(a) {
      const id = parseTodoRef(a.id);
      const { lists } = await backend.list();
      return view(await backend.reopen(id), lists);
    },
    describe: (_a, r) => `할일 되돌리기 · ${(r as { title: string }).title}`,
  };

  const deleteTodoTool: ToolImpl = {
    spec: {
      name: "delete_todo",
      description:
        "할일을 지운다(완료와 다르다 — 기록도 사라진다). 앱이 사용자에게 확인을 받으니 따로 묻지 말고 바로 부른다",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    },
    mutates: true,
    async confirm(a) {
      const { todo } = await findTodo(a.id);
      return `${quote(todo)} 할일을 삭제할까요?`;
    },
    async run(a) {
      const { todo } = await findTodo(a.id);
      await backend.remove(todo.id);
      return { deleted: todoRef(todo.id), title: todo.title };
    },
    describe: (_a, r) => `할일 삭제 · ${(r as { title: string }).title}`,
  };

  return [
    listTodos,
    createTodoTool,
    updateTodoTool,
    completeTodoTool,
    reopenTodoTool,
    deleteTodoTool,
  ];
}
