// 끌기·넓이 조절 동안 화면 전체 커서를 하나로 고정한다.
// body에만 커서를 주면 그 위의 버튼(`cursor: pointer`)이 이겨서, 버튼 위에선 손가락·틈에서만 움켜쥔 손이 된다.
// 규칙은 globals.css의 `html[data-cursor-lock]`.

/** `cursor`(예: "grabbing", "col-resize")로 고정, null이면 푼다 */
export function lockCursor(cursor: string | null) {
  const root = document.documentElement;
  if (cursor) {
    root.style.setProperty("--cursor-lock", cursor);
    root.dataset.cursorLock = "";
  } else {
    delete root.dataset.cursorLock;
    root.style.removeProperty("--cursor-lock");
  }
}
