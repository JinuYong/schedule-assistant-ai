// AI 메모 도구: 찾기·읽기·만들기·덧붙이기·삭제. 실제 호출은 백엔드(Cali 서버·더미·시험)에 맡긴다.
//
// id는 서버 id에 머리글자를 붙여(m5) 준다. 본문은 모델이 평문으로 읽고 쓰고,
// 앱이 BlockNote 블록과 바꾼다(읽기: shared extractMemoText, 쓰기: textToBlocks).

import {
  extractMemoText,
  normalizeMemoValues,
  type CreateMemoBody,
  type Memo,
  type MemoProperty,
  type MemosResponse,
  type MemoValues,
  type UpdateMemoBody,
} from "@cali/shared";
import type { ToolImpl } from "./agent";
import { kstDate } from "./calendar-time";

export interface MemoBackend {
  /** 속성 정의 + 메모 요약(최근에 고친 순). query가 있으면 제목·본문 검색 */
  search(query?: string): Promise<MemosResponse>;
  get(id: number): Promise<Memo>;
  create(body: CreateMemoBody): Promise<Memo>;
  update(id: number, body: UpdateMemoBody): Promise<Memo>;
  remove(id: number): Promise<void>;
}

/** 메모 API 모양(lib/api.ts·더미 createMockMemoApi) → 도구 백엔드 */
export function memoBackendFrom(
  api: {
    memos: (token: string, query?: string) => Promise<MemosResponse>;
    memo: (token: string, id: number) => Promise<{ memo: Memo }>;
    createMemo: (
      token: string,
      body: CreateMemoBody,
    ) => Promise<{ memo: Memo }>;
    updateMemo: (
      token: string,
      id: number,
      body: UpdateMemoBody,
    ) => Promise<{ memo: Memo }>;
    deleteMemo: (token: string, id: number) => Promise<void>;
  },
  token: () => string,
): MemoBackend {
  return {
    search: (q) => api.memos(token(), q),
    get: async (id) => (await api.memo(token(), id)).memo,
    create: async (body) => (await api.createMemo(token(), body)).memo,
    update: async (id, body) => (await api.updateMemo(token(), id, body)).memo,
    remove: (id) => api.deleteMemo(token(), id),
  };
}

/** 찾기 결과 수 */
const SEARCH_LIMIT = 30;
/** 읽기에서 돌려줄 본문 글자 수 — 긴 메모가 대화를 다 먹지 않게 */
const READ_MAX_CHARS = 6000;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

export const memoRef = (id: number) => `m${id}`;

function parseMemoRef(v: unknown): number {
  const m = /^m?(\d+)$/i.exec(str(v)?.trim() ?? "");
  if (!m)
    throw new Error(
      "모르는 메모 id다. search_memos로 먼저 찾아서 그 id를 써라",
    );
  return Number(m[1]);
}

const titleOf = (m: { title: string }) => m.title.trim() || "(제목 없음)";

/** 속성 값 → 이름으로 읽을 수 있게 {분류: "업무", 태그: "급함, 나중에"} */
export function memoValueLabels(
  properties: MemoProperty[],
  values: MemoValues,
): Record<string, string | number | boolean> {
  const clean = normalizeMemoValues(properties, values);
  const out: Record<string, string | number | boolean> = {};
  for (const p of properties) {
    const v = clean[String(p.id)];
    if (v === undefined) continue;
    const name = (id: string) => p.options.find((o) => o.id === id)?.name ?? id;
    out[p.name] = Array.isArray(v)
      ? v.map(name).join(", ")
      : p.type === "select" && typeof v === "string"
        ? name(v)
        : v;
  }
  return out;
}

const textNode = (text: string) => [{ type: "text", text, styles: {} }];

/**
 * 평문 → BlockNote 블록. 한 줄이 한 블록이고 빈 줄은 버린다.
 * "- "·"* "·"• " 글머리, "[ ] "·"[x] "(앞에 "- " 있어도) 체크, "1. " 번호, "# "~"### " 제목.
 */
export function textToBlocks(text: string): unknown[] {
  const blocks: unknown[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let m: RegExpExecArray | null;
    if ((m = /^(?:[-*•]\s+)?\[( |x|X)\]\s+(.*)$/.exec(line)))
      blocks.push({
        type: "checkListItem",
        props: { checked: m[1] !== " " },
        content: textNode(m[2]),
        children: [],
      });
    else if ((m = /^[-*•·]\s+(.*)$/.exec(line)))
      blocks.push({
        type: "bulletListItem",
        props: {},
        content: textNode(m[1]),
        children: [],
      });
    else if ((m = /^\d+[.)]\s+(.*)$/.exec(line)))
      blocks.push({
        type: "numberedListItem",
        props: {},
        content: textNode(m[1]),
        children: [],
      });
    else if ((m = /^(#{1,3})\s+(.*)$/.exec(line)))
      blocks.push({
        type: "heading",
        props: { level: m[1].length },
        content: textNode(m[2]),
        children: [],
      });
    else
      blocks.push({
        type: "paragraph",
        props: {},
        content: textNode(line),
        children: [],
      });
  }
  return blocks;
}

export function createMemoTools(deps: { backend: MemoBackend }): ToolImpl[] {
  const { backend } = deps;

  const searchMemos: ToolImpl = {
    spec: {
      name: "search_memos",
      description:
        "메모를 찾는다(제목·본문). query가 없으면 최근에 고친 순으로. 내용은 read_memo로 읽는다",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "찾을 말(선택). 짧은 핵심어 하나가 잘 찾힌다",
          },
        },
      },
    },
    async run(a) {
      const q = str(a.query)?.trim();
      const { properties, memos } = await backend.search(q || undefined);
      return {
        memos: memos.slice(0, SEARCH_LIMIT).map((m) => {
          const props = memoValueLabels(properties, m.values);
          return {
            id: memoRef(m.id),
            title: titleOf(m),
            updated: kstDate(Date.parse(m.updatedAt)),
            ...(Object.keys(props).length ? { properties: props } : {}),
          };
        }),
        ...(memos.length > SEARCH_LIMIT ? { truncated: memos.length } : {}),
      };
    },
  };

  const readMemo: ToolImpl = {
    spec: {
      name: "read_memo",
      description: "메모 하나의 제목·본문(평문)·속성을 읽는다",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "search_memos 결과의 id(m5 등)" },
        },
        required: ["id"],
      },
    },
    async run(a) {
      const id = parseMemoRef(a.id);
      const [memo, { properties }] = await Promise.all([
        backend.get(id),
        backend.search(),
      ]);
      const text = extractMemoText(memo.content);
      const props = memoValueLabels(properties, memo.values);
      return {
        id: memoRef(memo.id),
        title: titleOf(memo),
        updated: kstDate(Date.parse(memo.updatedAt)),
        ...(Object.keys(props).length ? { properties: props } : {}),
        text: text.slice(0, READ_MAX_CHARS),
        ...(text.length > READ_MAX_CHARS ? { truncated: true } : {}),
      };
    },
  };

  const textParam = {
    type: "string" as const,
    description:
      "본문 평문. 한 줄이 한 블록. '- ' 글머리, '[ ] ' 체크 항목, '1. ' 번호, '# ' 제목",
  };

  const createMemoTool: ToolImpl = {
    spec: {
      name: "create_memo",
      description: "새 메모를 만든다",
      parameters: {
        type: "object",
        properties: { title: { type: "string" }, text: textParam },
        required: ["title"],
      },
    },
    mutates: true,
    async run(a) {
      const title = str(a.title)?.trim() ?? "";
      const memo = await backend.create({
        title,
        content: textToBlocks(str(a.text) ?? ""),
      });
      return { id: memoRef(memo.id), title: titleOf(memo) };
    },
    describe: (_a, r) => `메모 추가 · ${(r as { title: string }).title}`,
  };

  const appendMemo: ToolImpl = {
    spec: {
      name: "append_memo",
      description: "메모 끝에 내용을 덧붙인다(원래 내용은 그대로)",
      parameters: {
        type: "object",
        properties: { id: { type: "string" }, text: textParam },
        required: ["id", "text"],
      },
    },
    mutates: true,
    async run(a) {
      const id = parseMemoRef(a.id);
      const blocks = textToBlocks(str(a.text) ?? "");
      if (!blocks.length) throw new Error("덧붙일 내용이 없다");
      const memo = await backend.get(id);
      const next = await backend.update(id, {
        content: [...memo.content, ...blocks],
      });
      return { id: memoRef(id), title: titleOf(next) };
    },
    describe: (_a, r) => `메모에 덧붙임 · ${(r as { title: string }).title}`,
  };

  const deleteMemo: ToolImpl = {
    spec: {
      name: "delete_memo",
      description:
        "메모를 지운다. 앱이 사용자에게 확인을 받으니 따로 묻지 말고 바로 부른다",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    },
    mutates: true,
    async confirm(a) {
      const memo = await backend.get(parseMemoRef(a.id));
      return `‘${titleOf(memo)}’ 메모를 삭제할까요?`;
    },
    async run(a) {
      const id = parseMemoRef(a.id);
      const memo = await backend.get(id);
      await backend.remove(id);
      return { deleted: memoRef(id), title: titleOf(memo) };
    },
    describe: (_a, r) => `메모 삭제 · ${(r as { title: string }).title}`,
  };

  return [searchMemos, readMemo, createMemoTool, appendMemo, deleteMemo];
}
