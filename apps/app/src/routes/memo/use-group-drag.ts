// 그룹으로 묶은 메모 목록에서 메모를 끌어 다른 그룹에 놓기.
// 일정 칩 끌기(schedule/hooks/use-event-drag.ts)처럼 HTML5 DnD 대신 문서 포인터 이벤트로 한다
// — Tauri 창의 파일 끌어 놓기 처리와 부딪히지 않고, 끄는 모양(고스트)도 직접 그린다.
// 조금(5px) 움직이거나 잠깐(0.5초) 누르고 있으면 메모를 띄워 끌기로 보고,
// 그 전에 떼면 그냥 클릭(메모 열기)이다. 띄운 뒤 제자리에서 떼면 아무 일도 없다.

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { MemoSummary } from "@cali/shared";
import { lockCursor } from "@/lib/cursor-lock";

const THRESHOLD = 5;
/** 이만큼 누르고 있으면 움직이지 않아도 띄운다 */
const HOLD_MS = 500;
/** 목록 위·아래 가장자리 이 안에 있으면 그쪽으로 저절로 스크롤 */
const EDGE = 48;
const SCROLL_STEP = 10;

export interface GroupDrag {
  memo: MemoSummary;
  /** 끌기 시작한 그룹 키 */
  from: string;
  /** 지금 포인터가 올라간 그룹 키(그룹 밖이면 null) */
  over: string | null;
  x: number;
  y: number;
}

/** 그룹 칸(section)에 `data-group-key`를 달아 두면 그걸로 놓을 곳을 찾는다 */
export function useGroupDrag(
  onDrop: (memoId: number, from: string, to: string) => void,
) {
  const [drag, setDrag] = useState<GroupDrag | null>(null);
  const onDropRef = useRef(onDrop);
  const cleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    onDropRef.current = onDrop;
  });
  // 끄는 중에 화면을 떠나면 리스너를 걷는다
  useEffect(() => () => cleanupRef.current?.(), []);

  const start = (memo: MemoSummary, from: string, e: PointerEvent) => {
    if (e.button !== 0) return;
    cleanupRef.current?.();
    const sx = e.clientX;
    const sy = e.clientY;
    // 저절로 스크롤할 목록 칸(가장 가까운 스크롤 영역)
    const scroller = (e.currentTarget as Element).closest("aside");
    let active = false;
    let over: string | null = null;
    let lastX = sx;
    let lastY = sy;
    let frame = 0;

    const groupAt = (x: number, y: number) => {
      const el = document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>("[data-group-key]");
      return el ? (el.dataset.groupKey ?? null) : null;
    };

    const autoScroll = () => {
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (lastY < r.top + EDGE) scroller.scrollTop -= SCROLL_STEP;
        else if (lastY > r.bottom - EDGE) scroller.scrollTop += SCROLL_STEP;
      }
      frame = requestAnimationFrame(autoScroll);
    };

    /** 메모를 띄운다(끌기 시작): 고스트·커서·저절로 스크롤 */
    const lift = () => {
      if (active) return;
      active = true;
      clearTimeout(hold);
      lockCursor("grabbing");
      document.body.style.userSelect = "none";
      frame = requestAnimationFrame(autoScroll);
      update();
    };
    const update = () => {
      over = groupAt(lastX, lastY);
      setDrag({ memo, from, over, x: lastX, y: lastY });
    };
    const hold = setTimeout(lift, HOLD_MS);

    const move = (ev: globalThis.PointerEvent) => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (active) update();
      else if (Math.hypot(lastX - sx, lastY - sy) >= THRESHOLD) lift();
    };

    const finish = (drop: boolean) => {
      cleanup();
      if (!active) return;
      // 끌고 나서 따라오는 click(메모 열기)은 삼킨다
      const swallow = (c: MouseEvent) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      setDrag(null);
      if (drop && over !== null && over !== from)
        onDropRef.current(memo.id, from, over);
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };

    function cleanup() {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("keydown", key, true);
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      lockCursor(null);
      document.body.style.userSelect = "";
      cleanupRef.current = null;
    }

    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("keydown", key, true);
    cleanupRef.current = () => {
      cleanup();
      setDrag(null);
    };
  };

  return { drag, start };
}
