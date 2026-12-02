// 더미 모드(VITE_MOCK=1) 백엔드: 더미 데이터로 시작하는 메모리 구현, 바뀌면 화면 store에 반영.
// 메모는 메모 store가 이미 더미 API를 써서 lib/ai/server-backends.ts appMemoBackend를 그대로 쓴다.

import type { GCalEvent } from "@/lib/google-calendar";
import {
  MOCK_CALENDARS,
  MOCK_EVENTS,
  MOCK_TODO_LISTS,
  MOCK_TODOS,
} from "@/lib/dev-mock";
import { mapGCalEvent, useEventsStore } from "@/store/events";
import { sortOpen, useTodosStore } from "@/store/todos";
import { createMemoryCalendar } from "./memory-calendar";
import { createMemoryTodos } from "./memory-todos";

export function createMockCalendarBackend() {
  const color = (id?: string) =>
    MOCK_CALENDARS.find((c) => c.id === id)?.backgroundColor;
  const seed: GCalEvent[] = MOCK_EVENTS.map((e) => ({
    id: e.id,
    summary: e.title,
    location: e.location,
    description: e.description,
    calendarId: e.calendarId ?? "primary",
    calendarColor: e.calendarColor,
    start: e.isAllDay
      ? { date: e.startTime.slice(0, 10) }
      : { dateTime: e.startTime },
    end: e.isAllDay
      ? { date: e.endTime.slice(0, 10) }
      : { dateTime: e.endTime },
  }));
  return createMemoryCalendar(MOCK_CALENDARS, seed, (events) =>
    useEventsStore.getState().setEvents(
      events.map((e) =>
        mapGCalEvent({
          ...e,
          calendarColor: e.calendarColor ?? color(e.calendarId),
        }),
      ),
    ),
  );
}

/** 더미 모드 할일: 더미 할일로 시작하는 메모리 백엔드, 바뀌면 할일 store에 반영 */
export function createMockTodoBackend() {
  return createMemoryTodos(MOCK_TODO_LISTS, MOCK_TODOS, (s) =>
    useTodosStore.setState({
      lists: s.lists,
      todos: sortOpen(s.todos),
      completed: s.completed,
    }),
  );
}
