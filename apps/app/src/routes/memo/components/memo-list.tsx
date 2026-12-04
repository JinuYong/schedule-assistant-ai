import type { MemoProperty, MemoSummary } from "@cali/shared";
import { IconChevron, IconPlus } from "@/components/icons";
import type { MemoGroup } from "@/lib/memo-query";
import { optionClass } from "../memo-labels";
import styles from "../page.module.css";
import PropertySummary from "./property-summary";

function shortDate(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("ko-KR", {
        month: "short",
        day: "numeric",
        ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
      });
}

export default function MemoList({
  memos,
  properties,
  selectedId,
  onSelect,
}: {
  memos: MemoSummary[];
  /** 목록에 보일 속성(보기 설정에서 고른 것) */
  properties: MemoProperty[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  return (
    <ul className={styles.list}>
      {memos.map((m) => {
        return (
          <li key={m.id}>
            <button
              type="button"
              className={`${styles.item}${m.id === selectedId ? ` ${styles.itemActive}` : ""}`}
              onClick={() => onSelect(m.id)}
            >
              <span className={styles.itemHead}>
                <span
                  className={`${styles.itemTitle}${m.title ? "" : ` ${styles.untitled}`}`}
                >
                  {m.title || "제목 없음"}
                </span>
                <span className={styles.itemDate}>
                  {shortDate(m.updatedAt)}
                </span>
              </span>
              <PropertySummary
                properties={properties}
                values={m.values}
                className={styles.itemProps}
              />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** 그룹으로 나눈 목록: 그룹 머리(화살표 · 선택지 칩 · 개수, 누르면 접기 · 오른쪽 +) + 그 그룹의 메모 카드 */
export function MemoGroups({
  groups,
  collapsed,
  onToggle,
  onAdd,
  ...list
}: {
  groups: MemoGroup[];
  /** 접어 둔 그룹 키 */
  collapsed: string[];
  onToggle: (key: string) => void;
  /** 이 그룹 값으로 새 메모 */
  onAdd: (key: string) => void;
  properties: MemoProperty[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  return (
    <div className={styles.groups}>
      {groups.map((g) => {
        const open = !collapsed.includes(g.key);
        return (
          <section key={g.key} className={styles.group}>
            <div className={styles.groupHead}>
              <button
                type="button"
                className={styles.groupToggle}
                aria-expanded={open}
                title={open ? "접기" : "펼치기"}
                onClick={() => onToggle(g.key)}
              >
                {/* 펼침 ▾ · 접힘 ▸ (CSS가 돌린다) */}
                <IconChevron open={false} />
                {g.option ? (
                  <span className={optionClass(g.option.color)}>
                    {g.option.name}
                  </span>
                ) : (
                  <span
                    className={`${styles.groupLabel}${g.key === "" ? ` ${styles.groupLabelEmpty}` : ""}`}
                  >
                    {g.label}
                  </span>
                )}
                <span className={styles.groupCount}>{g.memos.length}</span>
              </button>
              <button
                type="button"
                className={styles.groupAdd}
                title={`‘${g.label}’에 새 메모`}
                aria-label={`${g.label}에 새 메모`}
                onClick={() => onAdd(g.key)}
              >
                <IconPlus size={11} />
              </button>
            </div>
            {open && <MemoList memos={g.memos} {...list} />}
          </section>
        );
      })}
    </div>
  );
}
