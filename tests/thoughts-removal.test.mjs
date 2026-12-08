// v1.25.0: 🧠 생각과 고민 패널 / AI 생각정리(AI 우선순위 재정렬) 제거 확인
// 이 역할은 triage-forge로 일원화했다. 수집함 AI 추출에 필요한 Gemini 키 연동은 남아 있어야 한다.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const app = readFileSync(path.join(repo, "src/App.jsx"), "utf8");

test("App.jsx: 생각과 고민 · AI 생각정리 UI가 없다", () => {
  for (const gone of [
    "생각과 고민",
    "AI 생각 정리",
    "AI 우선순위 재정렬",
    "메타인지",
    "myThoughts",
    "showThoughts",
    "aiInsight",
    "showAiInsight",
    "handleAiSort",
    "toggleRecording",
    "my_thoughts",
    "ai_insight",
    "show_ai_insight",
    "gemini-3-flash-preview"
  ]) {
    assert.ok(!app.includes(gone), `제거되어야 할 참조가 남아 있음: ${gone}`);
  }
});

test("App.jsx: 탭 구성과 수집함 AI 추출은 그대로다", () => {
  assert.match(app, /\["today", "inbox", "longTerm", "history"\]/);
  assert.ok(app.includes('"📥 수집함"'));
  assert.ok(app.includes("✨ AI로 할 일 추출"));
  assert.ok(app.includes("gemini_api_key"), "수집함 AI 추출용 Gemini 키 저장은 유지");
  // 오늘 탭 첫 섹션은 구글 캘린더 위젯
  const todayIdx = app.indexOf('{activeTab === "today"');
  const calIdx = app.indexOf("{/* 구글 캘린더 위젯 */}");
  const inputIdx = app.indexOf("추가업무 (엔터)");
  assert.ok(todayIdx !== -1 && calIdx > todayIdx && inputIdx > calIdx);
});

test("src: aiParse.js·aiParse 테스트가 함께 남아 있다", () => {
  const tests = readdirSync(path.join(repo, "tests"));
  assert.ok(tests.includes("aiParse.test.mjs"));
  assert.ok(tests.includes("inbox-render.test.mjs"));
});
