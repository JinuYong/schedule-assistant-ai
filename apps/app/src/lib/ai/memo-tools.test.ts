import { describe, expect, it } from "vitest";
import { extractMemoText } from "@cali/shared";
import { createMockMemoApi } from "@/lib/dev-mock";
import type { ToolImpl } from "./agent";
import {
  createMemoTools,
  memoBackendFrom,
  memoValueLabels,
  textToBlocks,
} from "./memo-tools";

function setup() {
  const api = createMockMemoApi();
  const backend = memoBackendFrom(api, () => "test");
  const tools = createMemoTools({ backend });
  const t = (name: string) =>
    tools.find((x) => x.spec.name === name) as ToolImpl;
  return { backend, t };
}

type Found = {
  memos: { id: string; title: string; properties?: Record<string, unknown> }[];
};

describe("메모 도구", () => {
  it("search_memos: m 머리글자 id, 속성은 이름으로", async () => {
    const { t } = setup();
    const r = (await t("search_memos").run({ query: "계란" })) as Found;
    expect(r.memos).toHaveLength(1);
    expect(r.memos[0]).toMatchObject({
      id: "m2",
      title: "장보기",
      properties: { 분류: "생활", 끝남: true },
    });
    const all = (await t("search_memos").run({})) as Found;
    expect(all.memos.find((m) => m.id === "m4")?.title).toBe("(제목 없음)");
  });

  it("read_memo: 본문 평문 + 속성", async () => {
    const { t } = setup();
    const r = (await t("read_memo").run({ id: "m1" })) as {
      text: string;
      properties: object;
    };
    expect(r.text).toBe(
      "논의\n분기 보고서 초안은 금요일까지 공유\n발표 자료 정리\n회의실 예약",
    );
    expect(r.properties).toMatchObject({ 분류: "업무", 태그: "급함" });
    await expect(t("read_memo").run({ id: "회의록" })).rejects.toThrow(
      "모르는 메모 id",
    );
  });

  it("create_memo·append_memo: 평문을 블록으로, 덧붙이면 원래 내용 유지", async () => {
    const { t, backend } = setup();
    const r = (await t("create_memo").run({
      title: "여행 준비",
      text: "- 여권\n[ ] 환전",
    })) as {
      id: string;
    };
    expect(t("create_memo").describe?.({}, { title: "여행 준비" })).toBe(
      "메모 추가 · 여행 준비",
    );
    await t("append_memo").run({ id: r.id, text: "숙소 예약 확인" });
    const memo = await backend.get(Number(r.id.slice(1)));
    expect((memo.content as { type: string }[]).map((b) => b.type)).toEqual([
      "bulletListItem",
      "checkListItem",
      "paragraph",
    ]);
    expect(extractMemoText(memo.content)).toBe("여권\n환전\n숙소 예약 확인");
    await expect(
      t("append_memo").run({ id: r.id, text: "  \n" }),
    ).rejects.toThrow("덧붙일 내용");
  });

  it("delete_memo: 확인 문장 → 삭제", async () => {
    const { t, backend } = setup();
    expect(await t("delete_memo").confirm?.({ id: "m3" })).toBe(
      "‘앱 아이디어’ 메모를 삭제할까요?",
    );
    await t("delete_memo").run({ id: "m3" });
    await expect(backend.get(3)).rejects.toThrow();
  });

  it("textToBlocks: 줄 종류", () => {
    const b = textToBlocks("# 제목\n\n1. 하나\n- [x] 끝남\n• 점\n그냥 글") as {
      type: string;
      props: Record<string, unknown>;
    }[];
    expect(b.map((x) => [x.type, x.props])).toEqual([
      ["heading", { level: 1 }],
      ["numberedListItem", {}],
      ["checkListItem", { checked: true }],
      ["bulletListItem", {}],
      ["paragraph", {}],
    ]);
  });

  it("memoValueLabels: 지운 선택지는 빠진다", () => {
    const props = [
      {
        id: 1,
        name: "태그",
        type: "multiSelect" as const,
        options: [{ id: "a", name: "가", color: "red" as const }],
      },
    ];
    expect(memoValueLabels(props, { 1: ["a", "gone"] })).toEqual({
      태그: "가",
    });
  });
});
