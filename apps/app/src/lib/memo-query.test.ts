import { describe, expect, it } from "vitest";
import type { MemoProperty, MemoSummary } from "@cali/shared";
import {
  DEFAULT_SORT,
  canGroupBy,
  groupMemoValues,
  groupMemos,
  moveToGroup,
  queryMemos,
} from "./memo-query";

const props: MemoProperty[] = [
  {
    id: 1,
    name: "분류",
    type: "select",
    options: [
      { id: "b", name: "B", color: "blue" },
      { id: "a", name: "A", color: "red" },
    ],
  },
  { id: 2, name: "점수", type: "number", options: [] },
  { id: 3, name: "끝남", type: "checkbox", options: [] },
  { id: 4, name: "날짜", type: "date", options: [] },
  {
    id: 5,
    name: "태그",
    type: "multiSelect",
    options: [
      { id: "x", name: "X", color: "gray" },
      { id: "y", name: "Y", color: "gray" },
    ],
  },
  { id: 6, name: "출처", type: "text", options: [] },
];

const memo = (
  id: number,
  values: MemoSummary["values"],
  over: Partial<MemoSummary> = {},
): MemoSummary => ({
  id,
  title: `메모${id}`,
  values,
  createdAt: `2026-11-0${id}T00:00:00.000Z`,
  updatedAt: `2026-11-1${id}T00:00:00.000Z`,
  ...over,
});

const memos = [
  memo(1, { 1: "a", 2: 10, 4: "2026-11-01", 5: ["x"], 6: "Book" }),
  memo(2, { 1: "b", 2: 3, 3: true, 4: "2026-11-20", 5: ["x", "y"] }),
  memo(3, {}),
];
const ids = (list: MemoSummary[]) => list.map((m) => m.id);

describe("queryMemos 거르기", () => {
  it("조건이 없으면 최근에 고친 순", () => {
    expect(ids(queryMemos(memos, props, [], DEFAULT_SORT))).toEqual([3, 2, 1]);
  });

  it("종류별 조건, 여러 개면 모두 만족", () => {
    const q = (f: Parameters<typeof queryMemos>[2]) =>
      ids(queryMemos(memos, props, f, DEFAULT_SORT));
    expect(q([{ propertyId: 1, op: "is", values: ["a"] }])).toEqual([1]);
    expect(q([{ propertyId: 2, op: "gt", value: "5" }])).toEqual([1]);
    expect(q([{ propertyId: 3, op: "is", value: "true" }])).toEqual([2]);
    expect(q([{ propertyId: 3, op: "is", value: "false" }])).toEqual([3, 1]);
    expect(q([{ propertyId: 4, op: "lt", value: "2026-11-10" }])).toEqual([1]);
    expect(q([{ propertyId: 5, op: "contains", values: ["y"] }])).toEqual([2]);
    expect(q([{ propertyId: 6, op: "contains", value: "boo" }])).toEqual([1]);
    expect(q([{ propertyId: 1, op: "empty" }])).toEqual([3]);
    expect(
      q([
        { propertyId: 5, op: "contains", values: ["x"] },
        { propertyId: 2, op: "lt", value: "5" },
      ]),
    ).toEqual([2]);
  });

  it("선택지를 여러 개 고르면: 선택은 그중 하나, 다중 선택은 하나라도·모두", () => {
    const q = (f: Parameters<typeof queryMemos>[2]) =>
      ids(queryMemos(memos, props, f, DEFAULT_SORT));
    expect(q([{ propertyId: 1, op: "is", values: ["a", "b"] }])).toEqual([
      2, 1,
    ]);
    // 메모1 태그 [x], 메모2 태그 [x, y]
    expect(q([{ propertyId: 5, op: "contains", values: ["x", "y"] }])).toEqual([
      2, 1,
    ]);
    expect(
      q([{ propertyId: 5, op: "containsAll", values: ["x", "y"] }]),
    ).toEqual([2]);
    // 아무것도 안 고르면 거르지 않는다
    expect(q([{ propertyId: 5, op: "containsAll", values: [] }])).toEqual([
      3, 2, 1,
    ]);
  });

  it("예전에 저장된 조건(선택지 하나를 value로)도 읽는다", () => {
    expect(
      ids(
        queryMemos(
          memos,
          props,
          [{ propertyId: 5, op: "contains", value: "y" }],
          DEFAULT_SORT,
        ),
      ),
    ).toEqual([2]);
  });

  it("편집 중인 메모는 조건에 안 맞아도 남긴다", () => {
    expect(
      ids(
        queryMemos(
          memos,
          props,
          [{ propertyId: 1, op: "is", values: ["a"] }],
          DEFAULT_SORT,
          3,
        ),
      ),
    ).toEqual([3, 1]);
  });

  it("값을 아직 안 고른 조건과 지운 속성의 조건은 무시", () => {
    expect(
      ids(
        queryMemos(
          memos,
          props,
          [
            { propertyId: 1, op: "is", values: [] },
            { propertyId: 99, op: "empty" },
          ],
          DEFAULT_SORT,
        ),
      ),
    ).toEqual([3, 2, 1]);
  });
});

describe("queryMemos 정렬", () => {
  it("속성 정렬은 값 없는 메모를 방향과 상관없이 뒤로", () => {
    expect(ids(queryMemos(memos, props, [], { key: 2, dir: "asc" }))).toEqual([
      2, 1, 3,
    ]);
    expect(ids(queryMemos(memos, props, [], { key: 2, dir: "desc" }))).toEqual([
      1, 2, 3,
    ]);
  });

  it("선택은 선택지 순서대로", () => {
    // 선택지 순서: b, a
    expect(ids(queryMemos(memos, props, [], { key: 1, dir: "asc" }))).toEqual([
      2, 1, 3,
    ]);
  });

  it("제목·만든 날", () => {
    const titled = [
      memo(1, {}, { title: "나" }),
      memo(2, {}, { title: "가" }),
      memo(3, {}, { title: "다" }),
      memo(4, {}, { title: "" }),
    ];
    expect(
      ids(queryMemos(titled, props, [], { key: "title", dir: "asc" })),
    ).toEqual([2, 1, 3, 4]);
    expect(
      ids(queryMemos(titled, props, [], { key: "title", dir: "desc" })),
    ).toEqual([3, 1, 2, 4]);
    expect(
      ids(queryMemos(memos, props, [], { key: "createdAt", dir: "asc" })),
    ).toEqual([1, 2, 3]);
  });
});

describe("groupMemos 그룹", () => {
  const groups = (propertyId: number) =>
    groupMemos(
      memos,
      props.find((p) => p.id === propertyId)!,
    ).map((g) => [g.key, g.label, ids(g.memos)]);

  it("선택: 선택지 순서대로, 값 없는 메모는 맨 뒤, 빈 그룹은 뺀다", () => {
    expect(groups(1)).toEqual([
      ["b", "B", [2]],
      ["a", "A", [1]],
      ["", "분류 없음", [3]],
    ]);
    expect(groupMemos([memos[0]!], props[0]!).map((g) => g.key)).toEqual(["a"]);
  });

  it("다중 선택: 고른 선택지마다 들어간다", () => {
    expect(groups(5)).toEqual([
      ["x", "X", [1, 2]],
      ["y", "Y", [2]],
      ["", "태그 없음", [3]],
    ]);
  });

  it("체크박스: 체크함 / 체크 안 함", () => {
    expect(groups(3)).toEqual([
      ["true", "체크함", [2]],
      ["false", "체크 안 함", [1, 3]],
    ]);
  });

  it("지운 선택지 값은 값 없음으로", () => {
    expect(groupMemos([memo(9, { 1: "gone" })], props[0]!)[0]!.key).toBe("");
  });

  it("그룹으로 나눌 수 있는 속성", () => {
    expect(props.filter(canGroupBy).map((p) => p.id)).toEqual([1, 3, 5]);
  });

  it("그룹에 새로 넣을 메모의 값", () => {
    expect(groupMemoValues(props[0]!, "a")).toEqual({ 1: "a" });
    expect(groupMemoValues(props[4]!, "x")).toEqual({ 5: ["x"] });
    expect(groupMemoValues(props[2]!, "true")).toEqual({ 3: true });
    expect(groupMemoValues(props[2]!, "false")).toEqual({});
    expect(groupMemoValues(props[0]!, "")).toEqual({});
  });

  it("다른 그룹으로 옮기기: 선택·체크박스는 값을 바꾸고 다른 속성은 그대로", () => {
    const v = { 1: "a", 2: 7 };
    expect(moveToGroup(v, props[0]!, "a", "b")).toEqual({ 1: "b", 2: 7 });
    expect(moveToGroup(v, props[0]!, "a", "")).toEqual({ 2: 7 });
    expect(moveToGroup({}, props[2]!, "false", "true")).toEqual({ 3: true });
    expect(moveToGroup({ 3: true }, props[2]!, "true", "false")).toEqual({});
  });

  it("다른 그룹으로 옮기기: 다중 선택은 떠난 선택지만 빼고 더한다", () => {
    const tags = props[4]!;
    expect(moveToGroup({ 5: ["x"] }, tags, "x", "y")).toEqual({ 5: ["y"] });
    // 이미 y에도 있으면 x만 빠진다
    expect(moveToGroup({ 5: ["x", "y"] }, tags, "x", "y")).toEqual({
      5: ["y"],
    });
    // 값 없음에서 오면 더하기만
    expect(moveToGroup({}, tags, "", "x")).toEqual({ 5: ["x"] });
    // 값 없음으로 보내면 비운다
    expect(moveToGroup({ 5: ["x", "y"] }, tags, "x", "")).toEqual({});
  });

  it("그룹에 새로 넣은 메모는 그 그룹에 들어간다", () => {
    for (const [p, key] of [
      [props[0]!, "b"],
      [props[4]!, "y"],
      [props[2]!, "true"],
      [props[2]!, "false"],
      [props[0]!, ""],
    ] as const) {
      const m = memo(99, groupMemoValues(p, key));
      expect(groupMemos([m], p).map((g) => g.key)).toEqual([key]);
    }
  });
});
