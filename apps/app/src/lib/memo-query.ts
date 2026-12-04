// 메모 목록 거르기·정렬·그룹 — 목록 응답에 속성 값이 다 있어 앱에서 한다(검색만 서버).

import type {
  MemoProperty,
  MemoPropertyType,
  MemoSelectOption,
  MemoSummary,
  MemoValue,
  MemoValues,
} from "@cali/shared";

export type FilterOp =
  | "contains" // 텍스트·URL: 글자 포함 / 다중 선택: 고른 선택지 중 하나라도
  | "containsAll" // 다중 선택: 고른 선택지 모두
  | "is" // 선택: 고른 선택지 중 하나 / 체크박스: 체크·체크 해제 / 날짜·숫자: 같음
  | "gt" // 숫자: 큼 / 날짜: 뒤
  | "lt" // 숫자: 작음 / 날짜: 앞
  | "empty"
  | "notEmpty";

export interface MemoFilter {
  propertyId: number;
  op: FilterOp;
  /** empty·notEmpty는 없음. 체크박스는 "true"/"false", 숫자는 문자열로 들고 있다(입력 중 값) */
  value?: string;
  /** 선택·다중 선택의 고른 선택지 id들(예전에 저장된 조건은 value 하나) */
  values?: string[];
}

const hasOptionValues = (type: MemoPropertyType) =>
  type === "select" || type === "multiSelect";

/** 선택 조건의 고른 선택지 id들 */
export const filterOptionIds = (f: MemoFilter): string[] =>
  f.values ?? (f.value ? [f.value] : []);

export type SortKey = "updatedAt" | "createdAt" | "title" | number;

export interface MemoSort {
  key: SortKey;
  dir: "asc" | "desc";
}

export const DEFAULT_SORT: MemoSort = { key: "updatedAt", dir: "desc" };

/** 속성 종류마다 고를 수 있는 조건(맨 앞이 기본) */
export const FILTER_OPS: Record<MemoPropertyType, FilterOp[]> = {
  text: ["contains", "empty", "notEmpty"],
  url: ["contains", "empty", "notEmpty"],
  number: ["is", "gt", "lt", "empty", "notEmpty"],
  select: ["is", "empty", "notEmpty"],
  multiSelect: ["contains", "containsAll", "empty", "notEmpty"],
  date: ["is", "gt", "lt", "empty", "notEmpty"],
  checkbox: ["is"],
};

export function filterOpLabel(type: MemoPropertyType, op: FilterOp): string {
  switch (op) {
    case "contains":
      return type === "multiSelect" ? "하나라도 포함" : "포함";
    case "containsAll":
      return "모두 포함";
    case "is":
      return type === "select" ? "다음 중 하나" : "같음";
    case "gt":
      return type === "date" ? "이후" : "보다 큼";
    case "lt":
      return type === "date" ? "이전" : "보다 작음";
    case "empty":
      return "비어 있음";
    case "notEmpty":
      return "값 있음";
  }
}

/** 값 칸이 필요한 조건인지 */
export const filterNeedsValue = (op: FilterOp) =>
  op !== "empty" && op !== "notEmpty";

/** 아직 값을 고르지 않은 조건은 거르지 않는다(입력 중) */
const isActive = (property: MemoProperty, f: MemoFilter) =>
  !filterNeedsValue(f.op) ||
  (hasOptionValues(property.type)
    ? filterOptionIds(f).length > 0
    : f.value !== undefined && f.value !== "");

function matches(
  property: MemoProperty,
  value: MemoValue | undefined,
  f: MemoFilter,
): boolean {
  if (f.op === "empty") return value === undefined;
  if (f.op === "notEmpty") return value !== undefined;
  const want = f.value ?? "";
  switch (property.type) {
    case "checkbox":
      return (value === true) === (want === "true");
    case "text":
    case "url":
      return (
        typeof value === "string" &&
        value.toLowerCase().includes(want.toLowerCase())
      );
    case "select":
      return typeof value === "string" && filterOptionIds(f).includes(value);
    case "multiSelect": {
      if (!Array.isArray(value)) return false;
      const ids = filterOptionIds(f);
      return f.op === "containsAll"
        ? ids.every((id) => value.includes(id))
        : ids.some((id) => value.includes(id));
    }
    case "number": {
      const n = Number(want);
      if (typeof value !== "number" || !Number.isFinite(n)) return false;
      return f.op === "gt"
        ? value > n
        : f.op === "lt"
          ? value < n
          : value === n;
    }
    case "date": {
      if (typeof value !== "string") return false;
      return f.op === "gt"
        ? value > want
        : f.op === "lt"
          ? value < want
          : value === want;
    }
  }
}

/** 정렬용 값. 선택은 선택지 순서, 다중 선택은 첫 선택지 순서 */
function sortValue(
  property: MemoProperty,
  value: MemoValue | undefined,
): string | number | undefined {
  if (value === undefined) return undefined;
  switch (property.type) {
    case "select":
      return property.options.findIndex((o) => o.id === value);
    case "multiSelect":
      return Array.isArray(value)
        ? property.options.findIndex((o) => o.id === value[0])
        : undefined;
    case "checkbox":
      return value === true ? 1 : 0;
    default:
      return typeof value === "number" || typeof value === "string"
        ? value
        : undefined;
  }
}

const compare = (a: string | number, b: string | number) =>
  typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), "ko");

/**
 * 조건(모두 만족)으로 거르고 정렬한다. 속성·제목 정렬에서 값이 없는 메모는 방향과 상관없이 뒤로.
 * 지운 속성을 가리키는 조건·정렬은 무시한다.
 */
export function queryMemos(
  memos: MemoSummary[],
  properties: MemoProperty[],
  filters: MemoFilter[],
  sort: MemoSort,
  /** 조건에 안 맞아도 남길 메모(거르기를 건 뒤 만들거나 고친 것 — 고치는 사이 목록에서 사라지지 않게) */
  keepId?: number | null,
): MemoSummary[] {
  const byId = new Map(properties.map((p) => [p.id, p]));
  const active = filters.filter((f) => {
    const p = byId.get(f.propertyId);
    return p !== undefined && isActive(p, f);
  });
  const filtered = memos.filter(
    (m) =>
      m.id === keepId ||
      active.every((f) =>
        matches(byId.get(f.propertyId)!, m.values[String(f.propertyId)], f),
      ),
  );

  const sign = sort.dir === "asc" ? 1 : -1;
  const sortProperty =
    typeof sort.key === "number" ? byId.get(sort.key) : undefined;
  const key = (m: MemoSummary): string | number | undefined => {
    if (sort.key === "title") return m.title || undefined; // 제목 없는 메모는 뒤로
    if (sort.key === "createdAt") return m.createdAt;
    if (sort.key === "updatedAt" || !sortProperty) return m.updatedAt;
    return sortValue(sortProperty, m.values[String(sortProperty.id)]);
  };
  return filtered.toSorted((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka === undefined || kb === undefined)
      return ka === kb ? b.id - a.id : ka === undefined ? 1 : -1;
    return sign * compare(ka, kb) || b.id - a.id;
  });
}

// 그룹 -----------------------------------------------------------------------

/** 그룹으로 나눌 수 있는 속성: 값이 정해진 몇 개 중 하나인 것 */
export const canGroupBy = (p: MemoProperty) =>
  p.type === "select" || p.type === "multiSelect" || p.type === "checkbox";

export interface MemoGroup {
  /** 그룹 키(접기 기억용): 선택지 id, 체크박스는 "true"·"false", 값 없음은 "" */
  key: string;
  /** 선택지 그룹이면 그 선택지(색 칩으로 보인다) */
  option?: MemoSelectOption;
  label: string;
  memos: MemoSummary[];
}

/** 이 그룹에 바로 넣을 새 메모의 속성 값. 값 없음·체크 안 함 그룹은 빈 값 */
export function groupMemoValues(
  property: MemoProperty,
  key: string,
): MemoValues {
  const id = String(property.id);
  if (property.type === "checkbox") return key === "true" ? { [id]: true } : {};
  if (!key) return {};
  return { [id]: property.type === "multiSelect" ? [key] : key };
}

/**
 * 메모를 그룹 `from`에서 `to`로 옮긴 뒤의 속성 값(목록에서 끌어 놓기).
 * 다중 선택은 `from` 선택지만 빼고 `to`를 더한다(다른 선택지는 그대로). `to`가 값 없음이면 비운다.
 */
export function moveToGroup(
  values: MemoValues,
  property: MemoProperty,
  from: string,
  to: string,
): MemoValues {
  const id = String(property.id);
  const next: MemoValues = { ...values };
  if (property.type === "multiSelect" && to) {
    const v = values[id];
    const ids = (Array.isArray(v) ? v : []).filter((x) => x !== from);
    next[id] = ids.includes(to) ? ids : [...ids, to];
    return next;
  }
  delete next[id];
  return { ...next, ...groupMemoValues(property, to) };
}

/**
 * 속성 값으로 묶는다. 선택지 순서대로, 값 없는 메모는 맨 뒤 "… 없음". 빈 그룹은 뺀다.
 * 다중 선택은 고른 선택지마다 그 그룹에 들어간다(한 메모가 여러 그룹에). 그룹 안 순서는 받은 순서 그대로.
 */
export function groupMemos(
  memos: MemoSummary[],
  property: MemoProperty,
): MemoGroup[] {
  const id = String(property.id);
  if (property.type === "checkbox") {
    const on = memos.filter((m) => m.values[id] === true);
    const off = memos.filter((m) => m.values[id] !== true);
    return [
      { key: "true", label: "체크함", memos: on },
      { key: "false", label: "체크 안 함", memos: off },
    ].filter((g) => g.memos.length);
  }
  const groups: MemoGroup[] = property.options.map((o) => ({
    key: o.id,
    option: o,
    label: o.name,
    memos: [],
  }));
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const none: MemoGroup = {
    key: "",
    label: `${property.name} 없음`,
    memos: [],
  };
  for (const m of memos) {
    const v = m.values[id];
    const ids = (Array.isArray(v) ? v : typeof v === "string" ? [v] : [])
      .map((x) => byKey.get(x))
      .filter((g): g is MemoGroup => g !== undefined);
    if (!ids.length) none.memos.push(m);
    for (const g of new Set(ids)) g.memos.push(m);
  }
  return [...groups, none].filter((g) => g.memos.length);
}
