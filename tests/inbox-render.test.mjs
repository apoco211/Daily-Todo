// 수집함 탭 렌더 스모크 테스트
// - JSX를 esbuild로 변환·번들한 뒤 react-dom/server로 실제 렌더한다 (DOM 없이)
// - AI 추출 버튼·이미지 첨부·음성 입력 UI가 실제로 그려지는지 확인한다
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const outDir = path.join(here, ".build");
const outFile = path.join(outDir, "app.mjs");

// InboxTab의 useState 초기화가 쓰는 localStorage 스텁
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => { storage.set(k, String(v)); },
  removeItem: (k) => storage.delete(k)
};

let React, renderToStaticMarkup, InboxTab;

test.before(async () => {
  mkdirSync(outDir, { recursive: true });
  await build({
    entryPoints: [path.join(repo, "src/App.jsx")],
    outfile: outFile,
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    // React는 테스트와 같은 인스턴스를 쓰도록 번들에서 뺀다
    external: ["react", "react/jsx-runtime", "react-dom", "@dnd-kit/core", "@dnd-kit/sortable", "@dnd-kit/utilities"],
    logLevel: "silent"
  });
  React = (await import("react")).default;
  ({ renderToStaticMarkup } = await import("react-dom/server"));
  ({ InboxTab } = await import(pathToFileURL(outFile).href));
});

test.after(() => {
  rmSync(outDir, { recursive: true, force: true });
});

const renderInbox = (props = {}) =>
  renderToStaticMarkup(React.createElement(InboxTab, { onToast: () => {}, ...props }));

test("수집함: AI 추출·이미지 첨부·음성 입력 UI가 렌더된다", () => {
  const html = renderInbox({ geminiKey: "" });
  assert.match(html, /받은 일 정리함/);
  assert.match(html, /✨ AI로 할 일 추출/);
  assert.match(html, /할 일 후보 만들기/);
  assert.match(html, /🎤 음성 입력/);
  assert.match(html, /📷 캡처·이미지 선택/);
  assert.match(html, /accept="image\/\*"/);
  assert.match(html, /type="file"/);
  assert.match(html, /이미지는 끌어다 놓거나 붙여넣어도 돼요/);
  assert.match(html, /gemini-2\.5-flash/);
});

test("수집함: 저장된 후보(텍스트·AI 추출)가 목록에 그대로 보인다", () => {
  storage.set("inbox_items_v1", JSON.stringify([
    {
      id: "inbox_ai_1", source: "kakao", title: "김 과장에게 견적서 보내기", taskTitle: "김 과장에게 견적서 보내기",
      snippet: "단톡방 · 김 과장 요청", taskDesc: "단톡방 · 김 과장 요청", body: "단톡방 · 김 과장 요청",
      category: "task", deadline: "오늘", priority: "normal", reason: "✨ Gemini AI 추출",
      status: "candidate", fine: true, aiExtracted: true, aiImage: true
    },
    {
      id: "inbox_local_2", source: "kakao", title: "출장 신청서", taskTitle: "출장 신청서",
      rawText: "출장 신청서", body: "출장 신청서", category: "task", deadline: "", priority: "normal",
      status: "candidate"
    }
  ]));

  const html = renderInbox({ geminiKey: "KEY" });
  assert.match(html, /김 과장에게 견적서 보내기/);
  assert.match(html, /출장 신청서/);
  assert.match(html, /✨ AI/);
  assert.match(html, /📷 캡처/);
  assert.match(html, /마감: 오늘/);
  assert.match(html, /후보 2개/);
  assert.match(html, /선택한 할 일 → Todoist/);

  storage.delete("inbox_items_v1");
});

test("수집함: 키가 없어도 화면은 그대로 뜬다 (안내는 버튼을 누를 때 토스트로)", () => {
  const html = renderInbox({ geminiKey: "" });
  assert.match(html, /✨ AI로 할 일 추출/);
  assert.doesNotMatch(html, /⏳ AI가 읽는 중/);
  assert.ok(!html.includes('disabled=""'), "키가 없다고 버튼을 막지는 않는다(누르면 설정 안내)");
});

test("수집함: onToast 없이도 렌더가 깨지지 않는다", () => {
  const html = renderToStaticMarkup(React.createElement(InboxTab, {}));
  assert.match(html, /받은 일 정리함/);
});
