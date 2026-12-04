// 목록 위 도구줄: 검색창 옆 필터·정렬·그룹·보기 버튼(누르면 팝오버) + 걸어 둔 조건 칩.
// 목록 칸이 좁으면 버튼 넷을 "…" 하나로 접는다(검색창이 너무 작아지지 않게).

import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { MemoProperty } from "@cali/shared";
import {
  IconCheck,
  IconChevron,
  IconEye,
  IconFilter,
  IconGroup,
  IconMore,
  IconSort,
  IconTrash,
} from "@/components/icons";
import {
  DEFAULT_SORT,
  canGroupBy,
  FILTER_OPS,
  filterNeedsValue,
  filterOpLabel,
  filterOptionIds,
  type MemoFilter,
  type MemoSort,
  type SortKey,
} from "@/lib/memo-query";
import { cleanNumberInput } from "@/lib/number-input";
import { optionClass } from "../memo-labels";
import Popover, {
  MenuDivider,
  MenuInput,
  MenuItem,
  MenuLabel,
  usePopover,
} from "./popover";
import PropertyTypeIcon from "./property-type-icon";
import styles from "./filter-bar.module.css";

const BUILT_IN_SORTS: { key: SortKey; label: string }[] = [
  { key: "updatedAt", label: "수정한 날" },
  { key: "createdAt", label: "만든 날" },
  { key: "title", label: "제목" },
];

/** 도구줄이 이보다 좁으면 버튼을 "…" 하나로 접는다(검색창이 180px 안팎은 남게) */
const COMPACT_BELOW = 320;

/** 요소 넓이가 기준보다 좁은지. 그리기 전에 재서 깜빡이지 않게 */
function useNarrow(ref: RefObject<HTMLElement | null>, below: number) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setNarrow(el.offsetWidth < below);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, below]);
  return narrow;
}

const defaultFilter = (p: MemoProperty): MemoFilter => ({
  propertyId: p.id,
  op: FILTER_OPS[p.type][0]!,
  value: p.type === "checkbox" ? "true" : undefined,
});

/** 칩에 보일 조건 요약. 값을 아직 안 골랐으면 속성 이름만 */
function summary(p: MemoProperty, f: MemoFilter): string | null {
  if (!filterNeedsValue(f.op)) return filterOpLabel(p.type, f.op);
  if (p.type === "select" || p.type === "multiSelect") {
    const names = filterOptionIds(f).flatMap(
      (id) => p.options.find((o) => o.id === id)?.name ?? [],
    );
    if (names.length < 2) return names[0] ?? null;
    const all = p.type === "multiSelect" && f.op === "containsAll";
    return `${names.join(", ")} ${all ? "모두" : "중 하나"}`;
  }
  if (!f.value) return null;
  switch (p.type) {
    case "checkbox":
      return f.value === "true" ? "체크" : "체크 해제";
    case "number":
      return f.op === "gt"
        ? `> ${f.value}`
        : f.op === "lt"
          ? `< ${f.value}`
          : f.value;
    case "date":
      return f.op === "is"
        ? f.value
        : `${f.value} ${filterOpLabel(p.type, f.op)}`;
    default:
      return f.value;
  }
}

function sortName(sort: MemoSort, properties: MemoProperty[]) {
  return (
    BUILT_IN_SORTS.find((s) => s.key === sort.key)?.label ??
    properties.find((p) => p.id === sort.key)?.name ??
    "수정한 날"
  );
}

function sortLabel(sort: MemoSort, properties: MemoProperty[]) {
  return `${sortName(sort, properties)} ${sort.dir === "asc" ? "오름차순" : "내림차순"}`;
}

export default function FilterBar({
  search,
  properties,
  filters,
  sort,
  onFiltersChange,
  onSortChange,
  shownIds,
  onShownChange,
  groupBy,
  onGroupByChange,
}: {
  /** 검색창(도구줄 왼쪽) */
  search: ReactNode;
  properties: MemoProperty[];
  filters: MemoFilter[];
  sort: MemoSort;
  onFiltersChange: (filters: MemoFilter[]) => void;
  onSortChange: (sort: MemoSort) => void;
  /** 목록에 보일 속성 */
  shownIds: number[];
  onShownChange: (ids: number[]) => void;
  /** 그룹 기준 속성(없으면 그룹 없음) */
  groupBy: number | null;
  onGroupByChange: (id: number | null) => void;
}) {
  const byId = new Map(properties.map((p) => [p.id, p]));
  // 지운 속성의 조건은 보이지 않게
  const visible = filters.filter((f) => byId.has(f.propertyId));
  // 방금 추가한 조건은 칩의 창을 바로 연다
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [addMenuRef, addMenu] = usePopover();
  const [sortMenuRef, sortMenu] = usePopover();
  const [viewMenuRef, viewMenu] = usePopover();
  const [groupMenuRef, groupMenu] = usePopover();
  const [moreMenuRef, moreMenu] = usePopover();
  const rowRef = useRef<HTMLDivElement>(null);
  const compact = useNarrow(rowRef, COMPACT_BELOW);
  // 접었으면 각 메뉴를 "…" 버튼 아래에 띄운다(anchor)
  const menus = [addMenu, sortMenu, groupMenu, viewMenu];
  const subMenuOpen = menus.some((m) => m.open);
  const groupable = properties.filter(canGroupBy);
  const groupProperty = groupable.find((p) => p.id === groupBy);
  const sorted = sort.key !== DEFAULT_SORT.key || sort.dir !== DEFAULT_SORT.dir;
  /** "…" 메뉴에서 고른 메뉴를 그 자리에 연다 */
  const openFromMore = (menu: { toggle: () => void }) => () => {
    moreMenu.close();
    menu.toggle();
  };

  return (
    <div className={styles.bar}>
      <div ref={rowRef} className={styles.row}>
        {search}
        {compact ? (
          <button
            ref={moreMenuRef}
            type="button"
            className={`${styles.toolBtn}${visible.length || sorted || groupProperty || moreMenu.open || subMenuOpen ? ` ${styles.toolBtnOn}` : ""}`}
            title="필터·정렬·그룹·보기"
            onClick={() => {
              // 고른 메뉴가 떠 있으면 닫기만(버튼은 바깥 클릭으로 안 쳐서 직접 닫는다)
              if (subMenuOpen) menus.forEach((m) => m.close());
              else moreMenu.toggle();
            }}
          >
            <IconMore vertical />
          </button>
        ) : (
          <>
            <button
              ref={addMenuRef}
              type="button"
              className={`${styles.toolBtn}${visible.length || addMenu.open ? ` ${styles.toolBtnOn}` : ""}`}
              title="필터"
              onClick={addMenu.toggle}
            >
              <IconFilter />
            </button>
            <button
              ref={sortMenuRef}
              type="button"
              className={`${styles.toolBtn}${sorted || sortMenu.open ? ` ${styles.toolBtnOn}` : ""}`}
              title={`정렬: ${sortLabel(sort, properties)}`}
              onClick={sortMenu.toggle}
            >
              <IconSort />
            </button>
            <button
              ref={groupMenuRef}
              type="button"
              className={`${styles.toolBtn}${groupProperty || groupMenu.open ? ` ${styles.toolBtnOn}` : ""}`}
              title={groupProperty ? `그룹: ${groupProperty.name}` : "그룹"}
              onClick={groupMenu.toggle}
            >
              <IconGroup />
            </button>
            <button
              ref={viewMenuRef}
              type="button"
              className={`${styles.toolBtn}${viewMenu.open ? ` ${styles.toolBtnOn}` : ""}`}
              title="목록에 보일 속성"
              onClick={viewMenu.toggle}
            >
              <IconEye />
            </button>
          </>
        )}
      </div>

      {moreMenu.open && (
        <Popover
          anchor={moreMenuRef}
          onClose={moreMenu.close}
          align="end"
          width={240}
        >
          {/* 걸려 있는 항목만 아이콘을 테마색으로, 오른쪽에 값(접힌 버튼이 칠해진 이유) */}
          <MenuItem
            icon={
              <MoreIcon
                on={visible.length > 0}
                icon={<IconFilter size={14} />}
              />
            }
            trailing={
              visible.length ? (
                <MoreValue>{visible.length}개</MoreValue>
              ) : undefined
            }
            onClick={openFromMore(addMenu)}
          >
            필터
          </MenuItem>
          <MenuItem
            icon={<MoreIcon on={sorted} icon={<IconSort size={14} />} />}
            trailing={
              sorted ? (
                <MoreValue>
                  {sortName(sort, properties)} {sort.dir === "asc" ? "↑" : "↓"}
                </MoreValue>
              ) : undefined
            }
            onClick={openFromMore(sortMenu)}
          >
            정렬
          </MenuItem>
          <MenuItem
            icon={
              <MoreIcon on={!!groupProperty} icon={<IconGroup size={14} />} />
            }
            trailing={
              groupProperty ? (
                <MoreValue>{groupProperty.name}</MoreValue>
              ) : undefined
            }
            onClick={openFromMore(groupMenu)}
          >
            그룹
          </MenuItem>
          <MenuItem
            icon={<IconEye size={14} />}
            onClick={openFromMore(viewMenu)}
          >
            목록에 보일 속성
          </MenuItem>
        </Popover>
      )}

      {groupMenu.open && (
        <Popover
          anchor={compact ? moreMenuRef : groupMenuRef}
          onClose={groupMenu.close}
          align="end"
          width={220}
        >
          <MenuLabel>그룹 기준</MenuLabel>
          <MenuItem
            trailing={!groupProperty ? <IconCheck /> : undefined}
            onClick={() => {
              groupMenu.close();
              onGroupByChange(null);
            }}
          >
            그룹 없음
          </MenuItem>
          {groupable.length ? (
            groupable.map((p) => (
              <MenuItem
                key={p.id}
                icon={<PropertyTypeIcon type={p.type} />}
                trailing={
                  groupProperty?.id === p.id ? <IconCheck /> : undefined
                }
                onClick={() => {
                  groupMenu.close();
                  onGroupByChange(p.id);
                }}
              >
                {p.name}
              </MenuItem>
            ))
          ) : (
            <p className={styles.hint}>
              선택·다중 선택·체크박스 속성이 있어야 나눌 수 있어요.
            </p>
          )}
        </Popover>
      )}

      {viewMenu.open && (
        <Popover
          anchor={compact ? moreMenuRef : viewMenuRef}
          onClose={viewMenu.close}
          align="end"
          width={220}
        >
          <MenuLabel>목록에 보일 속성</MenuLabel>
          {properties.length ? (
            properties.map((p) => {
              const on = shownIds.includes(p.id);
              // 그룹 기준 속성은 그룹 제목에 보여서 메모에선 뺀다(page.tsx shownProperties).
              // 다중 선택은 다른 값도 있어 그대로 보이니 고를 수 있다
              const byGroup =
                p.id === groupProperty?.id && p.type !== "multiSelect";
              return (
                <MenuItem
                  key={p.id}
                  icon={<PropertyTypeIcon type={p.type} />}
                  disabled={byGroup}
                  title={
                    byGroup ? "그룹 제목에 보여서 메모에선 빠져요" : undefined
                  }
                  trailing={
                    byGroup ? (
                      <span className={styles.groupTag}>그룹 속성</span>
                    ) : (
                      <span
                        className={styles.switch}
                        aria-checked={on}
                        role="switch"
                      />
                    )
                  }
                  onClick={() =>
                    onShownChange(
                      on
                        ? shownIds.filter((id) => id !== p.id)
                        : [...shownIds, p.id],
                    )
                  }
                >
                  {p.name}
                </MenuItem>
              );
            })
          ) : (
            <p className={styles.hint}>속성이 없어요.</p>
          )}
        </Popover>
      )}

      {addMenu.open && (
        <Popover
          anchor={compact ? moreMenuRef : addMenuRef}
          onClose={addMenu.close}
          align="end"
        >
          <MenuLabel>필터할 속성</MenuLabel>
          {properties.length ? (
            properties.map((p) => (
              <MenuItem
                key={p.id}
                icon={<PropertyTypeIcon type={p.type} />}
                onClick={() => {
                  addMenu.close();
                  onFiltersChange([...visible, defaultFilter(p)]);
                  setOpenIndex(visible.length);
                }}
              >
                {p.name}
              </MenuItem>
            ))
          ) : (
            <p className={styles.hint}>
              속성이 없어요. 메모를 열고 “속성 추가”로 만들어 보세요.
            </p>
          )}
        </Popover>
      )}

      {sortMenu.open && (
        <Popover
          anchor={compact ? moreMenuRef : sortMenuRef}
          onClose={sortMenu.close}
          align="end"
          width={220}
        >
          <MenuLabel>정렬 기준</MenuLabel>
          {BUILT_IN_SORTS.map((s) => (
            <MenuItem
              key={String(s.key)}
              trailing={sort.key === s.key ? <IconCheck /> : undefined}
              onClick={() => onSortChange({ ...sort, key: s.key })}
            >
              {s.label}
            </MenuItem>
          ))}
          {properties.some((p) => p.type !== "url") && <MenuDivider />}
          {properties
            .filter((p) => p.type !== "url")
            .map((p) => (
              <MenuItem
                key={p.id}
                icon={<PropertyTypeIcon type={p.type} />}
                trailing={sort.key === p.id ? <IconCheck /> : undefined}
                onClick={() => onSortChange({ ...sort, key: p.id })}
              >
                {p.name}
              </MenuItem>
            ))}
          <MenuDivider />
          <div className={styles.segmented}>
            {(["asc", "desc"] as const).map((dir) => (
              <button
                key={dir}
                type="button"
                aria-pressed={sort.dir === dir}
                onClick={() => onSortChange({ ...sort, dir })}
              >
                {dir === "asc" ? "↑ 오름차순" : "↓ 내림차순"}
              </button>
            ))}
          </div>
        </Popover>
      )}

      {visible.length > 0 && (
        <div className={styles.chips}>
          {visible.map((f, i) => (
            <FilterChip
              key={i}
              property={byId.get(f.propertyId)!}
              filter={f}
              open={openIndex === i}
              onOpenChange={(open) => setOpenIndex(open ? i : null)}
              onChange={(next) =>
                onFiltersChange(visible.map((x, j) => (j === i ? next : x)))
              }
              onRemove={() => {
                setOpenIndex(null);
                onFiltersChange(visible.filter((_, j) => j !== i));
              }}
            />
          ))}
          <button
            type="button"
            className={styles.clearBtn}
            onClick={() => {
              setOpenIndex(null);
              onFiltersChange([]);
            }}
          >
            모두 지우기
          </button>
        </div>
      )}
    </div>
  );
}

/** "…" 메뉴 항목 아이콘. 걸려 있으면 테마색 */
function MoreIcon({ on, icon }: { on: boolean; icon: ReactNode }) {
  return <span className={on ? styles.moreIconOn : undefined}>{icon}</span>;
}

/** "…" 메뉴 항목 오른쪽 값. 기본값에서 바꿨을 때만 보인다(안 보이면 기본값) */
function MoreValue({ children }: { children: ReactNode }) {
  return (
    <span className={`${styles.moreValue} ${styles.moreOn}`}>{children}</span>
  );
}

function FilterChip({
  property,
  filter,
  open,
  onOpenChange,
  onChange,
  onRemove,
}: {
  property: MemoProperty;
  filter: MemoFilter;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (filter: MemoFilter) => void;
  onRemove: () => void;
}) {
  const chipRef = useRef<HTMLButtonElement>(null);
  const [opMenuRef, opMenu] = usePopover();
  const text = summary(property, filter);
  const ops = FILTER_OPS[property.type];

  return (
    <>
      <button
        ref={chipRef}
        type="button"
        className={`${styles.chip}${text ? ` ${styles.chipOn}` : ""}`}
        onClick={() => onOpenChange(!open)}
      >
        <PropertyTypeIcon type={property.type} size={12} />
        <span className={styles.chipText}>
          {property.name}
          {text && `: ${text}`}
        </span>
        <IconChevron open={open} />
      </button>

      {open && (
        <Popover
          anchor={chipRef}
          onClose={() => onOpenChange(false)}
          width={260}
        >
          <div className={styles.filterHead}>
            <span className={styles.filterName}>{property.name}</span>
            {ops.length > 1 && (
              <button
                ref={opMenuRef}
                type="button"
                className={styles.opBtn}
                onClick={opMenu.toggle}
              >
                {filterOpLabel(property.type, filter.op)}
                <IconChevron open={opMenu.open} />
              </button>
            )}
            <button
              type="button"
              className={styles.removeBtn}
              title="조건 지우기"
              onClick={onRemove}
            >
              <IconTrash />
            </button>
          </div>
          {opMenu.open && (
            <Popover anchor={opMenuRef} onClose={opMenu.close} width={160}>
              {ops.map((op) => (
                <MenuItem
                  key={op}
                  trailing={op === filter.op ? <IconCheck /> : undefined}
                  onClick={() => {
                    opMenu.close();
                    onChange({ ...filter, op });
                  }}
                >
                  {filterOpLabel(property.type, op)}
                </MenuItem>
              ))}
            </Popover>
          )}
          {filterNeedsValue(filter.op) && (
            <FilterValue
              property={property}
              filter={filter}
              onChange={onChange}
            />
          )}
        </Popover>
      )}
    </>
  );
}

/** 조건 값: 선택은 목록에서 여러 개, 체크박스는 체크/체크 해제, 나머지는 입력 */
function FilterValue({
  property,
  filter,
  onChange: onFilterChange,
}: {
  property: MemoProperty;
  filter: MemoFilter;
  onChange: (filter: MemoFilter) => void;
}) {
  const { op } = filter;
  const value = filter.value ?? "";
  const onChange = (value: string) => onFilterChange({ ...filter, value });
  const ids = filterOptionIds(filter);
  switch (property.type) {
    case "select":
    case "multiSelect":
      return property.options.length ? (
        <>
          {property.options.map((o) => (
            <MenuItem
              key={o.id}
              trailing={ids.includes(o.id) ? <IconCheck /> : undefined}
              onClick={() =>
                onFilterChange({
                  ...filter,
                  value: undefined,
                  values: ids.includes(o.id)
                    ? ids.filter((id) => id !== o.id)
                    : [...ids, o.id],
                })
              }
            >
              <span className={optionClass(o.color)}>{o.name}</span>
            </MenuItem>
          ))}
        </>
      ) : (
        <p className={styles.hint}>선택지가 없어요.</p>
      );
    case "checkbox":
      return (
        <>
          {(["true", "false"] as const).map((v) => (
            <MenuItem
              key={v}
              trailing={value === v ? <IconCheck /> : undefined}
              onClick={() => onChange(v)}
            >
              {v === "true" ? "체크" : "체크 해제"}
            </MenuItem>
          ))}
        </>
      );
    default:
      return (
        <div className={styles.valuePad}>
          <MenuInput
            autoFocus
            type={property.type === "date" ? "date" : "text"}
            inputMode={property.type === "number" ? "decimal" : undefined}
            value={value}
            placeholder={
              property.type === "number"
                ? op === "is"
                  ? "숫자"
                  : "기준 숫자"
                : "값 입력"
            }
            onChange={(e) =>
              onChange(
                property.type === "number"
                  ? cleanNumberInput(e.target.value)
                  : e.target.value,
              )
            }
          />
        </div>
      );
  }
}
