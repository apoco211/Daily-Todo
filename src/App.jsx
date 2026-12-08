import { useState, useEffect, useMemo, useRef } from "react";
import { 
  DndContext, closestCenter, PointerSensor, TouchSensor, 
  useSensor, useSensors, useDroppable, DragOverlay 
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy, useSortable, arrayMove } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { extractCandidates, aiFallbackMessage } from "./aiParse.js";

// ==========================================
// [설정] Supabase 및 프록시 기본 정보
// ==========================================
const SUPABASE_URL = "https://xykaixtheudykyvkrlel.supabase.co";
const SUPABASE_KEY = "sb_publishable_baIfSRe_JnHAIwwkLD31xA_RmUBWxyV";

const SUPABASE_HEADERS = {
  "apikey": SUPABASE_KEY,
  "Authorization": `Bearer ${SUPABASE_KEY}`,
  "Content-Type": "application/json",
  "Prefer": "return=minimal"
};

const PROXY = "https://todoist-proxy.apoco211.workers.dev";
const VERSION = "v1.25.1";

// 기기 로컬 기준 YYYY-MM-DD (UTC로 계산하면 아침 9시 이전 날짜가 하루 어긋남)
const localYMD = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const HOLIDAYS_2026 = {
  "01-01":"신정","02-16":"설날","02-17":"설날","02-18":"설날",
  "03-01":"삼일절","03-02":"삼일절","05-05":"어린이날","05-24":"부처님오신날",
  "05-25":"부처님오신날","06-06":"현충일","08-15":"광복절","08-17":"광복절",
  "09-24":"추석","09-25":"추석","09-26":"추석","10-03":"개천절",
  "10-05":"개천절","10-09":"한글날","12-25":"크리스마스"
};

// 안전한 로컬스토리지 파싱 (배열 타입 손상 완벽 방어)
const safeParse = (key, defaultVal) => {
  try {
    const val = localStorage.getItem(key);
    if (!val || val === "undefined" || val === "null") return defaultVal;
    const parsed = JSON.parse(val);
    
    // 기본값이 배열인데, 파싱된 값이 배열이 아니면(데이터 오염) 기본값 반환
    if (Array.isArray(defaultVal) && !Array.isArray(parsed)) {
      return defaultVal;
    }
    return parsed !== null ? parsed : defaultVal;
  } catch (e) {
    return defaultVal;
  }
};

function getRootId(task, taskMap) {
  if(!task) return null;
  let cur = task;
  const v = new Set();
  while(cur?.parent_id && taskMap[cur.parent_id] && !v.has(cur.parent_id)) {
    v.add(cur.id);
    cur = taskMap[cur.parent_id];
  }
  return cur?.id || task.id;
}

// ==========================================
// [컴포넌트] 커스텀 모달 컴포넌트 (앱 멈춤 방지)
// ==========================================
function CustomModal({ isOpen, type, message, defaultValue, onConfirm, onCancel }) {
  const [inputValue, setInputValue] = useState(defaultValue || "");

  useEffect(() => {
    if (isOpen) setInputValue(defaultValue || "");
  }, [isOpen, defaultValue]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl p-5 max-w-sm w-full border dark:border-gray-700 animate-in fade-in zoom-in duration-200">
        <p className="text-gray-800 dark:text-gray-200 text-sm font-medium whitespace-pre-wrap break-words">{message}</p>
        
        {type === 'prompt' && (
          <input 
            autoFocus
            type="text" 
            value={inputValue} 
            onChange={(e) => setInputValue(e.target.value)} 
            onKeyDown={(e) => { if (e.key === 'Enter' && onConfirm) onConfirm(inputValue); }}
            className="w-full mt-3 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-white outline-none focus:border-blue-500 text-sm" 
          />
        )}
        
        <div className="flex justify-end gap-2 mt-5">
          {(type === 'prompt' || type === 'confirm') && (
            <button onClick={onCancel} className="px-4 py-1.5 rounded-lg text-sm bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 font-medium transition-colors">취소</button>
          )}
          <button onClick={() => { if(onConfirm) onConfirm(type === 'prompt' ? inputValue : undefined); }} className="px-4 py-1.5 rounded-lg text-sm bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors">확인</button>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// [컴포넌트] 개별 할 일 카드 UI
// ==========================================
function SortableItem({
  task, parentContent, isTop, isFocus, progress, isCandidate, hasChildren, expanded, 
  onToggle, onMoveTop, onMoveDown, onComplete, onDelete, 
  childrenList, descExpanded, onToggleDesc, onProgressChange,
  movingId, setMovingId, onMoveParentConfirm, validParents, onSetDeadline
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1, zIndex: isDragging ? 20 : 0 };
  
  let card = "rounded-lg px-2 py-1 flex flex-col gap-0.5 bg-white border border-gray-200 dark:bg-gray-800 dark:border-gray-600 relative overflow-hidden transition-colors";
  if (isTop) card = "rounded-lg px-2 py-1 flex flex-col gap-0.5 bg-blue-100 border border-blue-300 dark:bg-gray-800 dark:border-blue-500 relative overflow-hidden transition-colors";
  if (isFocus) card = "rounded-lg px-2 py-1 flex flex-col gap-0.5 bg-white border border-purple-300 shadow-sm relative overflow-hidden dark:bg-gray-800 dark:border-purple-500 transition-colors";
  if (isCandidate) card = "rounded-lg px-2 py-1 flex flex-col gap-0.5 bg-yellow-50 border border-yellow-200 dark:bg-gray-800 dark:border-yellow-600 relative overflow-hidden transition-colors";
  
  const hasDesc = !!(task?.description && task.description.trim().length > 0);

  // 출처(triage) 배지 + 마감/지연 표시
  const labels = Array.isArray(task?.labels) ? task.labels : [];
  const isTriage = labels.some(l => String(l).toLowerCase() === "triage");
  const descFirstLine = hasDesc ? (task.description.split("\n").map(s => s.trim()).filter(Boolean)[0] || "") : "";
  const dueInfo = (() => {
    const raw = task?.due?.date || task?.due?.datetime || "";
    if (!raw) return null;
    const d = String(raw).slice(0, 10);
    const today = localYMD();
    if (d < today) return { text: `⚠ 지남 ${d.slice(5).replace("-", "/")}`, cls: "bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300" };
    if (d === today) return { text: "오늘", cls: "bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300" };
    const tm = new Date(); tm.setDate(tm.getDate() + 1);
    if (d === localYMD(tm)) return { text: "내일", cls: "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300" };
    return { text: d.slice(5).replace("-", "/"), cls: "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300" };
  })();

  return (
    <div ref={setNodeRef} style={style} className={card}>
      {isCandidate && <span className="absolute -top-1 -right-1 text-[7px] bg-amber-400 text-amber-900 px-1 py-0 rounded-full font-bold z-20">다음 후보</span>}
      
      {isFocus && (
        <div className="absolute top-0 left-0 h-full bg-purple-200/40 dark:bg-purple-900/40 pointer-events-none transition-all duration-300 z-0" style={{ width: `${progress || 0}%` }} />
      )}

      <div className="relative z-10 flex items-center gap-1">
        <button {...attributes} {...listeners} style={{ touchAction: 'none' }} className="w-5 h-5 flex items-center justify-center text-gray-400 dark:text-gray-300 cursor-grab text-[11px] touch-none select-none shrink-0">≡</button>
        
        <div className="flex-1 min-w-0 cursor-pointer" onClick={() => { if(isFocus && onSetDeadline) { onSetDeadline(task.id, task.content); return; } if(hasDesc) onToggleDesc(task.id); }} onTouchStart={e => { if(hasDesc && !isFocus) e.stopPropagation(); }}>
          {parentContent && <div className="text-[8px] text-gray-500 dark:text-gray-400 leading-none truncate">{parentContent} ▸</div>}
          <div className="flex items-center gap-1">
            <div className="text-[11px] leading-[1.15] text-gray-900 dark:text-white truncate font-medium flex-1">{task?.content}</div>
            {hasDesc && <span className="text-[8px] text-gray-400 shrink-0">📝</span>}
          </div>
          {(isTriage || dueInfo) && (
            <div className="flex flex-wrap items-center gap-1 mt-0.5 leading-none">
              {isTriage && <span className="text-[7px] bg-orange-500 text-white px-1 py-[1px] rounded font-bold leading-none">triage</span>}
              {dueInfo && <span className={`text-[7px] px-1 py-[1px] rounded font-bold leading-none ${dueInfo.cls}`}>{dueInfo.text}</span>}
            </div>
          )}
          {isTriage && hasDesc && !descExpanded && descFirstLine && (
            <div className="text-[8px] text-gray-500 dark:text-gray-400 truncate leading-tight mt-0.5">{descFirstLine}</div>
          )}
          {hasChildren && !isTop && !isFocus && !expanded && <div className="text-[8px] text-gray-500 dark:text-gray-400 leading-none">{(childrenList || []).length}개 하위</div>}
        </div>

        {isFocus && (
          <select 
            value={progress || 0} 
            onChange={e => onProgressChange(task.id, Number(e.target.value))} 
            onClick={e => e.stopPropagation()} 
            onTouchStart={e => e.stopPropagation()} 
            className="ml-1 text-[9px] bg-purple-50 dark:bg-gray-700 border border-purple-200 dark:border-gray-500 text-purple-700 dark:text-purple-300 rounded px-0.5 outline-none font-bold z-20"
          >
            {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(v => <option key={v} value={v}>{v}%</option>)}
          </select>
        )}

        <div className="flex items-center gap-0.5 shrink-0 z-20">
          {!isTop && !isFocus ? (
            <>
              {!task.parent_id && setMovingId && (
                <button onTouchStart={e=>e.stopPropagation()} onClick={()=>setMovingId(movingId === task.id ? null : task.id)} className="w-5 h-5 bg-green-500 text-white rounded text-[10px] font-bold">↳</button>
              )}
              <button onTouchStart={e=>e.stopPropagation()} onClick={()=>onComplete(task.id)} className="w-5 h-5 bg-black dark:bg-gray-300 text-white dark:text-black rounded text-[9px] font-bold">✓</button>
              <button onTouchStart={e=>e.stopPropagation()} onClick={()=>onMoveTop(task.id)} className="w-5 h-5 bg-blue-500 text-white rounded text-[9px] font-bold">▲</button>
              {hasChildren && <button onTouchStart={e=>e.stopPropagation()} onClick={()=>onToggle(task.id)} className="w-5 h-5 bg-gray-200 dark:bg-gray-600 dark:text-white rounded text-[8px]">{expanded ? '▲' : '▼'}</button>}
              <button onTouchStart={e=>e.stopPropagation()} onClick={()=>onDelete(task.id)} className="w-5 h-5 bg-gray-100 dark:bg-gray-700 dark:text-white rounded text-[8px]">✕</button>
            </>
          ) : (
            <>
              <button onTouchStart={e=>e.stopPropagation()} onClick={()=>onComplete(task.id)} className="w-5 h-5 bg-black dark:bg-gray-300 text-white dark:text-black rounded text-[9px] font-bold">✓</button>
              <button onTouchStart={e=>e.stopPropagation()} onClick={()=>onMoveDown(task.id)} className="w-5 h-5 bg-gray-100 dark:bg-gray-600 dark:text-white rounded text-[8px]">▼</button>
            </>
          )}
        </div>
      </div>

      {movingId === task.id && validParents && (
        <div className="relative z-30 mt-1 flex gap-1 items-center bg-green-50 dark:bg-green-900/30 p-1 rounded border border-green-200 dark:border-green-800">
          <select 
            onChange={e => onMoveParentConfirm(task.id, e.target.value)} 
            className="flex-1 text-[9px] p-1 rounded border dark:bg-gray-700 dark:text-white outline-none"
            defaultValue=""
          >
            <option value="" disabled>어디의 하위로 보낼까요?</option>
            {validParents?.map(p => <option key={p.id} value={p.id}>{p.content}</option>)}
          </select>
          <button onClick={() => setMovingId(null)} className="px-2 py-1 bg-gray-300 dark:bg-gray-600 text-[9px] rounded text-black dark:text-white">취소</button>
        </div>
      )}

      {hasDesc && descExpanded && (
        <div className="relative z-10 mt-1 ml-6 mr-0.5 p-1.5 rounded bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 select-text">
          <div className="text-[10px] text-gray-800 dark:text-gray-200 whitespace-pre-wrap break-words select-text leading-[1.35]">{task.description}</div>
        </div>
      )}

      {!isTop && !isFocus && expanded && (childrenList || []).length > 0 && (
        <div className="relative z-10 ml-3 pl-2 border-l-2 border-gray-300 dark:border-gray-600 flex flex-col gap-0.5 mt-0.5">
          {childrenList.map(child => (
            <div key={child.id} className="flex items-center justify-between py-0.5 bg-gray-50 dark:bg-gray-900/50 rounded px-1">
              <div className="min-w-0 flex-1 cursor-pointer" onClick={() => { if(child.description) onToggleDesc(child.id); }}>
                <div className="text-[7px] text-gray-400 dark:text-gray-500 truncate">{task?.content} ▸</div>
                <div className="text-[10px] text-gray-800 dark:text-gray-200 truncate">{child?.content}</div>
              </div>
              <div className="flex gap-0.5 ml-1">
                <button onClick={()=>onComplete(child.id)} className="w-5 h-5 bg-black dark:bg-gray-300 text-white dark:text-black rounded text-[8px]">✓</button>
                <button onClick={()=>onMoveTop(child.id)} className="w-5 h-5 bg-blue-500 text-white rounded text-[8px]">▲</button>
              </div>
            </div>
          ))}
        </div>
      )}
      
      {(isTop || isFocus) && (childrenList || []).length > 0 && (
        <div className={`relative z-10 ml-2 pl-1.5 border-l-2 ${isFocus ? 'border-purple-300' : 'border-blue-300'} flex flex-col gap-0.5 mt-0.5`}>
          <div className={`text-[7px] ${isFocus ? 'text-purple-700 dark:text-purple-400' : 'text-blue-700 dark:text-blue-400'}`}>{childrenList.length}개 하위</div>
          {childrenList.map(ch => (
            <div key={ch.id} className="flex items-center justify-between bg-white/70 dark:bg-gray-800/70 rounded px-1 py-0">
              <span className="text-[9px] text-gray-800 dark:text-gray-200 truncate flex-1">• {ch?.content}</span>
              <button onClick={()=>onComplete(ch.id)} className="ml-1 w-4 h-4 bg-black dark:bg-gray-300 text-white dark:text-black rounded text-[7px]">✓</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TopDrop({ children, isOver }) {
  const { setNodeRef } = useDroppable({ id: "top-container" });
  return <div ref={setNodeRef} className={`rounded-lg border border-dashed p-1 min-h-[50px] transition-colors ${isOver ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-900/20' : 'border-gray-300 dark:border-gray-600'}`}>{children}</div>;
}

function FocusDrop({ children, isOver }) {
  const { setNodeRef } = useDroppable({ id: "focus-container" });
  return <div ref={setNodeRef} className={`rounded-lg border border-dashed p-1 min-h-[50px] transition-colors ${isOver ? 'border-purple-500 bg-purple-50/50 dark:bg-purple-900/20' : 'border-purple-300 dark:border-purple-700'}`}>{children}</div>;
}


// ==========================================
// [v1.25.0] 수집함 — 붙여넣기 → (AI 추출 | 로컬 분류) → 최종 선택만 Todoist
// 원칙: (1) 후보 단계에서는 Todoist로 보내지 않음. 사용자가 체크한 것만 전송
// (2) 후보는 이 기기 localStorage에만 저장
// (3) ✨ AI로 할 일 추출을 누를 때만 붙여넣은 텍스트가 Gemini(서버)로 전송되고,
//     실패하거나 키가 없으면 로컬 규칙(localClassify)으로 폴백한다. 자료 수집은 triage-forge 담당.
const INBOX_LS_ITEMS = "inbox_items_v1";
const INBOX_LS_ARCHIVE = "inbox_archive_v1";
const inboxLoad = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const inboxSave = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

// [v1.25.0] 캡처 이미지 → Gemini inlineData(base64). 이미지 자체는 저장하지 않고 분석 직후 버린다.
const AI_IMAGE_MAX = 4;
const AI_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const readImageFile = (file) => new Promise((resolve, reject) => {
  if (!file || !/^image\//.test(file.type || "")) { reject(new Error("이미지 파일만 올릴 수 있어요.")); return; }
  if (file.size > AI_IMAGE_MAX_BYTES) { reject(new Error("이미지가 너무 커요. 8MB 이하로 올려 주세요.")); return; }
  const reader = new FileReader();
  reader.onerror = () => reject(new Error("이미지를 읽지 못했어요."));
  reader.onload = () => {
    const dataUrl = String(reader.result || "");
    const comma = dataUrl.indexOf(",");
    if (comma === -1) { reject(new Error("이미지를 읽지 못했어요.")); return; }
    resolve({
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: file.name || "캡처",
      mimeType: (file.type || dataUrl.slice(5, comma).split(";")[0] || "image/png").toLowerCase(),
      data: dataUrl.slice(comma + 1),
      dataUrl,
      size: file.size || 0
    });
  };
  reader.readAsDataURL(file);
});

// ==========================================
// [v1.25.1] 📋 클립보드 사진 붙여넣기 — 복사해 둔 스크린샷을 📷 사진 선택과 같은 검증(4장·8MB)으로 첨부한다.
// navigator.clipboard.read()가 없거나 권한이 거부되거나 이미지가 없으면 같은 안내 문구로 알린다.
// ==========================================
export const PASTE_IMAGE_EMPTY_MSG = "클립보드에 복사된 이미지가 없거나 브라우저가 차단했어요. 입력창을 길게 눌러 붙여넣기하거나 사진 선택을 이용해 주세요.";

const imageExt = (type) => {
  const sub = String(type || "").split("/")[1] || "png";
  return sub.split("+")[0].split(";")[0].replace(/^jpeg$/, "jpg") || "png";
};

// Blob → 이름이 붙은 이미지 File (이름이 없으면 목록에 "캡처"로만 보인다)
export const imageFileFromBlob = (blob, type, idx = 0) => {
  const mime = String(blob?.type || type || "image/png");
  const name = `clipboard-${Date.now()}-${idx}.${imageExt(mime)}`;
  try {
    return new File([blob], name, { type: mime, lastModified: Date.now() });
  } catch {
    try { return Object.assign(blob, { name }); } catch { return blob; }
  }
};

// clipboard.read() 결과(ClipboardItem[]) → image/* 파일만
export const imagesFromClipboardItems = async (items) => {
  const out = [];
  for (const item of Array.from(items || [])) {
    const type = Array.from(item?.types || []).find(t => /^image\//i.test(String(t)));
    if (!type || typeof item?.getType !== "function") continue;
    try {
      const blob = await item.getType(type);
      if (blob) out.push(imageFileFromBlob(blob, type, out.length));
    } catch { /* 이 항목만 건너뛴다 */ }
  }
  return out;
};

export const readClipboardImages = async (clipboard) => {
  const cb = clipboard || (typeof navigator !== "undefined" ? navigator.clipboard : null);
  if (!cb || typeof cb.read !== "function") return { files: [], reason: "unsupported" };
  let items;
  try {
    items = await cb.read();
  } catch (e) {
    return { files: [], reason: String(e?.name || "denied") };
  }
  const files = await imagesFromClipboardItems(items);
  return { files, reason: files.length ? "ok" : "empty" };
};

// 붙여넣기 이벤트의 clipboardData → image/* 파일만 (글 붙여넣기는 건드리지 않는다)
export const imageFilesFromDataTransfer = (dt) => {
  if (!dt) return [];
  const fromFiles = Array.from(dt.files || []).filter(f => f && /^image\//i.test(String(f.type || "")));
  if (fromFiles.length) return fromFiles;
  return Array.from(dt.items || [])
    .filter(it => it && it.kind === "file" && /^image\//i.test(String(it.type || "")))
    .map(it => { try { return it.getAsFile(); } catch { return null; } })
    .filter(Boolean);
};

const extractDeadline = (s) => {
  if (!s) return "";
  const year = new Date().getFullYear();
  const m1 = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m1) return `${m1[1]}-${String(m1[2]).padStart(2, "0")}-${String(m1[3]).padStart(2, "0")}`;
  const m2 = s.match(/(\d{1,2})월\s*(\d{1,2})일/);
  if (m2) return `${year}-${String(m2[1]).padStart(2, "0")}-${String(m2[2]).padStart(2, "0")}`;
  const m3 = s.match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})/i);
  if (m3) {
    const mon = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" }[m3[1].toLowerCase().slice(0, 3)];
    return `${year}-${mon}-${String(m3[2]).padStart(2, "0")}`;
  }
  if (/모레/.test(s)) return "모레";
  if (/내일/.test(s)) return "내일";
  return "";
};

const localClassify = (source, text) => {
  const body = text || "";
  const deadline = extractDeadline(body);
  const urgent = /suspend|verify|payment failed|expire|security alert|정지|인증|결제 실패|만료|보안|expired|action required/i.test(body);
  if (/광고|unsubscribe|프로모션|세일|할인|newsletter|promotion/i.test(body)) {
    return { category: "trash", taskTitle: "", taskDesc: "", deadline: "", priority: "low", reason: "광고/프로모션 패턴" };
  }
  if (source === "youtube" && !deadline) {
    return { category: "task", taskTitle: body.slice(0, 80), taskDesc: body, deadline: "", priority: "normal", reason: "시청할 영상 후보" };
  }
  if (urgent || deadline || /까지|해야|해주세요|확인/.test(body)) {
    return {
      category: "task",
      taskTitle: body.split("\n")[0].slice(0, 60),
      taskDesc: body.slice(0, 300),
      deadline,
      priority: urgent ? "high" : "normal",
      reason: urgent ? "중요 알림 키워드 감지" : "마감/요청 표현 감지"
    };
  }
  return { category: "later", taskTitle: "", taskDesc: body.slice(0, 300), deadline: "", priority: "normal", reason: "수동 검토 필요" };
};

const INBOX_CATS = [["trash", "🗑️ 버릴 것"], ["task", "✅ 할 일"], ["info", "📚 정보"], ["doc", "📄 문서"], ["later", "⏳ 나중에"]];
const catLabel = (c) => (INBOX_CATS.find(x => x[0] === c) || [])[1] || "";

export function InboxTab({ onToast, onSent, geminiKey = "" }) {
  const [sourceFilter, setSourceFilter] = useState("all");
  const [catFilter, setCatFilter] = useState("all");
  const [items, setItems] = useState(() => inboxLoad(INBOX_LS_ITEMS, []));
  const [archive, setArchive] = useState(() => inboxLoad(INBOX_LS_ARCHIVE, []));
  const [selected, setSelected] = useState(new Set());
  const [expandedId, setExpandedId] = useState(null);
  const [pasteText, setPasteText] = useState("");
  const [pasteSource, setPasteSource] = useState("kakao");
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [images, setImages] = useState([]); // [{id,name,mimeType,data,dataUrl,size}] — 메모리에만 있음
  const [imgReading, setImgReading] = useState(false);
  const [pasteReading, setPasteReading] = useState(false);
  const [listening, setListening] = useState(false);
  const recogRef = useRef(null);
  const voiceBaseRef = useRef("");

  useEffect(() => inboxSave(INBOX_LS_ITEMS, items), [items]);
  useEffect(() => inboxSave(INBOX_LS_ARCHIVE, archive), [archive]);

  const toast = (m) => { if (onToast) onToast(m); else alert(m); };

  // AI가 뽑은 후보는 이미 분류가 끝난 상태라 로컬 규칙(localClassify)을 다시 적용하지 않는다.
  const addAiItems = (aiItems) => {
    setItems(p => [...aiItems, ...p]);
    return aiItems.length;
  };

  const addItems = (rawList, { silent = false } = {}) => {
    const base = rawList.map((r, i) => {
      const rawText = r.rawText || `${r.title || ""}\n${r.body || ""}`;
      return {
        id: `inbox_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
        source: r.source || "email",
        slot: "",
        title: r.title || "",
        from: r.from || "",
        date: r.date || "",
        snippet: r.snippet || "",
        body: r.body || "",
        rawText,
        url: r.url || "",
        gmailId: "",
        category: "later",
        taskTitle: "",
        taskDesc: "",
        deadline: "",
        priority: "normal",
        reason: "",
        status: "candidate",
        createdAt: new Date().toISOString()
      };
    });
    const merged = base.map(b => {
      const c = localClassify(b.source, b.rawText || b.title || "");
      return { ...b, ...c, isImportantAlert: c.priority === "high" };
    });
    setItems(p => [...merged, ...p]);
    if (!silent) toast(`후보 ${merged.length}개를 만들었어요. 체크한 것만 할 일로 보내요.`);
    return merged.length;
  };

  // 붙여넣은 텍스트 → 로컬 규칙 후보 원재료 (AI 실패 시 폴백에도 같은 경로를 쓴다)
  const buildPasteRawList = (text) => {
    if (pasteSource === "youtube") {
      const lines = text.split("\n").map(s => s.trim()).filter(Boolean);
      return lines.map(l => ({ source: "youtube", title: l, body: l, rawText: l, url: l.startsWith("http") ? l : "" }));
    }
    if (pasteSource === "kakao") {
      const chunks = text.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
      return chunks.map(c => ({ source: "kakao", title: c.split("\n")[0].slice(0, 60), body: c, rawText: c }));
    }
    return [{ source: "email", title: text.split("\n")[0].slice(0, 80), body: text, rawText: text }];
  };

  const handlePaste = () => {
    if (!pasteText.trim()) { toast("붙여넣을 내용을 입력해 주세요."); return; }
    addItems(buildPasteRawList(pasteText));
    setPasteText("");
  };

  // ✨ AI로 할 일 추출 — 텍스트(+캡처 이미지)를 Gemini(gemini-2.5-flash)로 보내 할 일만 뽑는다.
  // 키가 없거나 호출이 실패하면 기존 로컬 규칙 파싱으로 폴백한다.
  const runExtraction = async (text, imgs) => {
    if (aiLoading) return;
    const body = String(text || "").trim();
    const shots = (imgs || []).filter(i => i && i.data);
    if (!body && !shots.length) { toast("카톡 대화·메모를 붙여넣거나 캡처 이미지를 올려 주세요."); return; }
    const key = String(geminiKey || "").trim() || (localStorage.getItem("gemini_api_key") || "");
    const imageOnly = !body && shots.length > 0;
    setAiLoading(true);
    try {
      const res = await extractCandidates({
        text: body,
        images: shots.map(i => ({ mimeType: i.mimeType, data: i.data })),
        apiKey: key,
        source: pasteSource,
        localFallback: () => (body ? buildPasteRawList(body) : [])
      });
      if (res.mode === "ai") {
        if (!res.items.length) {
          toast("AI가 실행할 할 일을 찾지 못했어요. (인사·잡담만 있는 것 같아요)\n기기 규칙으로 후보를 만들려면 「할 일 후보 만들기」를 눌러 주세요.");
          return;
        }
        addAiItems(res.items);
        setPasteText("");
        setImages([]);
        toast(`AI가 할 일 ${res.items.length}개를 뽑았어요. 내용을 확인·수정하고 체크한 것만 Todoist로 보내요.`);
        return;
      }
      // 붙여넣은 텍스트는 지우지 않음 — 키를 넣고 다시 시도할 수 있게
      const n = addItems(res.items, { silent: true });
      toast(aiFallbackMessage(res.error, "local", n, { imageOnly }));
    } finally {
      setAiLoading(false);
    }
  };

  const handleAiExtract = () => runExtraction(pasteText, images);

  // 📷 캡처/스크린샷 파일 → 메모리에 올려 두고 분석 시에만 Gemini로 보낸다
  const addImageFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter(f => f && f.type && f.type.startsWith("image/"));
    if (!files.length) { toast("이미지 파일만 올릴 수 있어요. (캡처·스크린샷)"); return; }
    const room = AI_IMAGE_MAX - images.length;
    if (room <= 0) { toast(`이미지는 한 번에 ${AI_IMAGE_MAX}장까지 올릴 수 있어요.`); return; }
    const picked = files.slice(0, room);
    setImgReading(true);
    const ok = [];
    let firstError = "";
    for (const f of picked) {
      try { ok.push(await readImageFile(f)); } catch (e) { if (!firstError) firstError = e.message; }
    }
    setImgReading(false);
    if (ok.length) setImages(p => [...p, ...ok]);
    if (files.length > room) toast(`이미지는 한 번에 ${AI_IMAGE_MAX}장까지예요. ${room}장만 올렸어요.`);
    else if (firstError) toast(firstError);
  };

  // 📋 사진 붙여넣기 — 클립보드의 스크린샷을 읽어 📷 사진 선택과 같은 검증(최대 4장·8MB)으로 목록에 넣는다.
  // 브라우저가 clipboard.read()를 막거나(권한·비보안·미지원) 이미지가 없으면 안내 토스트로 알린다.
  const handlePasteImage = async () => {
    if (pasteReading) return;
    setPasteReading(true);
    try {
      const { files } = await readClipboardImages();
      if (!files.length) { toast(PASTE_IMAGE_EMPTY_MSG); return; }
      await addImageFiles(files);
    } finally {
      setPasteReading(false);
    }
  };

  // 🎤 음성 입력 — Web Speech API(ko-KR). 말이 끝나면 바로 AI 할 일 추출로 이어진다.
  const startVoice = () => {
    const SR = typeof window !== "undefined" ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
    if (!SR) {
      toast("이 브라우저에서는 음성 입력을 지원하지 않아요.\nChrome·Safari 최신 버전을 쓰거나, 아이폰 키보드의 받아쓰기로 입력해 주세요.");
      return;
    }
    if (listening) { try { recogRef.current?.stop(); } catch {} return; }
    try {
      const rec = new SR();
      rec.lang = "ko-KR";
      rec.continuous = false;
      rec.interimResults = true;
      voiceBaseRef.current = pasteText.trim() ? pasteText.replace(/\s*$/, " ") : "";
      let finalText = "";
      rec.onresult = (ev) => {
        let interim = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const t = ev.results[i][0]?.transcript || "";
          if (ev.results[i].isFinal) finalText += t + " ";
          else interim += t;
        }
        setPasteText(`${voiceBaseRef.current}${finalText}${interim}`.replace(/\s+$/, " "));
      };
      rec.onerror = (ev) => {
        setListening(false);
        const code = ev?.error || "";
        if (code === "not-allowed" || code === "service-not-allowed") toast("마이크 권한이 필요해요. 브라우저 설정에서 마이크를 허용해 주세요.");
        else if (code && code !== "aborted" && code !== "no-speech") toast(`음성 입력 오류: ${code}`);
      };
      rec.onend = () => {
        setListening(false);
        const spoken = `${voiceBaseRef.current}${finalText}`.trim();
        setPasteText(spoken);
        if (spoken) runExtraction(spoken, images); // 말한 내용 → 바로 AI 할 일 추출
      };
      recogRef.current = rec;
      rec.start();
      setListening(true);
    } catch (e) {
      setListening(false);
      toast("음성 입력을 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    }
  };

  useEffect(() => () => { try { recogRef.current?.abort?.(); } catch {} }, []);

  const filtered = items.filter(x => {
    if (sourceFilter !== "all" && x.source !== sourceFilter) return false;
    if (catFilter === "important") return !!x.isImportantAlert;
    if (catFilter !== "all" && x.category !== catFilter) return false;
    return true;
  });
  const toggleSel = (id) => setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const setCategory = (id, cat) => setItems(p => p.map(x => x.id === id ? { ...x, category: cat } : x));

  const confirmToTasks = async () => {
    const chosen = items.filter(x => selected.has(x.id) && x.category === "task");
    if (!chosen.length) { toast("할 일로 보낼 후보를 먼저 선택해 주세요. (카테고리가 '할 일'인 것만 이동돼요)"); return; }
    const tok = localStorage.getItem("todoist_token") || "";
    if (!tok) { toast("Todoist 토큰이 없어요. ⚙️ 설정에서 토큰을 먼저 연결해 주세요."); return; }
    setLoading(true);
    const sent = [], failed = [];
    for (const c of chosen) {
      const content = c.taskTitle || c.title || "(제목 없음)";
      const desc = [
        `[수집함 ${c.source}] ${c.taskDesc || c.snippet || ""}`,
        c.rawText ? `원문: ${c.rawText.slice(0, 500)}` : "",
        c.url ? `링크: ${c.url}` : "",
        c.deadline ? `마감: ${c.deadline}` : ""
      ].filter(Boolean).join("\n");
      const due = (/^\d{4}-\d{2}-\d{2}$/.test(c.deadline || "") || c.deadline === "내일" || c.deadline === "모레") ? c.deadline : "today";
      try {
        const r = await fetch(`${PROXY}/api/v1/tasks`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
          body: JSON.stringify({ content, description: desc, priority: c.priority === "high" ? 4 : 1, due_string: due, due_lang: "ko" })
        });
        if (r.ok) sent.push(c); else failed.push(content);
      } catch { failed.push(content); }
    }
    setArchive(p => [...sent.map(c => ({ ...c, status: "sent_to_todoist" })), ...p]);
    const removed = new Set(sent.map(c => c.id));
    setItems(p => p.filter(x => !removed.has(x.id)));
    setSelected(s => { const n = new Set(s); removed.forEach(id => n.delete(id)); return n; });
    setLoading(false);
    const parts = [];
    if (sent.length) parts.push(`${sent.length}개를 Todoist로 보냈어요 (마감 오늘 → 오늘 풀에 나타나요).`);
    if (failed.length) parts.push(`${failed.length}개는 보내지 못했어요: ${failed.join(", ").slice(0, 80)}`);
    toast(parts.join("\n"));
    if (sent.length && onSent) onSent();
  };

  const removeSelected = () => {
    const chosen = items.filter(x => selected.has(x.id));
    if (!chosen.length) { toast("지울 후보를 먼저 선택해 주세요."); return; }
    setItems(p => p.filter(x => !selected.has(x.id)));
    setSelected(new Set());
    toast(`${chosen.length}개 후보를 이 기기에서 지웠어요. (Todoist와는 무관해요)`);
  };

  return (
    <div className="flex-1 overflow-auto p-2 flex flex-col gap-2 bg-gray-50 dark:bg-gray-950">
      <div className="bg-white dark:bg-gray-800 rounded-lg border dark:border-gray-700 p-2 text-[11px]">
        <div className="font-bold">📥 받은 일 정리함</div>
        <div className="text-gray-500 dark:text-gray-400 text-[10px] mt-0.5">카톡·메일을 붙여넣으면 할 일 후보만 뽑아요. 체크한 것만 Todoist로 보내고, 마감은 오늘로 넣어서 바로 「오늘 풀」에 떠요.</div>
        <div className="text-gray-400 dark:text-gray-500 text-[10px] mt-1">유튜브·아이디어 자료 수집은 triage-forge 저장고에서 해요. 직접 분류는 이 기기 규칙으로 돌아가고, ✨ AI로 할 일 추출을 눌렀을 때만 붙여넣은 텍스트·이미지가 Gemini로 전송돼요. 후보는 이 기기에만 저장돼요.</div>
      </div>

      <div
        className="bg-white dark:bg-gray-800 rounded-lg border dark:border-gray-700 p-2 outline-none focus:border-blue-400"
        tabIndex={0}
        aria-label="붙여넣기·이미지 영역"
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); addImageFiles(e.dataTransfer?.files); }}
        onPaste={e => {
          const files = imageFilesFromDataTransfer(e.clipboardData);
          if (!files.length) return; // 글은 기본 붙여넣기 동작을 그대로 둔다
          e.preventDefault();
          addImageFiles(files);
        }}
      >
        <div className="flex flex-wrap gap-1 text-[10px]">
          <select value={pasteSource} onChange={e => setPasteSource(e.target.value)} className="border rounded px-1 py-1 dark:bg-gray-900 dark:border-gray-600">
            <option value="kakao">💬 카톡 붙여넣기</option>
            <option value="email">📧 이메일 붙여넣기</option>
            <option value="youtube">▶ 유튜브 링크 붙여넣기</option>
          </select>
          <button onClick={handlePaste} disabled={aiLoading} className="px-2 py-1 rounded bg-purple-600 text-white disabled:opacity-50">할 일 후보 만들기</button>
          <button onClick={handleAiExtract} disabled={aiLoading} className="px-2 py-1 rounded bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-bold disabled:opacity-50">
            {aiLoading ? "⏳ AI가 읽는 중…" : "✨ AI로 할 일 추출"}
          </button>
        </div>
        <textarea
          value={pasteText}
          onChange={e => setPasteText(e.target.value)}
          onPaste={e => {
            const files = imageFilesFromDataTransfer(e.clipboardData);
            if (!files.length) return;
            e.preventDefault();
            e.stopPropagation(); // 영역(onPaste)에서 같은 이미지를 또 붙이지 않도록
            addImageFiles(files);
          }}
          placeholder={pasteSource === "kakao" ? "카톡에서 필요한 부분만 복사해서 붙여넣으세요. AI는 인사·잡담을 빼고 실제 할 일만 뽑아요." : pasteSource === "youtube" ? "유튜브 링크를 줄마다 하나씩 붙여넣으세요." : "메일 본문을 붙여넣으세요. 마감일 표현을 찾아 후보로 만들어요."}
          className="w-full mt-1 border rounded p-2 text-[11px] h-20 resize-none dark:bg-gray-900 dark:border-gray-600 outline-none"
        />

        <div className="flex flex-wrap gap-1 items-center mt-1 text-[10px]">
          <label className="px-2 py-1 rounded bg-gray-100 dark:bg-gray-700 cursor-pointer font-medium">
            📷 캡처·이미지 선택
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={e => { addImageFiles(e.target.files); e.target.value = ""; }}
            />
          </label>
          <button
            onClick={handlePasteImage}
            disabled={aiLoading || imgReading || pasteReading}
            title="복사한 스크린샷을 바로 첨부"
            className="px-2 py-1 rounded bg-gray-100 dark:bg-gray-700 font-medium disabled:opacity-50"
          >
            {pasteReading ? "📋 붙여넣는 중…" : "📋 사진 붙여넣기"}
          </button>
          <button onClick={startVoice} disabled={aiLoading} className={`px-2 py-1 rounded font-medium disabled:opacity-50 ${listening ? "bg-red-100 text-red-600 border border-red-200 animate-pulse" : "bg-gray-100 dark:bg-gray-700"}`}>
            {listening ? "🔴 듣고 있어요… (누르면 멈춤)" : "🎤 음성 입력"}
          </button>
          {imgReading && <span className="text-gray-500">이미지 읽는 중…</span>}
          {!imgReading && <span className="text-gray-400">이미지는 끌어다 놓거나 붙여넣어도 돼요.</span>}
        </div>

        {images.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {images.map(img => (
              <div key={img.id} className="relative">
                <img src={img.dataUrl} alt={img.name} className="w-12 h-12 object-cover rounded border dark:border-gray-600" />
                <button onClick={() => setImages(p => p.filter(x => x.id !== img.id))} title="이미지 빼기" className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-black text-white text-[8px] leading-none">✕</button>
              </div>
            ))}
          </div>
        )}
        <div className="text-[10px] text-gray-500 mt-1">원문은 이 기기에만 임시 저장돼요. AI 추출(텍스트·이미지)은 Gemini(gemini-2.5-flash)로 전송되고, 이미지는 분석 직후 버려요.</div>
      </div>

      <div className="flex flex-wrap gap-1 text-[10px]">
        {[["all", "전체"], ["kakao", "카톡"], ["email", "이메일"], ["youtube", "유튜브"]].map(([v, l]) => (
          <button key={v} onClick={() => setSourceFilter(v)} className={`px-2 py-1 rounded ${sourceFilter === v ? "bg-black text-white dark:bg-white dark:text-black" : "bg-white dark:bg-gray-800 border dark:border-gray-700"}`}>{l}</button>
        ))}
        <button onClick={() => setCatFilter("important")} className={`px-2 py-1 rounded ${catFilter === "important" ? "bg-red-600 text-white" : "bg-white dark:bg-gray-800 border dark:border-gray-700"}`}>🚨 중요 알림만</button>
        <select value={catFilter} onChange={e => setCatFilter(e.target.value)} className="border rounded px-1 py-1 dark:bg-gray-900">
          <option value="all">카테고리 전체</option>
          <option value="important">🚨 중요 알림만</option>
          {INBOX_CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>

      <div className="flex gap-1">
        <button onClick={confirmToTasks} disabled={loading} className="flex-1 py-2 rounded bg-blue-600 text-white text-[11px] font-bold">{loading ? "보내는 중…" : `✅ 선택한 할 일 → Todoist (${items.filter(x => selected.has(x.id) && x.category === "task").length})`}</button>
        <button onClick={removeSelected} disabled={loading} className="px-3 py-2 rounded bg-gray-200 dark:bg-gray-700 text-[11px] font-bold">🗑️ 선택 후보 지우기</button>
      </div>

      <div className="text-[10px] text-gray-500">후보 {filtered.length}개 · 선택 {selected.size}개 · 분류는 참고용이에요. 최종 결정은 직접 체크해 주세요.</div>

      {filtered.map(it => (
        <div key={it.id} className="bg-white dark:bg-gray-800 rounded-lg border dark:border-gray-700 p-2">
          <div className="flex gap-1 items-start">
            <input type="checkbox" checked={selected.has(it.id)} onChange={() => toggleSel(it.id)} className="mt-1" />
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap gap-1 items-center text-[10px]">
                <span>{it.source === "kakao" ? "💬" : it.source === "youtube" ? "▶" : "📧"} {it.source}</span>
                {it.aiExtracted && <span className="bg-purple-100 text-purple-700 px-1 rounded font-bold">✨ AI</span>}
                {it.aiImage && <span className="bg-indigo-100 text-indigo-700 px-1 rounded font-bold">📷 캡처</span>}
                {it.isImportantAlert && <span className="bg-red-100 text-red-700 px-1 rounded font-bold">🚨 중요 · 마감 확인</span>}
                {it.deadline && <span className="bg-blue-100 text-blue-700 px-1 rounded">마감: {it.deadline}</span>}
              </div>
              <div className="font-bold text-[12px] mt-0.5 break-words">{it.taskTitle || it.title || "(제목 없음)"}</div>
              {(it.from || it.date || it.snippet) && <div className="text-[11px] text-gray-500 break-words">{[it.from, it.date, it.snippet].filter(Boolean).join(" · ")}</div>}
              {it.reason && <div className="text-[10px] text-gray-400">분류 근거: {it.reason}</div>}
              <button onClick={() => setExpandedId(expandedId === it.id ? null : it.id)} className="text-[10px] text-blue-600 mt-1">{expandedId === it.id ? "본문 접기 ▲" : "본문 미리보기 보기 ▼"}</button>
              {expandedId === it.id && <div className="mt-1 p-2 bg-gray-50 dark:bg-gray-900 rounded text-[11px] whitespace-pre-wrap break-words max-h-48 overflow-auto">{it.body || it.rawText}</div>}
              {it.url && <a href={it.url} target="_blank" rel="noreferrer" className="text-[10px] text-blue-600 underline block mt-1">원본 링크 열기</a>}
            </div>
          </div>
          <div className="flex gap-1 mt-1 text-[10px]">
            {INBOX_CATS.map(([c, l]) => (
              <button key={c} onClick={() => setCategory(it.id, c)} className={`px-1.5 py-0.5 rounded ${it.category === c ? "bg-black text-white dark:bg-white dark:text-black" : "bg-gray-100 dark:bg-gray-700"}`}>{l}</button>
            ))}
          </div>
        </div>
      ))}

      {filtered.length === 0 && <div className="text-center text-gray-400 text-[11px] py-6">아직 후보가 없어요. 카톡이나 메일을 붙여넣어 시작해 보세요.</div>}

      <div className="bg-white dark:bg-gray-800 rounded-lg border dark:border-gray-700 p-2 text-[10px]">
        <div className="font-bold">📚 보관함 (정보 / 문서 / 보낸 할 일)</div>
        <div className="text-gray-500">{archive.length}개 · 보낸 할 일과 정보/문서는 여기서 확인해요.</div>
        {archive.slice(0, 10).map(a => (
          <div key={a.id} className="border-t dark:border-gray-700 py-1 truncate">{catLabel(a.category)} · {a.taskTitle || a.title} · {a.status}</div>
        ))}
      </div>
    </div>
  );
}


// ==========================================
// [v1.25.1] [컴포넌트] 연동 설정 — 토큰·키마다 "어느 서비스의 어떤 용도"인지 굵은 라벨 + 짧은 안내
// ==========================================
export function SettingsPanel({
  tmpToken = "", setTmpToken, onSaveToken,
  gcalClientId = "", setGcalClientId, onSaveGcalClientId, onGoogleLogin,
  geminiKey = "", setGeminiKey, onSaveGeminiKey
}) {
  const label = "text-[10px] font-bold text-gray-800 dark:text-gray-100 leading-tight";
  const purpose = "font-semibold text-gray-500 dark:text-gray-400";
  const hint = "text-[9px] text-gray-500 dark:text-gray-400 leading-snug";
  const input = "flex-1 px-2 py-1 rounded border text-[10px] dark:border-gray-600 dark:bg-gray-700 dark:text-white outline-none";
  return (
    <div className="p-2 bg-gray-50 dark:bg-gray-800 border-b flex flex-col gap-2 transition-colors">
      <div className="text-[9px] text-gray-500 font-bold ml-1">연동 설정 · 키는 이 기기 브라우저에만 저장돼요</div>

      <div className="flex flex-col gap-0.5">
        <label htmlFor="set-todoist-token" className={label}>
          🔑 Todoist API 토큰 <span className={purpose}>(할 일 불러오기·추가·완료 동기화)</span>
        </label>
        <div className={hint}>Todoist → 설정 → 연동 → API 토큰을 복사해 붙여넣으세요. 「오늘 풀」·Top3·✓ 완료가 이 토큰으로 움직여요.</div>
        <div className="flex gap-1">
          <input
            id="set-todoist-token"
            type="password"
            value={tmpToken}
            onChange={e => setTmpToken && setTmpToken(e.target.value)}
            placeholder="예: a1b2c3d4e5f6… (Todoist가 발급한 API 토큰)"
            className={`${input} focus:border-blue-500`}
          />
          <button onClick={onSaveToken} className="bg-black text-white px-2 py-1 rounded text-[10px] font-medium">저장</button>
        </div>
      </div>

      <div className="flex flex-col gap-0.5">
        <label htmlFor="set-gcal-client-id" className={label}>
          📅 Google Client ID <span className={purpose}>(구글 캘린더 읽기 전용 로그인)</span>
        </label>
        <div className={hint}>Google Cloud Console에서 만든 OAuth 클라이언트 ID를 넣고 「구글로그인」을 누르면 오늘 일정만 읽어와요. (선택)</div>
        <div className="flex gap-1">
          <input
            id="set-gcal-client-id"
            type="text"
            value={gcalClientId}
            onChange={e => setGcalClientId && setGcalClientId(e.target.value)}
            onBlur={() => onSaveGcalClientId && onSaveGcalClientId()}
            placeholder="예: 1234567890-abc.apps.googleusercontent.com"
            className={`${input} focus:border-blue-500`}
          />
          <button onClick={onGoogleLogin} className="bg-blue-600 text-white px-2 py-1 rounded text-[10px] font-medium">구글로그인</button>
        </div>
      </div>

      <div className="flex flex-col gap-0.5 mt-1 border-t dark:border-gray-700 pt-2">
        <label htmlFor="set-gemini-key" className={label}>
          ✨ Gemini API 키 <span className={purpose}>(카톡·사진·음성 AI 할 일 추출)</span>
        </label>
        <div className={hint}>Google AI Studio(aistudio.google.com)에서 발급해요. 수집함의 「✨ AI로 할 일 추출」을 누를 때만 사용돼요. (선택)</div>
        <div className="flex gap-1">
          <input
            id="set-gemini-key"
            type="password"
            value={geminiKey}
            onChange={e => setGeminiKey && setGeminiKey(e.target.value)}
            placeholder="예: AIza… (Gemini API 키)"
            className={`${input} focus:border-purple-500`}
          />
          <button onClick={onSaveGeminiKey} className="bg-purple-600 text-white px-2 py-1 rounded text-[10px] font-medium">저장</button>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// [메인] 앱 컨트롤러
// ==========================================
export default function App() {
  const [isLoaded, setIsLoaded] = useState(false);
  const [tasks, setTasks] = useState([]);
  
  // 방어 코드: 로컬스토리지 데이터가 손상되어도 항상 배열 보장
  const [top3Ids, setTop3Ids] = useState(() => safeParse("top3Ids", []));
  const [poolOrder, setPoolOrder] = useState(() => safeParse("poolOrder", []));
  const [focusTasks, setFocusTasks] = useState(() => safeParse("focusTasks", [])); 
  
  const [logs, setLogs] = useState(() => safeParse("completed_logs", []));
  const [token, setToken] = useState(() => localStorage.getItem("todoist_token") || "");
  
  const [gcalClientId, setGcalClientId] = useState(() => localStorage.getItem("gcal_client_id") || "");
  const [gcalToken, setGcalToken] = useState(() => localStorage.getItem("gcal_token") || "");
  const [gcalEvents, setGcalEvents] = useState([]);

  const [activeTab, setActiveTab] = useState("today");
  const [expandedIds, setExpandedIds] = useState(new Set());
  const [descExpandedIds, setDescExpandedIds] = useState(new Set());
  const [dark, setDark] = useState(() => localStorage.getItem("dark") === "true");
  const [movingId, setMovingId] = useState(null); 
  
  const [birthYear, setBirthYear] = useState("");
  const [memoLifetime, setMemoLifetime] = useState("");
  const [memo10years, setMemo10years] = useState("");
  const [memoThisYear, setMemoThisYear] = useState("");

  const [newContent, setNewContent] = useState("");
  const [newPri, setNewPri] = useState(1);
  const [newParent, setNewParent] = useState("");
  
  const [showToken, setShowToken] = useState(false);
  const [tmpToken, setTmpToken] = useState(() => localStorage.getItem("todoist_token") || "");
  const [completedFromTodoist, setCompletedFromTodoist] = useState([]);
  
  const [activeId, setActiveId] = useState(null);
  const [isOverTop, setIsOverTop] = useState(false);
  const [isOverFocus, setIsOverFocus] = useState(false);

  const [modal, setModal] = useState({ isOpen: false, type: 'alert', message: '', onConfirm: null, onCancel: null });
  const showModal = (options) => setModal({ isOpen: true, type: options.type || 'alert', message: options.message, defaultValue: options.defaultValue, onConfirm: (val) => { setModal(p => ({ ...p, isOpen: false })); if(options.onConfirm) options.onConfirm(val); }, onCancel: () => { setModal(p => ({ ...p, isOpen: false })); if(options.onCancel) options.onCancel(); }});

  const [geminiKey, setGeminiKey] = useState(() => localStorage.getItem("gemini_api_key") || "");
  
  const lastRefreshRef = useRef(0); // 복귀/포커스 새로고침 쿨다운

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } })
  );

  const taskMap = useMemo(() => {
    const m = {};
    if (tasks && Array.isArray(tasks)) {
      tasks.forEach(t => m[t.id] = t);
    }
    return m;
  }, [tasks]);

  const dateInfo = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate();
    const dayIdx = now.getDay();
    const week = ["일", "월", "화", "수", "목", "금", "토"][dayIdx];
    const key = `${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const holiday = HOLIDAYS_2026[key];
    let weekColor = "text-gray-900 dark:text-white", labelColor = "text-blue-600", label = "";
    if (holiday) { weekColor = "text-red-600"; labelColor = "text-red-600"; label = `[${holiday}]`; }
    else if (dayIdx === 6) { weekColor = "text-blue-600 dark:text-blue-400"; label = "[주말]"; }
    else if (dayIdx === 0) { weekColor = "text-red-600 dark:text-red-400"; label = "[주말]"; }
    else { label = "[평일]"; }
    return { dateText: `${y}년 ${m}월${d}일`, weekText: `(${week})`, weekColor, label, labelColor };
  }, []);

  useEffect(() => {
    try {
      const hash = window.location.hash;
      if (hash && hash.includes("access_token")) {
        const params = new URLSearchParams(hash.substring(1));
        const gtoken = params.get("access_token");
        if (gtoken) {
          localStorage.setItem("gcal_token", gtoken);
          setGcalToken(gtoken);
          window.location.hash = "";
        }
      }
    } catch (e) {
      console.warn("Hash Parsing Error:", e);
    }
  }, []);

  useEffect(() => {
    if (!gcalToken) return;
    const fetchGcal = async () => {
      const start = new Date(); start.setHours(0,0,0,0);
      const end = new Date(); end.setHours(23,59,59,999);
      try {
        const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${start.toISOString()}&timeMax=${end.toISOString()}&singleEvents=true&orderBy=startTime`, {
          headers: { Authorization: `Bearer ${gcalToken}` }
        });
        if (res.status === 401) { 
          setGcalToken(""); localStorage.removeItem("gcal_token"); return;
        }
        const data = await res.json();
        setGcalEvents((data?.items || []).slice(0, 3));
      } catch (e) { console.warn("Google Calendar Fetch Error:", e); }
    }
    fetchGcal();
  }, [gcalToken]);

  const loginGoogle = () => {
    if (!gcalClientId) { showModal({ message: "구글 클라이언트 ID를 먼저 입력해주세요." }); return; }
    try {
      const redirect = window.location.origin + window.location.pathname;
      window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${gcalClientId}&redirect_uri=${encodeURIComponent(redirect)}&response_type=token&scope=https://www.googleapis.com/auth/calendar.readonly`;
    } catch (e) {
      showModal({ message: "로그인 리디렉션을 지원하지 않는 환경입니다." });
    }
  };

  const saveToSupabase = async (payload) => {
    if (!SUPABASE_URL || SUPABASE_URL === "YOUR_SUPABASE_URL") return;
    try {
      await fetch(`${SUPABASE_URL}/rest/v1/daily_todo_settings?id=eq.1`, {
        method: "PATCH", headers: SUPABASE_HEADERS, body: JSON.stringify(payload)
      });
    } catch(e) { console.error("Supabase Save Error:", e); }
  };

  const fetchSupabaseSettings = async () => {
    if (!SUPABASE_URL || SUPABASE_URL === "YOUR_SUPABASE_URL") return;
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/daily_todo_settings?id=eq.1`, { headers: SUPABASE_HEADERS });
      const data = await res.json();
      if (data && Array.isArray(data) && data.length > 0) {
        const row = data[0];
        // 서버에서 받아온 데이터가 배열일 때만 덮어쓰기 (Script error 철벽 방어)
        if (Array.isArray(row.top3_ids)) setTop3Ids(row.top3_ids);
        if (Array.isArray(row.pool_order)) setPoolOrder(row.pool_order);
        if (Array.isArray(row.focus_tasks)) setFocusTasks(row.focus_tasks.filter(f => f && f.id).map(f => ({ id: f.id, progress: typeof f.progress === "number" ? f.progress : 10 })));
        
        if (row.birth_year) setBirthYear(row.birth_year);
        if (row.memo_lifetime) setMemoLifetime(row.memo_lifetime);
        if (row.memo_10years) setMemo10years(row.memo_10years);
        if (row.memo_this_year) setMemoThisYear(row.memo_this_year);
      }
    } catch(e) { console.error("Supabase Load Error:", e); }
  };

  useEffect(() => { fetchSupabaseSettings().then(() => setIsLoaded(true)); }, []);
  useEffect(() => { if (!isLoaded) return; localStorage.setItem("top3Ids", JSON.stringify(top3Ids || [])); saveToSupabase({ top3_ids: top3Ids || [] }); }, [top3Ids, isLoaded]);
  useEffect(() => { if (!isLoaded) return; localStorage.setItem("poolOrder", JSON.stringify(poolOrder || [])); saveToSupabase({ pool_order: poolOrder || [] }); }, [poolOrder, isLoaded]);
  useEffect(() => { if (!isLoaded) return; localStorage.setItem("focusTasks", JSON.stringify(focusTasks || [])); saveToSupabase({ focus_tasks: focusTasks || [] }); }, [focusTasks, isLoaded]);
  useEffect(() => { localStorage.setItem("completed_logs", JSON.stringify(logs || [])); }, [logs]);
  
  useEffect(() => {
    localStorage.setItem("dark", String(dark));
    if (dark) document.documentElement.classList.add("dark");
    else document.documentElement.classList.remove("dark");
  }, [dark]);

  const getChildren = (pid) => (tasks || []).filter(t => t.parent_id === pid);

  const fetchTasks = async (tok) => {
    const useToken = tok || tmpToken || token || localStorage.getItem("todoist_token") || "";
    if (!useToken) return;
    try {
      const res = await fetch(`${PROXY}/api/v1/tasks/filter?query=today%20|%20overdue`, { headers: { Authorization: `Bearer ${useToken}` } });
      if (!res.ok) return;
      const data = await res.json();
      const todays = data.results || data.tasks || data || [];
      const childResults = await Promise.all((todays || []).map(async t => {
        try {
          const r = await fetch(`${PROXY}/api/v1/tasks?parent_id=${t.id}`, { headers: { Authorization: `Bearer ${useToken}` } });
          const d = await r.json(); return d.results || d.tasks || (Array.isArray(d) ? d : []);
        } catch { return []; }
      }));
      const merged = {};
      [...(todays || []), ...childResults.flat()].forEach(t => { merged[t.id] = t; });
      let all = Object.values(merged);
      setTasks(all);
    } catch(e) { console.warn("불러오기 에러: " + e.message); }
  };

  const fetchCompleted = async () => {
    if (!token) return;
    try {
      const since = new Date(Date.now() - 7 * 86400000).toISOString();
      const res = await fetch(`${PROXY}/api/v1/completed/get_all?since=${encodeURIComponent(since)}&limit=100`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      setCompletedFromTodoist(data?.items || []);
    } catch {}
  };

  useEffect(() => { if (token) fetchTasks(token); }, [token]);
  useEffect(() => { if (activeTab === "history") fetchCompleted(); }, [activeTab]);

  // 앱 복귀(visibilitychange) · 창 포커스 시 자동 새로고침 — triage-forge에서 방금 보낸 할 일이
  // 「오늘 풀」에 바로 뜨도록. 중복 호출을 막기 위해 7초 쿨다운, 토큰이 있을 때만.
  useEffect(() => {
    const maybeRefresh = () => {
      if (document.visibilityState !== "visible") return;
      const useToken = token || localStorage.getItem("todoist_token") || "";
      if (!useToken) return;
      const now = Date.now();
      if (now - lastRefreshRef.current < 7000) return;
      lastRefreshRef.current = now;
      fetchTasks(useToken);
    };
    document.addEventListener("visibilitychange", maybeRefresh);
    window.addEventListener("focus", maybeRefresh);
    return () => {
      document.removeEventListener("visibilitychange", maybeRefresh);
      window.removeEventListener("focus", maybeRefresh);
    };
  }, [token, tmpToken]);

  const getTop3GroupCount = () => {
    const s = new Set();
    (top3Ids || []).forEach(id => { const t = taskMap[id]; if(t) s.add(getRootId(t, taskMap)); });
    return s.size;
  };
  
  const moveToTop = (id) => {
    const t = taskMap[id]; if (!t) return;
    const root = getRootId(t, taskMap);
    if (getTop3GroupCount() >= 3) { showModal({ message: "Top3 그룹은 최대 3개까지만 등록할 수 있습니다." }); return; }
    setTop3Ids(p => [...(p || []), id]);
    setFocusTasks(p => (p || []).filter(x => x.id !== id && x.id !== root));
    setPoolOrder(p => (p || []).filter(x => x !== id && x !== root));
  };
  
  const moveToFocus = (id) => {
    const t = taskMap[id]; if (!t) return;
    const root = getRootId(t, taskMap);
    if (focusTasks && focusTasks.length >= 5) { showModal({ message: "집중업무는 최대 5개까지만 등록할 수 있습니다." }); return; }
    if (!(focusTasks || []).find(f => f.id === id)) {
      setFocusTasks(p => [...(p || []), { id, progress: 10 }]);
      setTop3Ids(p => (p || []).filter(x => x !== id && x !== root));
      setPoolOrder(p => (p || []).filter(x => x !== id && x !== root));
    }
  };

  const moveDown = (id) => {
    setTop3Ids(p => (p || []).filter(x => x !== id));
    setPoolOrder(p => [id, ...(p || [])]);
  };
  
  const moveDownFromFocus = (id) => {
    setFocusTasks(p => (p || []).filter(x => x.id !== id));
    setPoolOrder(p => [id, ...(p || [])]);
  };

  const deleteLocal = (id) => {
    const toRemove = new Set([id]);
    (tasks || []).forEach(t => { if (t.parent_id === id) toRemove.add(t.id); });
    setTasks(p => (p || []).filter(t => !toRemove.has(t.id)));
    setTop3Ids(p => (p || []).filter(t => !toRemove.has(t)));
    setFocusTasks(p => (p || []).filter(t => !toRemove.has(t.id)));
    setPoolOrder(p => (p || []).filter(t => !toRemove.has(t)));
  };

  // ✕ 삭제: 확인 후 Todoist에서 실제로 지운다(기존에는 화면에서만 지워 새로고침하면 되살아났음)
  const deleteTask = (id) => {
    const t = taskMap[id];
    if (!t) { deleteLocal(id); return; }
    const useToken = token || localStorage.getItem("todoist_token") || "";
    if (!useToken) { showModal({ message: "Todoist 토큰이 없어 삭제할 수 없어요. ⚙️ 설정에서 토큰을 먼저 등록해 주세요." }); return; }
    showModal({
      type: 'confirm',
      message: `"${t.content}"\n\nTodoist에서도 이 할 일을 지울까요?\n(하위 할 일도 함께 지워지고, 되돌릴 수 없어요)`,
      onConfirm: async () => {
        try {
          const res = await fetch(`${PROXY}/api/v1/tasks/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${useToken}` } });
          if (!res.ok) {
            const txt = await res.text().catch(() => "");
            showModal({ message: `삭제하지 못했어요 (${res.status}). Todoist에는 그대로 남아 있습니다.\n${(txt || "").slice(0, 120)}` });
            fetchTasks(useToken); // 서버 상태로 화면 복구
            return;
          }
          deleteLocal(id);
        } catch (e) {
          showModal({ message: "삭제 요청이 실패했어요(네트워크). 잠시 후 다시 시도해 주세요." });
          fetchTasks(useToken); // 서버 상태로 화면 복구
        }
      }
    });
  };

  const completeTask = async (id) => {
    const t = taskMap[id]; if (!t) return;
    const children = getChildren(id);
    const toComplete = children.length ? [t, ...children] : [t];
    try {
      for (const c of toComplete) {
        await fetch(`${PROXY}/api/v1/tasks/${c.id}/close`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      }
    } catch(e) { console.warn(e); }
    const now = new Date();
    const dk = now.toISOString().slice(0, 10);
    setLogs(p => [...toComplete.map(x => ({ id: x.id, content: x.content, completedAt: now.toISOString(), dateKey: dk })), ...(p || [])]);
    const rem = new Set(toComplete.map(x => x.id));
    setTasks(p => (p || []).filter(x => !rem.has(x.id)));
    setTop3Ids(p => (p || []).filter(x => !rem.has(x)));
    setFocusTasks(p => (p || []).filter(x => !rem.has(x.id)));
    setPoolOrder(p => (p || []).filter(x => !rem.has(x)));
  };

  const moveTaskToParent = async (taskId, newParentId) => {
    const t = taskMap[taskId]; if (!t) return;
    setMovingId(null);
    const useToken = token || localStorage.getItem("todoist_token") || "";
    try {
      const body = { content: t.content, priority: t.priority || 1, parent_id: newParentId, due_string: "today", due_lang: "ko" };
      const res = await fetch(`${PROXY}/api/v1/tasks`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${useToken}` }, body: JSON.stringify(body) });
      const created = await res.json();
      await fetch(`${PROXY}/api/v1/tasks/${taskId}`, { method: "DELETE", headers: { Authorization: `Bearer ${useToken}` } });
      setTasks(p => [...(p || []).filter(x => x.id !== taskId), created]);
      setPoolOrder(p => (p || []).filter(x => x !== taskId));
    } catch(e) { showModal({ message: "이동 실패: " + e.message }); }
  };

  const setTaskDeadline = (id, oldContent) => {
    showModal({
      type: 'prompt',
      message: "기한을 입력하세요\n(예: 14:00, 퇴근 전, 자기 전)",
      onConfirm: async (input) => {
        if (!input || input.trim() === "") return;
        const newContent = `${oldContent} [${input.trim()}]`;
        setTasks(prev => (prev || []).map(t => t.id === id ? { ...t, content: newContent } : t));
        try {
          await fetch(`${PROXY}/api/v1/tasks/${id}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ content: newContent })
          });
        } catch(e) { console.warn("기한 업데이트 에러", e); }
      }
    });
  };

  const addTask = async () => {
    if (!newContent.trim()) { showModal({ message: "할 일 내용을 입력해주세요." }); return; }
    const useToken = tmpToken || token || localStorage.getItem("todoist_token") || "";
    if (!useToken) { showModal({ message: "Todoist 토큰이 등록되지 않았습니다." }); return; }
    try {
      const body = { content: newContent, priority: newPri, due_string: "today", due_lang: "ko" };
      if (newParent) body.parent_id = newParent;
      const res = await fetch(`${PROXY}/api/v1/tasks`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${useToken}` }, body: JSON.stringify(body) });
      if (!res.ok) { const txt = await res.text(); showModal({ message: `추가 실패: ${txt}` }); return; }
      const created = await res.json();
      setTasks(p => [created, ...(p || [])]);
      setPoolOrder(p => [created.id, ...(p || [])]);
      setNewContent(""); setNewParent("");
      setTimeout(() => fetchTasks(useToken), 500);
    } catch(e) { showModal({ message: "추가 에러: " + e.message }); }
  };

  const topRoots = useMemo(() => {
    const s = new Set(); (top3Ids || []).forEach(id => { const t = taskMap[id]; if(t) s.add(getRootId(t, taskMap)); }); return s;
  }, [top3Ids, taskMap]);

  const focusRoots = useMemo(() => {
    const s = new Set(); (focusTasks || []).forEach(f => { const t = taskMap[f.id]; if(t) s.add(getRootId(t, taskMap)); }); return s;
  }, [focusTasks, taskMap]);

  const poolTasks = useMemo(() => {
    let filtered = (tasks || []).filter(t => {
      const root = getRootId(t, taskMap);
      if (topRoots.has(root) || focusRoots.has(root)) return false;
      if (t.parent_id && taskMap[t.parent_id]) return false;
      return true;
    });
    // poolOrder 배열 타입 안전 확인
    if (poolOrder && Array.isArray(poolOrder) && poolOrder.length > 0) {
      const orderMap = new Map(poolOrder.map((id, idx) => [id, idx]));
      filtered = [...filtered].sort((a, b) => {
        const aIdx = orderMap.has(a.id) ? orderMap.get(a.id) : 9999;
        const bIdx = orderMap.has(b.id) ? orderMap.get(b.id) : 9999;
        return aIdx - bIdx;
      });
    }
    return filtered;
  }, [tasks, topRoots, focusRoots, taskMap, poolOrder]);

  const validParentsForMove = useMemo(() => (tasks || []).filter(t => !t.parent_id), [tasks]);

  const groupedLogs = useMemo(() => {
    const all = [...(logs || [])];
    (completedFromTodoist || []).forEach(c => {
      const dk = (c?.completed_at || "").slice(0, 10);
      if (dk) all.push({ id: c.task_id || c.id, content: c.content, completedAt: c.completed_at, dateKey: dk });
    });
    const map = new Map();
    all.forEach(l => { const k = l.id + "_" + l.dateKey; if(!map.has(k)) map.set(k, l); });
    const arr = Array.from(map.values()).sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
    const grouped = {};
    arr.forEach(l => { if (!grouped[l.dateKey]) grouped[l.dateKey] = []; grouped[l.dateKey].push(l); });
    return Object.entries(grouped).sort((a, b) => b[0].localeCompare(a[0]));
  }, [logs, completedFromTodoist]);

  return (
    <div className={`min-h-screen bg-gray-50 dark:bg-gray-950 flex justify-center ${dark ? 'dark' : ''}`}>
      <CustomModal {...modal} />
      <div className="w-full max-w-[430px] bg-white dark:bg-gray-900 min-h-screen shadow-xl flex flex-col transition-colors" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        
        {/* 헤더 */}
        <header className="flex justify-between items-center px-2 py-1 border-b dark:border-gray-800 bg-white dark:bg-gray-900 z-10 transition-colors">
          <div className="text-[10px] font-bold text-gray-400 shrink-0">{VERSION}</div>
          <div className="flex-1 text-center text-[12px] font-bold">
            <span className="text-gray-900 dark:text-white">{dateInfo.dateText} </span>
            <span className={dateInfo.weekColor}>{dateInfo.weekText}</span>
            <span className={`${dateInfo.labelColor} text-[9px] ml-1`}>{dateInfo.label}</span>
          </div>
          <div className="flex gap-0.5 shrink-0">
            <button onClick={() => { const useToken = token || localStorage.getItem("todoist_token") || ""; if (!useToken) { showModal({ message: "Todoist 토큰을 먼저 등록해 주세요." }); return; } lastRefreshRef.current = Date.now(); fetchTasks(useToken); }} className="w-5 h-5 rounded-full bg-gray-100 dark:bg-gray-800 text-[9px] transition-colors">↻</button>
            <button onClick={() => setShowToken(!showToken)} className="w-5 h-5 rounded-full bg-gray-100 dark:bg-gray-800 text-[9px] transition-colors">⚙️</button>
            <button onClick={() => setDark(!dark)} className="w-5 h-5 rounded-full bg-gray-100 dark:bg-gray-800 text-[9px] transition-colors">{dark ? '☀️' : '🌙'}</button>
          </div>
        </header>

        {showToken && (
          <SettingsPanel
            tmpToken={tmpToken}
            setTmpToken={setTmpToken}
            onSaveToken={() => { localStorage.setItem("todoist_token", tmpToken); setToken(tmpToken); setTimeout(()=>fetchTasks(tmpToken),300); }}
            gcalClientId={gcalClientId}
            setGcalClientId={setGcalClientId}
            onSaveGcalClientId={() => localStorage.setItem("gcal_client_id", gcalClientId)}
            onGoogleLogin={loginGoogle}
            geminiKey={geminiKey}
            setGeminiKey={setGeminiKey}
            onSaveGeminiKey={() => { localStorage.setItem("gemini_api_key", geminiKey); setShowToken(false); }}
          />
        )}

        {/* 탭 메뉴 */}
        <div className="flex border-b border-gray-200 dark:border-gray-800 transition-colors">
          {["today", "inbox", "longTerm", "history"].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)} className={`flex-1 py-1.5 text-[10px] transition-colors ${activeTab === tab ? 'border-b-2 border-black dark:border-white font-bold text-black dark:text-white' : 'text-gray-500 dark:text-gray-400'}`}>
              {tab === "today" ? "오늘 할 일" : tab === "inbox" ? "📥 수집함" : tab === "longTerm" ? "중장기계획" : "히스토리"}
            </button>
          ))}
        </div>

        {/* 오늘 할 일 탭 */}
        {activeTab === "today" && (
          <div className="flex-1 overflow-auto p-1 flex flex-col gap-1.5 pb-10">
            
            {/* 구글 캘린더 위젯 */}
            {gcalToken && gcalEvents && gcalEvents.length > 0 && (
              <div className="mx-1 mt-0.5 bg-blue-50 dark:bg-blue-900/20 rounded shadow-sm border border-blue-100 dark:border-blue-800 p-1.5 cursor-pointer transition-colors" onClick={() => window.open('https://calendar.google.com/calendar/r/day', '_blank')}>
                <div className="text-[10px] font-bold text-blue-700 dark:text-blue-400 mb-0.5 flex items-center gap-1">📅 오늘의 구글 일정</div>
                {gcalEvents.map(ev => {
                  const time = ev?.start?.dateTime ? new Date(ev.start.dateTime).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}) : '종일';
                  return (
                    <div key={ev?.id} className="text-[9px] text-gray-800 dark:text-gray-200 truncate flex items-center gap-1">
                      <span className="w-1 h-1 rounded-full bg-blue-500 shrink-0"></span>
                      <span className="font-bold">{time}</span> - {ev?.summary || "일정 없음"}
                    </div>
                  );
                })}
              </div>
            )}

            {/* 할 일 입력창 */}
            <div className="flex gap-0.5 mt-1 px-1">
              <input value={newContent} onChange={e=>setNewContent(e.target.value)} onKeyDown={e=>{if(e.key==='Enter') addTask();}} placeholder="추가업무 (엔터)" className="flex-1 px-2 py-1 rounded border dark:border-gray-700 dark:bg-gray-800 dark:text-white bg-blue-50/50 text-[10px] outline-none transition-colors"/>
              <select value={newPri} onChange={e=>setNewPri(Number(e.target.value))} className="px-1 rounded border dark:border-gray-700 dark:bg-gray-800 dark:text-white text-[9px] outline-none">
                <option value={1}>P4</option><option value={2}>P3</option><option value={3}>P2</option><option value={4}>P1</option>
              </select>
              <select value={newParent} onChange={e=>setNewParent(e.target.value)} className="px-1 rounded border dark:border-gray-700 dark:bg-gray-800 dark:text-white text-[9px] max-w-[60px] outline-none">
                <option value="">부모없음</option>
                {validParentsForMove.map(t=><option key={t.id} value={t.id}>{(t.content || "").slice(0,10)}</option>)}
              </select>
              <button onClick={addTask} className="bg-blue-500 text-white px-2 rounded text-[11px] hover:bg-blue-600 transition-colors">+</button>
            </div>
            
            {/* 드래그 앤 드롭 영역 */}
            <DndContext sensors={sensors} collisionDetection={closestCenter} 
              onDragStart={e => setActiveId(e.active.id)} 
              onDragOver={e => {
                setIsOverTop(e.over?.id === "top-container");
                setIsOverFocus(e.over?.id === "focus-container");
              }} 
              onDragEnd={e => {
                const { active, over } = e;
                setActiveId(null); setIsOverTop(false); setIsOverFocus(false);
                if (!over) return;
                
                if (over.id === "top-container") { moveToTop(active.id); return; }
                if (over.id === "focus-container") { moveToFocus(active.id); return; }

                if ((focusTasks || []).find(f => f.id === active.id) && (focusTasks || []).find(f => f.id === over.id)) {
                  setFocusTasks(prev => arrayMove(prev || [], (prev || []).findIndex(x => x.id === active.id), (prev || []).findIndex(x => x.id === over.id)));
                  return;
                }
                
                if ((top3Ids || []).includes(active.id) && (top3Ids || []).includes(over.id)) {
                  setTop3Ids(prev => arrayMove(prev || [], (prev || []).indexOf(active.id), (prev || []).indexOf(over.id)));
                  return;
                }

                const aIdx = poolTasks.findIndex(t => t.id === active.id);
                const oIdx = poolTasks.findIndex(t => t.id === over.id);
                if (aIdx !== -1 && oIdx !== -1) {
                  const newPool = arrayMove(poolTasks, aIdx, oIdx);
                  if (newPool.length > 0) setPoolOrder(newPool.map(t => t.id));
                }
              }}
            >
              <div className="flex flex-col gap-0.5 px-1">
                <div className="text-[10px] font-bold text-purple-700 dark:text-purple-400 mt-1">🔥 집중업무 ({(focusTasks || []).length}/5)</div>
                <FocusDrop isOver={isOverFocus}>
                  <SortableContext items={(focusTasks || []).map(f=>f.id)} strategy={verticalListSortingStrategy}>
                    <div className="flex flex-col gap-0.5">
                      {(!focusTasks || focusTasks.length === 0) ? <div className="text-center text-gray-400 text-[10px] py-2">드래그해서 추가</div> : 
                        focusTasks.map(f => {
                          const t = taskMap[f.id]; if(!t) return null;
                          return <SortableItem key={f.id} task={t} isFocus={true} progress={f.progress} onProgressChange={(tid, p) => setFocusTasks(prev => (prev || []).map(x => x.id === tid ? { ...x, progress: p } : x))} hasChildren={getChildren(f.id).length > 0} childrenList={getChildren(f.id)} onComplete={completeTask} onMoveDown={() => moveDownFromFocus(f.id)} descExpanded={descExpandedIds.has(t.id)} onToggleDesc={tid => setDescExpandedIds(s => { const n = new Set(s); n.has(tid) ? n.delete(tid) : n.add(tid); return n; })} onSetDeadline={setTaskDeadline} />
                        })
                      }
                    </div>
                  </SortableContext>
                </FocusDrop>
              </div>

              <div className="flex flex-col gap-0.5 mt-1 px-1">
                <div className="text-[10px] font-bold dark:text-gray-200">🎯 Top3 ({getTop3GroupCount()}/3)</div>
                <TopDrop isOver={isOverTop}>
                  <SortableContext items={top3Ids || []} strategy={verticalListSortingStrategy}>
                    <div className="flex flex-col gap-0.5">
                      {(!top3Ids || top3Ids.length === 0) ? <div className="text-center text-gray-400 text-[10px] py-2">▲로 올리기</div> : 
                        top3Ids.map(id => {
                          const t = taskMap[id]; if(!t) return null;
                          const pn = t.parent_id && taskMap[t.parent_id] ? taskMap[t.parent_id].content : undefined;
                          return <SortableItem key={id} task={t} parentContent={pn} isTop={true} hasChildren={getChildren(id).length > 0} childrenList={getChildren(id)} onComplete={completeTask} onMoveDown={moveDown} descExpanded={descExpandedIds.has(t.id)} onToggleDesc={tid => setDescExpandedIds(s => { const n = new Set(s); n.has(tid) ? n.delete(tid) : n.add(tid); return n; })} />
                        })
                      }
                    </div>
                  </SortableContext>
                </TopDrop>
              </div>
              
              <div className="flex flex-col gap-0.5 mt-1 px-1">
                <div className="text-[10px] font-bold dark:text-gray-200">📋 오늘 풀 ({poolTasks.length})</div>
                <SortableContext items={poolTasks.map(t=>t.id)} strategy={verticalListSortingStrategy}>
                  <div className="flex flex-col gap-0.5">
                    {poolTasks.map((t, idx) => {
                      const children = getChildren(t.id);
                      return <SortableItem key={t.id} task={t} isCandidate={idx < 3} hasChildren={children.length > 0} expanded={expandedIds.has(t.id)} childrenList={children} onToggle={pid => setExpandedIds(s => { const n = new Set(s); n.has(pid) ? n.delete(pid) : n.add(pid); return n; })} onMoveTop={moveToTop} onDelete={deleteTask} onComplete={completeTask} descExpanded={descExpandedIds.has(t.id)} onToggleDesc={tid => setDescExpandedIds(s => { const n = new Set(s); n.has(tid) ? n.delete(tid) : n.add(tid); return n; })} movingId={movingId} setMovingId={setMovingId} onMoveParentConfirm={moveTaskToParent} validParents={validParentsForMove.filter(p => p.id !== t.id)} />
                    })}
                  </div>
                </SortableContext>
              </div>
              <DragOverlay>{activeId ? <div className="rounded p-1.5 bg-white dark:bg-gray-800 border border-blue-500 shadow text-[10px] dark:text-white">{taskMap[activeId]?.content}</div> : null}</DragOverlay>
            </DndContext>
          </div>
        )}

        {/* 수집함 탭 v1.24.0 */}
        {activeTab === "inbox" && (<InboxTab geminiKey={geminiKey} onToast={(m)=>showModal({message:m})} onSent={()=>{ const useToken = token || localStorage.getItem("todoist_token") || ""; if (useToken) fetchTasks(useToken); }} />)}

        {/* 중장기계획 탭 */}
        {activeTab === "longTerm" && (
          <div className="flex-1 overflow-auto p-2 flex flex-col gap-4 bg-gray-50 dark:bg-gray-950 transition-colors">
            <div className="bg-white dark:bg-gray-800 p-3 rounded-lg shadow-sm border dark:border-gray-700 text-[11px] font-bold flex items-center justify-between transition-colors">
              <span className="text-gray-700 dark:text-gray-200">태어난 해를 입력하세요</span>
              <div className="flex items-center gap-1">
                <input type="number" value={birthYear} onChange={e=>setBirthYear(e.target.value)} onBlur={()=>saveToSupabase({birth_year: birthYear})} className="border border-gray-300 dark:border-gray-600 bg-transparent rounded px-2 py-1 w-20 text-center font-bold dark:text-white outline-none focus:border-gray-500" placeholder="예: 1980" />
                <span className="dark:text-gray-200">년</span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="font-bold text-[12px] text-purple-700 dark:text-purple-400 flex items-center gap-1">💎 평생 이룰 것</div>
              <textarea value={memoLifetime} onChange={e=>setMemoLifetime(e.target.value)} onBlur={()=>saveToSupabase({memo_lifetime: memoLifetime})} className="w-full border border-gray-300 dark:border-gray-700 dark:bg-gray-900 dark:text-white rounded-lg p-2 text-[12px] h-28 resize-none shadow-sm outline-none focus:border-purple-400 transition-colors" placeholder="평생에 걸쳐 이루고 싶은 궁극적인 목표를 적어보세요." />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="font-bold text-[12px] text-blue-700 dark:text-blue-400 flex items-center gap-1">🚀 10년 안에 이룰 것 {birthYear ? `(~${new Date().getFullYear() + 10 - Number(birthYear)}세)` : ''}</div>
              <textarea value={memo10years} onChange={e=>setMemo10years(e.target.value)} onBlur={()=>saveToSupabase({memo_10years: memo10years})} className="w-full border border-gray-300 dark:border-gray-700 dark:bg-gray-900 dark:text-white rounded-lg p-2 text-[12px] h-28 resize-none shadow-sm outline-none focus:border-blue-400 transition-colors" placeholder="앞으로 10년, 무엇을 성취하고 싶나요?" />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="font-bold text-[12px] text-green-700 dark:text-green-400 flex items-center gap-1">🔥 금년에 이룰 것</div>
              <textarea value={memoThisYear} onChange={e=>setMemoThisYear(e.target.value)} onBlur={()=>saveToSupabase({memo_this_year: memoThisYear})} className="w-full border border-gray-300 dark:border-gray-700 dark:bg-gray-900 dark:text-white rounded-lg p-2 text-[12px] h-28 resize-none shadow-sm outline-none focus:border-green-400 transition-colors" placeholder="올해 반드시 해낼 일들을 적어보세요." />
            </div>
          </div>
        )}

        {/* 히스토리 탭 */}
        {activeTab === "history" && (
          <div className="flex-1 overflow-auto p-1 transition-colors">
            {groupedLogs.map(([date, items]) => (
              <div key={date} className="border dark:border-gray-700 rounded p-1 bg-gray-50 dark:bg-gray-800 mb-1 transition-colors">
                <div className="font-bold text-[9px] mb-0.5 dark:text-gray-300">{date} ({items.length})</div>
                <div className="flex flex-col gap-0.5">
                  {items.map(it => (
                    <div key={it.id + "_" + it.completedAt} className="text-[10px] bg-white dark:bg-gray-700 dark:text-gray-200 rounded px-1 py-0.5 border dark:border-gray-600 truncate transition-colors">{it?.content}</div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}