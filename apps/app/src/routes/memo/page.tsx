import { useEffect, useMemo, useState } from "react";
import type { MemoValues } from "@cali/shared";
import { IconPlus, IconSearch } from "@/components/icons";
import {
  DEFAULT_SORT,
  canGroupBy,
  groupMemoValues,
  groupMemos,
  moveToGroup,
  queryMemos,
  type MemoFilter,
  type MemoSort,
} from "@/lib/memo-query";
import { useResizableWidth } from "@/hooks/use-resizable-width";
import { useMemosStore } from "@/store/memos";
import FilterBar from "./components/filter-bar";
import MemoEditor from "./components/memo-editor";
import MemoList, { MemoGroups } from "./components/memo-list";
import { hasOptions } from "./memo-labels";
import styles from "./page.module.css";

const SEARCH_DELAY_MS = 250;
const VIEW_KEY = "memo.view";

interface MemoView {
  filters: MemoFilter[];
  sort: MemoSort;
  /** 목록에 보일 속성 id. 한 번도 안 골랐으면 없음 → 선택·다중 선택 속성 */
  shown?: number[];
  /** 그룹 기준 속성 id */
  groupBy?: number;
  /** 접어 둔 그룹("속성id:그룹키") */
  collapsed?: string[];
}

/** 필터·정렬·목록 보기는 이 기기에만 기억한다(사람마다 보는 방식이라 서버에 안 둔다) */
function loadView(): MemoView {
  try {
    const saved = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null");
    if (saved && Array.isArray(saved.filters) && saved.sort)
      return {
        filters: saved.filters,
        sort: saved.sort,
        shown: Array.isArray(saved.shown)
          ? saved.shown.filter((id: unknown) => typeof id === "number")
          : undefined,
        groupBy: typeof saved.groupBy === "number" ? saved.groupBy : undefined,
        collapsed: Array.isArray(saved.collapsed)
          ? saved.collapsed.filter((k: unknown) => typeof k === "string")
          : undefined,
      };
  } catch {
    // 저장된 값이 없거나 깨졌으면 기본값
  }
  return { filters: [], sort: DEFAULT_SORT };
}

export default function MemoPage() {
  const properties = useMemosStore((s) => s.properties);
  const memos = useMemosStore((s) => s.memos);
  const isLoading = useMemosStore((s) => s.isLoading);
  const error = useMemosStore((s) => s.error);
  const matchIds = useMemosStore((s) => s.matchIds);
  const selectedId = useMemosStore((s) => s.selectedId);
  const current = useMemosStore((s) => s.current);
  const saveState = useMemosStore((s) => s.saveState);
  const revision = useMemosStore((s) => s.revision);
  const {
    fetchMemos,
    search,
    select,
    createMemo,
    editCurrent,
    flush,
    deleteMemo,
  } = useMemosStore.getState();

  const [query, setQuery] = useState(() => useMemosStore.getState().query);
  const [view, setView] = useState(loadView);
  // 목록 패널: 오른쪽 가장자리를 끌어 넓이 조절(두 번 누르면 기본 넓이)
  const { width: listWidth, handleProps: listHandleProps } = useResizableWidth({
    storageKey: "memo.listWidth",
    initial: 320,
    min: 240,
    max: 560,
    edge: "end",
  });
  // 필터를 건 뒤에 만들거나 고친 메모는 조건에 안 맞게 돼도 목록에 남긴다(고치는 사이 사라지지 않게).
  // 그냥 열어 둔 메모는 남기지 않는다 — 조건을 바꾸거나 다른 메모를 열면 풀린다.
  const [stickyId, setStickyId] = useState<number | null>(null);

  useEffect(() => {
    void fetchMemos();
    // 화면을 떠나거나 창을 닫을 때 기다리는 저장을 보낸다
    const onUnload = () => void flush();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      void flush();
    };
  }, [fetchMemos, flush]);

  useEffect(() => {
    const t = setTimeout(() => void search(query), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [query, search]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify(view));
    } catch {
      // 저장 못 해도 이번 화면에선 그대로 쓴다
    }
  }, [view]);

  const visible = useMemo(() => {
    const matched = matchIds
      ? memos.filter((m) => matchIds.includes(m.id))
      : memos;
    return queryMemos(matched, properties, view.filters, view.sort, stickyId);
  }, [memos, matchIds, properties, view, stickyId]);

  const newMemo = async (values?: MemoValues) => {
    const before = useMemosStore.getState().selectedId;
    await createMemo(values);
    const after = useMemosStore.getState().selectedId;
    if (after !== null && after !== before) setStickyId(after);
  };

  const shownIds =
    view.shown ?? properties.filter((p) => hasOptions(p.type)).map((p) => p.id);
  // 그룹 기준 속성(지웠거나 나눌 수 없는 종류면 그룹 없음)
  const groupProperty = properties.find(
    (p) => p.id === view.groupBy && canGroupBy(p),
  );
  // 그룹 머리에 이미 보이는 값은 항목에서 뺀다(다중 선택은 다른 값도 있어 남긴다)
  const shownProperties = properties.filter(
    (p) =>
      shownIds.includes(p.id) &&
      !(p.id === groupProperty?.id && p.type !== "multiSelect"),
  );
  const groups = useMemo(
    () => (groupProperty ? groupMemos(visible, groupProperty) : null),
    [visible, groupProperty],
  );
  const collapsedKeys = (view.collapsed ?? [])
    .filter((k) => k.startsWith(`${groupProperty?.id}:`))
    .map((k) => k.slice(k.indexOf(":") + 1));
  const toggleGroup = (key: string) => {
    const full = `${groupProperty?.id}:${key}`;
    setView((v) => {
      const c = v.collapsed ?? [];
      return {
        ...v,
        collapsed: c.includes(full)
          ? c.filter((k) => k !== full)
          : [...c, full],
      };
    });
  };
  /** 그룹 머리의 +: 그 그룹 값을 넣은 새 메모. 접어 둔 그룹이면 펼쳐서 보이게 */
  const addToGroup = (key: string) => {
    if (!groupProperty) return;
    if (collapsedKeys.includes(key)) toggleGroup(key);
    void newMemo(groupMemoValues(groupProperty, key));
  };
  /** 메모를 다른 그룹으로 끌어 놓음: 그 그룹 값으로 바꾼다. 접힌 그룹에 놓으면 펼친다 */
  const moveMemo = (memoId: number, from: string, to: string) => {
    if (!groupProperty) return;
    if (collapsedKeys.includes(to)) toggleGroup(to);
    // 거르기 조건에서 벗어나도 옮긴 메모는 목록에 남긴다(어디로 갔는지 보이게)
    setStickyId(memoId);
    void useMemosStore
      .getState()
      .updateMemoValues(memoId, (values) =>
        moveToGroup(values, groupProperty, from, to),
      );
  };
  const onSelect = (id: number) => {
    if (id !== stickyId) setStickyId(null);
    void select(id);
  };

  const narrowed = matchIds !== null || view.filters.length > 0;

  return (
    <div className={styles.page}>
      <aside className={styles.listPane} style={{ width: listWidth }}>
        <div className={styles.listHeader}>
          <h1 className={styles.heading}>메모</h1>
          {isLoading && <span className={styles.loadingDot} />}
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => void newMemo()}
          >
            <IconPlus /> 새 메모
          </button>
        </div>

        <FilterBar
          search={
            <label className={styles.search}>
              <IconSearch />
              <input
                type="search"
                value={query}
                placeholder="제목·본문 검색"
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          }
          properties={properties}
          filters={view.filters}
          sort={view.sort}
          onFiltersChange={(filters) => {
            setStickyId(null);
            setView((v) => ({ ...v, filters }));
          }}
          onSortChange={(sort) => setView((v) => ({ ...v, sort }))}
          shownIds={shownIds}
          onShownChange={(shown) => setView((v) => ({ ...v, shown }))}
          groupBy={groupProperty?.id ?? null}
          onGroupByChange={(id) =>
            setView((v) => ({ ...v, groupBy: id ?? undefined }))
          }
        />

        {error && <p className={styles.error}>{error}</p>}
        {narrowed && (
          <p className={styles.count}>
            {visible.length} / {memos.length}개
          </p>
        )}
        {visible.length > 0 ? (
          groups ? (
            <MemoGroups
              groups={groups}
              collapsed={collapsedKeys}
              onToggle={toggleGroup}
              onAdd={addToGroup}
              onMove={moveMemo}
              properties={shownProperties}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          ) : (
            <MemoList
              memos={visible}
              properties={shownProperties}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          )
        ) : (
          !isLoading &&
          !error && (
            <p className={styles.empty}>
              {narrowed ? "맞는 메모가 없습니다." : "메모가 없습니다."}
            </p>
          )
        )}
      </aside>
      <div
        className={styles.resizer}
        role="separator"
        aria-orientation="vertical"
        aria-valuenow={listWidth}
        title="끌어서 목록 넓이 조절 · 두 번 누르면 기본 넓이"
        {...listHandleProps}
      />

      <section className={styles.editorPane}>
        {current ? (
          <MemoEditor
            key={`${current.id}:${revision}`}
            memo={current}
            properties={properties}
            saveState={saveState}
            onEdit={(patch) => {
              setStickyId(current.id);
              editCurrent(patch);
            }}
            onDelete={() => void deleteMemo(current.id)}
          />
        ) : (
          <div className={styles.placeholder}>
            {selectedId !== null ? (
              <span className={styles.loadingDot} />
            ) : (
              <>
                <p>메모를 고르거나 새로 만드세요.</p>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => void newMemo()}
                >
                  <IconPlus /> 새 메모
                </button>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
