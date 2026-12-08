import test from "node:test";
import assert from "node:assert/strict";

import {
  AI_MODEL,
  AI_MAX_INPUT,
  AI_MAX_IMAGES,
  buildAiPrompt,
  aiDueToDeadline,
  normalizeAiItems,
  parseAiJson,
  sanitizeImages,
  fetchAiTasks,
  extractCandidates,
  aiFallbackMessage
} from "../src/aiParse.js";

const TODAY = new Date("2026-12-08T09:00:00+09:00");

const KAKAO = `영우야 오늘 퇴근 전에 김 과장님께 견적서 보내줘
내일 아침 9시까지 출장 신청서 결제 올려야 해

고마워 다음에 밥 먹자
넵 좋아요`;

// Gemini 응답 형태 그대로 (코드펜스 포함)
const geminiBody = (json, extra = {}) => ({
  candidates: [{ content: { parts: [{ text: typeof json === "string" ? json : JSON.stringify(json) }] } }],
  ...extra
});

const okResponse = (json) => ({
  ok: true,
  status: 200,
  json: async () => geminiBody(json)
});

const aiJson = {
  items: [
    { title: "김 과장에게 견적서 보내기", due: "today", category: "task", note: "카톡 단톡방 · 김 과장 요청" },
    { title: "출장 신청서 결제 올리기", due: "tomorrow", category: "task", note: "내일 9시 마감" },
    { title: "12월 정산 자료 정리", due: "2026-12-10", category: "doc", note: "본부 공지" }
  ]
};

test("buildAiPrompt: 카톡 원문과 오늘 날짜, 카테고리 규칙을 담는다", () => {
  const prompt = buildAiPrompt(KAKAO, TODAY);
  assert.match(prompt, /2026-12-08 \(화\)/);
  assert.ok(prompt.includes("김 과장님께 견적서"));
  for (const c of ["task", "info", "doc", "later", "trash"]) assert.ok(prompt.includes(c));
  assert.match(prompt, /인사·안부·잡담/);
  assert.match(prompt, /"due"/);
});

test("buildAiPrompt: 이미지 안내 문장과 너무 긴 입력 처리", () => {
  const withImage = buildAiPrompt("", TODAY, { imageCount: 2 });
  assert.match(withImage, /\[첨부 이미지\] 2장/);
  assert.match(withImage, /이미지에서만 읽어라/);
  const longPrompt = buildAiPrompt("가".repeat(AI_MAX_INPUT + 500), TODAY);
  assert.ok(longPrompt.includes("…(이하 생략)"));
});

test("aiDueToDeadline: today/tomorrow/날짜/빈 값을 앱 표기로 바꾼다", () => {
  assert.equal(aiDueToDeadline("today"), "오늘");
  assert.equal(aiDueToDeadline("TODAY"), "오늘");
  assert.equal(aiDueToDeadline("tomorrow"), "내일");
  assert.equal(aiDueToDeadline("2026-12-10"), "2026-12-10");
  assert.equal(aiDueToDeadline("2026-1-5"), "2026-01-05");
  assert.equal(aiDueToDeadline(""), "");
  assert.equal(aiDueToDeadline(undefined), "");
  assert.equal(aiDueToDeadline("언젠가"), "");
});

test("normalizeAiItems: JSON 추출 결과가 후보 아이템으로 반영된다", () => {
  const items = normalizeAiItems(aiJson, { source: "kakao", now: TODAY });
  assert.equal(items.length, 3);
  const [first, second, third] = items;

  assert.equal(first.taskTitle, "김 과장에게 견적서 보내기");
  assert.equal(first.title, first.taskTitle);
  assert.equal(first.category, "task");
  assert.equal(first.deadline, "오늘");
  assert.equal(first.taskDesc, "카톡 단톡방 · 김 과장 요청");
  assert.equal(first.snippet, "카톡 단톡방 · 김 과장 요청");
  assert.equal(first.status, "candidate");
  assert.equal(first.source, "kakao");
  assert.equal(first.aiExtracted, true);
  assert.ok(first.id.startsWith("inbox_ai_"));

  assert.equal(second.deadline, "내일");
  assert.equal(third.category, "doc");
  assert.equal(third.deadline, "2026-12-10");
});

test("normalizeAiItems: 이상한 카테고리·빈 제목·중복·과다 항목을 정리한다", () => {
  const items = normalizeAiItems({
    items: [
      { title: "  정산서   보내기 ", due: "today", category: "memo", note: "김 대리" },
      { title: "정산서 보내기", due: "today", category: "task", note: "중복" },
      { title: "", due: "today", category: "task", note: "빈 제목" },
      null
    ]
  }, { source: "kakao", now: TODAY });
  assert.equal(items.length, 1, "중복·빈 제목은 버려진다");
  assert.equal(items[0].taskTitle, "정산서 보내기");
  assert.equal(items[0].category, "task", "모르는 카테고리는 task로 보정");

  const many = normalizeAiItems({ items: Array.from({ length: 60 }, (_, i) => ({ title: `일 ${i}`, due: "", category: "task", note: "" })) });
  assert.equal(many.length, 30);
});

test("normalizeAiItems: 배열 응답도 받고 이미지 출처를 표시한다", () => {
  const items = normalizeAiItems(aiJson.items, { source: "kakao", now: TODAY, fromImage: true });
  assert.equal(items.length, 3);
  assert.equal(items[0].aiImage, true);
  assert.match(items[0].reason, /캡처/);
});

test("parseAiJson: 코드펜스·앞뒤 설명이 붙어도 JSON만 꺼낸다", () => {
  assert.deepEqual(parseAiJson('```json\n{"items":[]}\n```'), { items: [] });
  assert.deepEqual(parseAiJson('여기 결과입니다: {"items":[{"title":"a"}]} 감사합니다'), { items: [{ title: "a" }] });
  assert.throws(() => parseAiJson("JSON 아님"), /JSON/);
  assert.throws(() => parseAiJson(""), /비어 있어요/);
});

test("sanitizeImages: 이미지 형식만 최대 4장 통과", () => {
  const imgs = sanitizeImages([
    { mimeType: "image/png", data: "AAA" },
    { mimeType: "text/plain", data: "BBB" },
    { mimeType: "image/jpeg", data: "" },
    { mimeType: "IMAGE/JPEG", data: "CCC" },
    { mimeType: "image/webp", data: "DDD" },
    { mimeType: "image/png", data: "EEE" },
    { mimeType: "image/png", data: "FFF" }
  ]);
  assert.equal(imgs.length, AI_MAX_IMAGES);
  assert.deepEqual(imgs[1], { mimeType: "image/jpeg", data: "CCC" });
});

test("fetchAiTasks: 텍스트를 Gemini(gemini-2.5-flash) JSON 모드로 보내고 후보를 돌려준다", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return okResponse(aiJson); };

  const items = await fetchAiTasks({ text: KAKAO, apiKey: "KEY123", source: "kakao", fetchImpl, today: TODAY });

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, new RegExp(`${AI_MODEL}:generateContent`));
  assert.match(calls[0].url, /key=KEY123/);
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.generationConfig.responseMimeType, "application/json");
  assert.equal(payload.generationConfig.responseSchema.properties.items.type, "ARRAY");
  assert.equal(payload.contents[0].parts.length, 1, "이미지가 없으면 텍스트 파트만");
  assert.ok(payload.contents[0].parts[0].text.includes("김 과장님께 견적서"));

  assert.equal(items.length, 3);
  assert.equal(items[0].deadline, "오늘");
});

test("fetchAiTasks: 캡처 이미지를 inlineData로 함께 보낸다 (텍스트+이미지 동시 입력)", async () => {
  let captured = null;
  const fetchImpl = async (url, init) => { captured = JSON.parse(init.body); return okResponse(aiJson); };
  const png = { mimeType: "image/png", data: "iVBORw0KGgo=" };

  const items = await fetchAiTasks({
    text: "이 캡처 봐줘",
    images: [png, { mimeType: "image/jpeg", data: "JJJJ" }],
    apiKey: "KEY123",
    fetchImpl,
    today: TODAY
  });

  const parts = captured.contents[0].parts;
  assert.equal(parts.length, 3, "텍스트 1 + 이미지 2");
  assert.match(parts[0].text, /\[첨부 이미지\] 2장/);
  assert.deepEqual(parts[1], { inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } });
  assert.deepEqual(parts[2], { inlineData: { mimeType: "image/jpeg", data: "JJJJ" } });
  assert.equal(items[0].aiImage, true);
});

test("fetchAiTasks: 이미지만 있어도 분석을 요청한다", async () => {
  let captured = null;
  const fetchImpl = async (url, init) => { captured = JSON.parse(init.body); return okResponse(aiJson); };
  const items = await fetchAiTasks({ text: "", images: [{ mimeType: "image/png", data: "AAA" }], apiKey: "K", fetchImpl, today: TODAY });
  assert.equal(items.length, 3);
  assert.match(captured.contents[0].parts[0].text, /이미지에서만 읽어라/);
});

test("fetchAiTasks: 키가 없으면 fetch 없이 no_key로 실패한다", async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return okResponse(aiJson); };
  await assert.rejects(
    () => fetchAiTasks({ text: KAKAO, apiKey: "  ", fetchImpl, today: TODAY }),
    (err) => err.code === "no_key"
  );
  assert.equal(called, false);
});

test("fetchAiTasks: 빈 입력·API 오류·네트워크 오류·빈 응답은 api 오류로 구분된다", async () => {
  await assert.rejects(
    () => fetchAiTasks({ text: "   ", images: [], apiKey: "K", fetchImpl: async () => okResponse(aiJson) }),
    (err) => err.code === "empty_input"
  );

  await assert.rejects(
    () => fetchAiTasks({
      text: KAKAO, apiKey: "K", today: TODAY,
      fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ error: { message: "Quota exceeded" } }) })
    }),
    (err) => err.code === "api" && /429/.test(err.message) && /Quota/.test(err.message)
  );

  await assert.rejects(
    () => fetchAiTasks({ text: KAKAO, apiKey: "K", today: TODAY, fetchImpl: async () => { throw new Error("offline"); } }),
    (err) => err.code === "api" && /네트워크/.test(err.message)
  );

  await assert.rejects(
    () => fetchAiTasks({ text: KAKAO, apiKey: "K", today: TODAY, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ candidates: [] }) }) }),
    (err) => err.code === "api"
  );

  await assert.rejects(
    () => fetchAiTasks({ text: KAKAO, apiKey: "K", today: TODAY, fetchImpl: async () => ({ ok: true, status: 200, json: async () => geminiBody("설명만 있고 JSON 없음") }) }),
    (err) => err.code === "api" && /JSON/.test(err.message)
  );
});

test("fetchAiTasks: 실행할 일이 없으면 에러가 아니라 빈 배열", async () => {
  const items = await fetchAiTasks({ text: "안녕 고마워", apiKey: "K", today: TODAY, fetchImpl: async () => okResponse({ items: [] }) });
  assert.deepEqual(items, []);
});

test("extractCandidates: 키 없음 → 로컬 규칙 폴백 후보를 돌려준다", async () => {
  const local = [{ title: "붙여넣은 첫 줄", source: "kakao" }];
  let fetchCalled = false;
  const res = await extractCandidates({
    text: KAKAO,
    apiKey: "",
    fetchImpl: async () => { fetchCalled = true; return okResponse(aiJson); },
    localFallback: () => local
  });
  assert.equal(fetchCalled, false);
  assert.equal(res.mode, "local");
  assert.equal(res.error.code, "no_key");
  assert.deepEqual(res.items, local);
});

test("extractCandidates: API 실패 → 로컬 규칙 폴백, 성공 → AI 후보", async () => {
  const failed = await extractCandidates({
    text: KAKAO, apiKey: "K", today: TODAY,
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    localFallback: () => [{ title: "로컬 후보" }]
  });
  assert.equal(failed.mode, "local");
  assert.equal(failed.error.code, "api");
  assert.equal(failed.items.length, 1);

  const ok = await extractCandidates({
    text: KAKAO, apiKey: "K", today: TODAY,
    fetchImpl: async () => okResponse(aiJson),
    localFallback: () => { throw new Error("폴백을 타면 안 된다"); }
  });
  assert.equal(ok.mode, "ai");
  assert.equal(ok.items.length, 3);
});

test("aiFallbackMessage: 설정 안내와 이미지 전용 안내를 구분한다", () => {
  const noKey = Object.assign(new Error("x"), { code: "no_key" });
  const api = Object.assign(new Error("Gemini API 오류 503"), { code: "api" });

  const m1 = aiFallbackMessage(noKey, "local", 2);
  assert.match(m1, /⚙️ 설정/);
  assert.match(m1, /후보 2개/);

  const m2 = aiFallbackMessage(noKey, "local", 0, { imageOnly: true });
  assert.match(m2, /캡처 이미지 분석은 Gemini API 키/);

  const m3 = aiFallbackMessage(api, "local", 1);
  assert.match(m3, /503/);
  assert.match(m3, /후보 1개/);

  const m4 = aiFallbackMessage(api, "local", 0, { imageOnly: true });
  assert.match(m4, /기기 규칙으로 읽을 수 없어요/);
});
