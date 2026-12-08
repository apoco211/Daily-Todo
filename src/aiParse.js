// ==========================================
// [v1.25.0] 카톡/메모 붙여넣기·캡처 이미지 → Gemini AI 할 일 추출
// - 입력: 붙여넣은 텍스트(카톡 대화/메모) + 캡처 이미지(선택, inlineData)
// - 출력: 수집함 후보 아이템 배열 (title / due / category / note)
// - 원칙: 여기서는 Todoist로 아무것도 보내지 않는다. 후보만 만든다.
// - 키가 없거나 호출이 실패하면 호출한 쪽(수집함 화면)이 기존 로컬 규칙으로 폴백한다.
// ==========================================

export const AI_MODEL = "gemini-2.5-flash";
export const AI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
export const AI_MAX_INPUT = 12000; // 프롬프트가 너무 길어지지 않게
export const AI_MAX_ITEMS = 30;
export const AI_MAX_IMAGES = 4;
export const AI_MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 장당 8MB

export const AI_CATEGORIES = ["task", "info", "doc", "later", "trash"];

const localYMD = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

// Gemini에게 주는 응답 스키마 (responseSchema와 프롬프트 설명을 같은 말로 유지)
const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          due: { type: "STRING" },
          category: { type: "STRING" },
          note: { type: "STRING" }
        },
        required: ["title", "due", "category", "note"]
      }
    }
  },
  required: ["items"]
};

/**
 * @param {string} text 붙여넣은 텍스트 (이미지만 있을 때는 "")
 * @param {Date} today 기준 날짜
 * @param {{imageCount?: number}} opts 첨부 이미지 수
 */
export function buildAiPrompt(text, today = new Date(), { imageCount = 0 } = {}) {
  const ymd = localYMD(today);
  const week = WEEKDAYS[today.getDay()];
  const body = String(text || "");
  const clipped = body.length > AI_MAX_INPUT
    ? body.slice(0, AI_MAX_INPUT) + "\n…(이하 생략)"
    : body;

  const imageNote = imageCount > 0
    ? `[첨부 이미지] ${imageCount}장 — 카톡 대화 캡처·스크린샷·메모 사진일 수 있다. 이미지 안의 글자를 먼저 읽고, 그 내용에서 실행할 일을 뽑아라.\n`
    : "";

  const bodyBlock = clipped.trim()
    ? `[붙여넣은 내용]\n"""\n${clipped}\n"""`
    : `[붙여넣은 내용]\n(없음 — 첨부한 이미지에서만 읽어라)`;

  return `너는 한국어 카카오톡 대화·메모·캡처 이미지에서 "실제로 실행해야 할 일"만 골라내는 비서다.

[오늘 날짜] ${ymd} (${week})
${imageNote}${bodyBlock}

규칙:
1. 실제로 실행해야 하는 할 일만 뽑는다. 인사·안부·잡담·감사·이미 끝난 일·단순 정보 공유는 넣지 않는다.
2. 상대가 부탁한 일, 내가 하기로 한 일, 약속, 마감이 있는 일, 결제·예약·제출·연락처럼 행동이 필요한 것만 남긴다.
3. title은 바로 실행할 수 있는 짧은 한 줄(20자 내외)로 쓴다. 예: "김 과장에게 견적서 보내기".
4. due는 "today", "tomorrow", "YYYY-MM-DD", "" 중 하나만 쓴다. 대화에 날짜나 요일(예: 금요일까지, 12/10)이 있으면 오늘 날짜 기준으로 계산해 "YYYY-MM-DD"로 적고, "오늘·내일" 같은 표현은 각각 today·tomorrow로 적는다. 마감 표현이 없으면 ""로 둔다.
5. category는 "task", "info", "doc", "later", "trash" 중 하나. 실행할 일은 반드시 "task".
6. note는 이 할 일이 나온 맥락을 한 줄로 요약한다(누가 시켰는지, 어떤 상황인지). 40자 내외.
7. 같은 일을 중복해서 넣지 않는다. 실행할 일이 하나도 없으면 items를 빈 배열로 둔다.

응답은 아래 JSON 스키마로만 한다. 설명 문장은 붙이지 않는다.
{"items":[{"title":"...","due":"today","category":"task","note":"..."}]}`;
}

// AI의 due 값 → 앱이 쓰는 마감 표기 ("오늘" / "내일" / "YYYY-MM-DD" / "")
// Todoist 전송 시 "오늘"은 오늘, "내일"·날짜는 그대로 들어간다.
export function aiDueToDeadline(due) {
  const v = String(due || "").trim();
  if (!v) return "";
  if (/^today$/i.test(v)) return "오늘";
  if (/^tomorrow$/i.test(v)) return "내일";
  const m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`;
  return "";
}

const normalizeCategory = (c) => {
  const v = String(c || "").trim().toLowerCase();
  return AI_CATEGORIES.includes(v) ? v : "task";
};

const cleanLine = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);

// 이미지 입력 정리: { mimeType, data(base64) }만 남기고 최대 4장
export function sanitizeImages(images) {
  const list = Array.isArray(images) ? images : [];
  const out = [];
  for (const img of list) {
    const mimeType = String(img?.mimeType || "").toLowerCase();
    const data = String(img?.data || "");
    if (!mimeType.startsWith("image/") || !data) continue;
    out.push({ mimeType, data });
    if (out.length >= AI_MAX_IMAGES) break;
  }
  return out;
}

/**
 * Gemini JSON 응답 → 수집함 후보 아이템 배열
 * parsed: { items: [...] } 또는 [...] (둘 다 허용)
 */
export function normalizeAiItems(parsed, { source = "kakao", now = new Date(), fromImage = false } = {}) {
  const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
  const stamp = now.getTime();
  const seen = new Set();
  const out = [];

  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const title = cleanLine(raw.title, 80);
    if (!title) continue;
    const key = title.replace(/\s/g, "").toLowerCase();
    if (seen.has(key)) continue; // 같은 일 중복 제거
    seen.add(key);

    const note = cleanLine(raw.note, 200);
    const category = normalizeCategory(raw.category);
    const deadline = aiDueToDeadline(raw.due);

    out.push({
      id: `inbox_ai_${stamp}_${out.length}_${Math.random().toString(36).slice(2, 7)}`,
      source,
      slot: "",
      title,
      from: "",
      date: "",
      snippet: note,
      body: note,
      rawText: "",
      url: "",
      gmailId: "",
      category,
      taskTitle: title,
      taskDesc: note,
      deadline,
      priority: "normal",
      reason: fromImage ? "✨ Gemini AI 추출 (캡처)" : "✨ Gemini AI 추출",
      status: "candidate",
      createdAt: now.toISOString(),
      aiExtracted: true,
      aiImage: !!fromImage
    });

    if (out.length >= AI_MAX_ITEMS) break;
  }
  return out;
}

// Gemini가 코드펜스나 앞뒤 설명을 붙여도 JSON만 꺼내 파싱
export function parseAiJson(text) {
  let s = String(text || "").trim();
  if (!s) throw new Error("Gemini 응답이 비어 있어요.");
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(s);
  } catch {
    const start = s.indexOf("{");
    const end = s.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try { return JSON.parse(s.slice(start, end + 1)); } catch {}
    }
    throw new Error("Gemini 응답을 JSON으로 읽지 못했어요.");
  }
}

const NO_KEY_ERROR = "Gemini API 키가 없어요.";

/**
 * 텍스트(+이미지) → AI 후보 아이템
 * - 키 없음: code="no_key" 에러 (호출한 쪽에서 설정 안내 + 로컬 규칙 폴백)
 * - 호출 실패/파싱 실패: code="api" 에러 (로컬 규칙 폴백)
 * - 실행할 일 없음: 빈 배열 반환 (에러 아님)
 */
export async function fetchAiTasks({
  text,
  apiKey,
  source = "kakao",
  images = [],
  fetchImpl = globalThis.fetch,
  today = new Date(),
  model = AI_MODEL
} = {}) {
  const key = String(apiKey || "").trim();
  if (!key) {
    const err = new Error(NO_KEY_ERROR);
    err.code = "no_key";
    throw err;
  }
  const shots = sanitizeImages(images);
  if (!String(text || "").trim() && !shots.length) {
    const err = new Error("붙여넣을 내용이 없어요.");
    err.code = "empty_input";
    throw err;
  }

  const url = `${AI_ENDPOINT}/${model}:generateContent?key=${encodeURIComponent(key)}`;
  const parts = [{ text: buildAiPrompt(text, today, { imageCount: shots.length }) }];
  for (const img of shots) parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });

  const payload = {
    contents: [{ parts }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA
    }
  };

  let res;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    const err = new Error(`Gemini 호출 실패(네트워크): ${e?.message || e}`);
    err.code = "api";
    throw err;
  }

  if (!res || !res.ok) {
    let detail = "";
    try {
      const d = await res.json();
      detail = d?.error?.message || "";
    } catch {}
    const err = new Error(`Gemini API 오류 ${res?.status || ""}${detail ? `: ${detail}` : ""}`.trim());
    err.code = "api";
    err.status = res?.status;
    throw err;
  }

  let data;
  try {
    data = await res.json();
  } catch {
    const err = new Error("Gemini 응답을 읽지 못했어요.");
    err.code = "api";
    throw err;
  }

  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    const err = new Error("Gemini가 할 일을 돌려주지 않았어요.");
    err.code = "api";
    throw err;
  }

  let parsed;
  try {
    parsed = parseAiJson(rawText);
  } catch (e) {
    const err = new Error(e.message);
    err.code = "api";
    throw err;
  }

  return normalizeAiItems(parsed, { source, now: today, fromImage: shots.length > 0 });
}

/**
 * 화면이 쓰는 한 번의 호출 단위
 * - AI 성공: { mode: "ai", items }
 * - 키 없음/호출 실패: { mode: "local", items: localFallback() 결과, error }
 *   → 기존 로컬 규칙 파싱 결과를 그대로 후보로 쓴다. (이미지는 로컬 규칙으로 읽을 수 없음)
 */
export async function extractCandidates({
  text,
  source = "kakao",
  images = [],
  apiKey,
  fetchImpl = globalThis.fetch,
  today = new Date(),
  localFallback = null
} = {}) {
  try {
    const items = await fetchAiTasks({ text, apiKey, source, images, fetchImpl, today });
    if (!items.length) return { mode: "ai", items: [], empty: true };
    return { mode: "ai", items };
  } catch (err) {
    if (err?.code === "no_key" || err?.code === "api") {
      const items = typeof localFallback === "function" ? localFallback() : [];
      return { mode: "local", items, error: err };
    }
    throw err;
  }
}

/**
 * 키 없음/호출 실패 시 화면에 띄울 안내 문구
 * mode: "ai" | "local"
 */
export function aiFallbackMessage(err, mode = "local", localCount = 0, { imageOnly = false } = {}) {
  if (err?.code === "no_key") {
    if (imageOnly) {
      return [
        "캡처 이미지 분석은 Gemini API 키가 필요해요.",
        "⚙️ 설정에서 Gemini API Key를 입력한 뒤 다시 눌러 주세요."
      ].join("\n");
    }
    const tail = mode === "local" ? `기기 규칙으로 후보 ${localCount}개를 만들었어요.` : "";
    return [
      "Gemini API 키가 없어서 AI 추출은 건너뛰었어요.",
      "⚙️ 설정에서 Gemini API Key를 입력한 뒤 다시 눌러 주세요.",
      tail
    ].filter(Boolean).join("\n");
  }
  const reason = err?.message ? ` (${err.message})` : "";
  if (imageOnly) {
    return [
      `이미지 분석에 실패했어요${reason}`,
      "이미지는 기기 규칙으로 읽을 수 없어요. 잠시 뒤 다시 시도해 주세요."
    ].join("\n");
  }
  const tail = mode === "local" ? `기기 규칙으로 후보 ${localCount}개를 만들었어요.` : "";
  return [
    `AI 호출에 실패했어요${reason}`,
    tail || "잠시 뒤 다시 시도해 주세요."
  ].filter(Boolean).join("\n");
}
