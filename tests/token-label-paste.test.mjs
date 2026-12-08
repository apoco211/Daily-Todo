// v1.25.1 검증
// 1) 설정 화면: 모든 토큰·키 입력칸에 "어느 서비스의 어떤 용도"인지 굵은 라벨 + 안내가 붙는다
// 2) 수집함: 📷 사진 선택 옆에 📋 사진 붙여넣기 버튼이 있고, 붙여넣기 영역(onPaste)이 있다
// 3) 클립보드 스텁: navigator.clipboard.read() 결과에서 image/* 만 File로 바뀐다
//    (미지원·권한 거부·이미지 없음은 모두 같은 안내 문구로 귀결)
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const outDir = path.join(here, ".build-paste");
const outFile = path.join(outDir, "app.mjs");

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => { storage.set(k, String(v)); },
  removeItem: (k) => storage.delete(k)
};

let React, renderToStaticMarkup, mod;

test.before(async () => {
  mkdirSync(outDir, { recursive: true });
  await build({
    entryPoints: [path.join(repo, "src/App.jsx")],
    outfile: outFile,
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    external: ["react", "react/jsx-runtime", "react-dom", "@dnd-kit/core", "@dnd-kit/sortable", "@dnd-kit/utilities"],
    logLevel: "silent"
  });
  React = (await import("react")).default;
  ({ renderToStaticMarkup } = await import("react-dom/server"));
  mod = await import(pathToFileURL(outFile).href);
});

test.after(() => {
  rmSync(outDir, { recursive: true, force: true });
});

const renderSettings = () =>
  renderToStaticMarkup(React.createElement(mod.SettingsPanel, {
    tmpToken: "tok_123",
    gcalClientId: "cid.apps.googleusercontent.com",
    geminiKey: "AIzaKEY",
    setTmpToken: () => {}, onSaveToken: () => {},
    setGcalClientId: () => {}, onSaveGcalClientId: () => {}, onGoogleLogin: () => {},
    setGeminiKey: () => {}, onSaveGeminiKey: () => {}
  }));

test("설정: 토큰·키마다 서비스와 용도가 보이는 굵은 라벨이 붙는다", () => {
  const html = renderSettings();
  // 서비스 이름 + 용도가 한 줄에 같이 보여야 한다
  assert.match(html, /🔑 Todoist API 토큰/);
  assert.match(html, /할 일 불러오기·추가·완료 동기화/);
  assert.match(html, /📅 Google Client ID/);
  assert.match(html, /구글 캘린더 읽기 전용 로그인/);
  assert.match(html, /✨ Gemini API 키/);
  assert.match(html, /카톡·사진·음성 AI 할 일 추출/);

  // 라벨이 입력칸에 실제로 연결돼 있다 (label for ↔ input id)
  for (const id of ["set-todoist-token", "set-gcal-client-id", "set-gemini-key"]) {
    assert.match(html, new RegExp(`for="${id}"`), `label for=${id}`);
    assert.match(html, new RegExp(`id="${id}"`), `input id=${id}`);
  }
  // 굵은 라벨(font-bold) + 짧은 안내 문구
  assert.match(html, /class="text-\[10px\] font-bold[^"]*"/);
  assert.ok((html.match(/font-bold/g) || []).length >= 4, "라벨이 굵게 표시된다");
  assert.ok(html.includes("이 기기 브라우저에만 저장돼요"), "키 저장 위치 안내");
  assert.ok(html.includes("aistudio.google.com"), "Gemini 키 발급처 안내");
});

test("설정: 입력 중인 값이 칸에 그대로 보인다 (비밀번호 칸은 type=password)", () => {
  const html = renderSettings();
  assert.match(html, /value="tok_123"/);
  assert.match(html, /value="AIzaKEY"/);
  assert.match(html, /value="cid\.apps\.googleusercontent\.com"/);
  assert.match(html, /id="set-todoist-token"[^>]*type="password"|type="password"[^>]*id="set-todoist-token"/);
});

test("설정: 토큰·키 저장 버튼이 그대로 있다", () => {
  const html = renderSettings();
  assert.ok((html.match(/저장<\/button>/g) || []).length >= 2);
  assert.match(html, /구글로그인/);
});

const renderInbox = () =>
  renderToStaticMarkup(React.createElement(mod.InboxTab, { onToast: () => {}, geminiKey: "" }));

test("수집함: 📷 사진 선택 옆에 📋 사진 붙여넣기 버튼이 있다", () => {
  const html = renderInbox();
  assert.match(html, /📷 캡처·이미지 선택/);
  assert.match(html, /📋 사진 붙여넣기/);
  assert.match(html, /복사한 스크린샷을 바로 첨부/);
  // 두 버튼이 같은 도구 줄 안에서 이웃해 있다
  const pick = html.indexOf("📷 캡처·이미지 선택");
  const paste = html.indexOf("📋 사진 붙여넣기");
  assert.ok(pick !== -1 && paste > pick, "붙여넣기 버튼은 사진 선택 다음에 온다");
  assert.ok(paste - pick < 800, "같은 영역(도구 줄) 안에 붙어 있다");
  // 붙여넣기 버튼은 파일 선택이 아니라 클립보드 버튼이다
  const btn = html.slice(html.lastIndexOf("<button", paste), paste + 20);
  assert.match(btn, /<button[^>]*title="복사한 스크린샷을 바로 첨부"/);
});

test("수집함: 이미지 영역 자체에 onPaste(포커스 가능)가 붙는다", () => {
  const html = renderInbox();
  assert.match(html, /aria-label="붙여넣기·이미지 영역"/);
  assert.match(html, /tabindex="0"/);
});

test("붙여넣기 안내 문구는 요청 그대로다", () => {
  assert.equal(
    mod.PASTE_IMAGE_EMPTY_MSG,
    "클립보드에 복사된 이미지가 없거나 브라우저가 차단했어요. 입력창을 길게 눌러 붙여넣기하거나 사진 선택을 이용해 주세요."
  );
});

const pngBlob = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

test("클립보드 스텁: image/* 항목만 File로 읽는다", async () => {
  const clipboard = {
    read: async () => [
      { types: ["text/plain"], getType: async () => new Blob(["그냥 글"], { type: "text/plain" }) },
      { types: ["image/png"], getType: async () => pngBlob() },
      { types: ["image/jpeg"], getType: async () => new Blob([new Uint8Array([255, 216])], { type: "image/jpeg" }) }
    ]
  };
  const { files, reason } = await mod.readClipboardImages(clipboard);
  assert.equal(reason, "ok");
  assert.equal(files.length, 2);
  assert.deepEqual(files.map(f => f.type), ["image/png", "image/jpeg"]);
  assert.match(files[0].name, /^clipboard-\d+-\d+\.png$/);
  assert.match(files[1].name, /\.jpg$/, "jpeg 확장자는 jpg로 정리");
  assert.ok(files[0].size > 0);
});

test("클립보드 스텁: 이미지가 없으면 빈 결과(안내 토스트로 이어진다)", async () => {
  const clipboard = { read: async () => [{ types: ["text/plain"], getType: async () => new Blob(["글"]) }] };
  const { files, reason } = await mod.readClipboardImages(clipboard);
  assert.equal(files.length, 0);
  assert.equal(reason, "empty");
});

test("클립보드 스텁: read가 없으면 unsupported, 권한 거부면 denied", async () => {
  assert.deepEqual(await mod.readClipboardImages({}), { files: [], reason: "unsupported" });
  assert.deepEqual(await mod.readClipboardImages(null), { files: [], reason: "unsupported" });

  const denied = { read: async () => { const e = new Error("blocked"); e.name = "NotAllowedError"; throw e; } };
  const res = await mod.readClipboardImages(denied);
  assert.equal(res.files.length, 0);
  assert.equal(res.reason, "NotAllowedError");

  // 한 항목이 실패해도 나머지 이미지는 살린다
  const partial = {
    read: async () => [
      { types: ["image/png"], getType: async () => { throw new Error("boom"); } },
      { types: ["image/png"], getType: async () => pngBlob() }
    ]
  };
  const ok = await mod.readClipboardImages(partial);
  assert.equal(ok.files.length, 1);
});

test("isTrusted 없는 DataTransfer 스텁: files/items에서 image/* 만 고른다", () => {
  const a = new File([new Uint8Array([1])], "a.png", { type: "image/png" });
  const txt = new File(["hi"], "a.txt", { type: "text/plain" });
  assert.deepEqual(mod.imageFilesFromDataTransfer({ files: [a, txt] }).map(f => f.name), ["a.png"]);

  const made = new File([new Uint8Array([2])], "b.jpg", { type: "image/jpeg" });
  const items = [
    { kind: "string", type: "text/plain", getAsFile: () => null },
    { kind: "file", type: "image/jpeg", getAsFile: () => made }
  ];
  assert.deepEqual(mod.imageFilesFromDataTransfer({ files: [], items }).map(f => f.name), ["b.jpg"]);
  assert.deepEqual(mod.imageFilesFromDataTransfer({ files: [txt], items: [] }), []);
  assert.deepEqual(mod.imageFilesFromDataTransfer(null), []);
});

test("버전: package.json·index.html·App.jsx가 모두 v1.25.1", () => {
  const pkg = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"));
  assert.equal(pkg.version, "1.25.1");
  const html = readFileSync(path.join(repo, "index.html"), "utf8");
  assert.match(html, /Daily-Todo v1\.25\.1/);
  const app = readFileSync(path.join(repo, "src/App.jsx"), "utf8");
  assert.match(app, /const VERSION = "v1\.25\.1"/);
});
