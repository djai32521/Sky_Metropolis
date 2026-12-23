# 🏙️ 스카이 메트로폴리스 (Sky Metropolis)

> **Google AI Studio · Gemini API + Three.js**로 만든 무료 아이소메트릭 3D 도시 건설 게임
> 구름 위 떠 있는 섬에 도로를 깔고 주거·상업·공업 구역을 지정하면 건물이 스스로 자라납니다. 시장의 목표와 도시 신문은 Gemini가 도시 현황을 읽고 만들어 줍니다.

**🔗 바로 플레이:** https://djai32521.github.io/Sky_Metropolis/
**🧪 데모 모드(API 키 없이 모든 기능):** https://djai32521.github.io/Sky_Metropolis/?demo

![스카이 메트로폴리스 게임 화면](docs/game_ko.png)

## 주요 기능

| 기능 | 설명 |
|---|---|
| 🏝️ 떠 있는 섬 | Three.js 직교 카메라 아이소메트릭 3D, 20×20 격자 섬 + 바위 밑면 + 흘러가는 구름, 90° 회전(Q/E)·확대·이동 |
| 🏗️ 도시 시뮬레이션 | 도로·주거·상업·공업·공원·발전소·철거 7개 도구. 도로 옆 + 전기(발전소 반경 7칸)가 있으면 건물이 1→2→3단계로 성장 |
| 📊 RCI 수요 | 인구·일자리 균형으로 주거/상업/공업 수요 막대가 오르내리고, 공원은 행복도·땅값↑, 공장은 오염↑ |
| 🌗 낮과 밤 | 48초 주기 하루, 밤에는 창문 불빛(emissive 텍스처)이 켜짐, 자동차가 도로를 달리고 공장 굴뚝에 연기 |
| 🎯 AI 시장의 목표 | 도시 현황(JSON)을 Gemini에 보내면 **구조화 출력**으로 목표 3개(지표·목표값·보상)와 시장 연설 생성 → 달성 시 보상 자금 |
| 📰 AI 도시 신문 | 인구·일자리·행복도·정전·수요를 인용한 기사 3개 + 시장에게 한마디, 뉴스 티커에 반영 |
| 🔌 키 없이 플레이 | 기본 목표 세트 + 숫자로 쓰는 로컬 뉴스, `?demo`는 Gemini 응답 예시 포함 |
| 💾 자동 저장 | 10일마다 localStorage에 저장, 시작 화면에서 이어하기 |
| 📱 모바일 | ✋ 이동 도구, 터치로 배치, 반응형 HUD |
| 🌐 한국어 / English | 기본 한국어, 상단 버튼으로 전환 (`?lang=en`) |

## 사용 방법

1. **🏙️ 샘플 도시로 시작**(이미 자란 도시) 또는 **🏝️ 빈 섬에서 시작**을 누릅니다. 키는 필요 없습니다.
2. 도로 → 구역(주거·상업·공업) → 발전소 순서로 지어 보세요. 드래그하면 길게 깔립니다.
3. Gemini 기능은 [Google AI Studio](https://aistudio.google.com/apikey)에서 **Get API key**로 무료 키를 받아 오른쪽 위 **API 키**에 저장하세요. (기본 모델: `gemini-4-neon`, 최고 성능 `gemini-4-carbon`, 가벼운 `gemini-helium`, 직접 입력 가능)
4. **✨ Gemini에게 새 목표 받기**와 **📰 뉴스**를 눌러 AI 시장실·신문사를 이용합니다.

| 조작 | 키 |
|---|---|
| 배치 | 왼쪽 클릭 / 드래그 |
| 이동 | 오른쪽 드래그, WASD·방향키, ✋ 도구 |
| 확대/축소 | 마우스 휠, +/- |
| 회전 | Q / E |
| 도구 | 0~7 |
| 일시정지 | Space |

## 핵심 코드 — 도시 현황으로 목표 만들기

```js
const GOAL_SCHEMA = {
  type: "OBJECT",
  properties: {
    speech: { type: "STRING" },
    goals: { type: "ARRAY", minItems: 3, maxItems: 3, items: { type: "OBJECT", properties: {
      title: { type: "STRING" }, description: { type: "STRING" },
      metric: { type: "STRING", enum: ["population", "jobs", "happiness", "money", "parks", "power", "roads", "towers"] },
      target: { type: "NUMBER" }, reward: { type: "NUMBER" }
    }, required: ["title", "description", "metric", "target", "reward"] } }
  },
  required: ["speech", "goals"]
};
const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent", {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
  body: JSON.stringify({
    contents: [{ role: "user", parts: [{ text: "현황: " + JSON.stringify(snapshot()) + " — 이번 분기 목표 3개" }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: GOAL_SCHEMA }
  })
});
// metric은 enum이라 게임이 바로 진행률을 계산할 수 있음 → 달성 시 reward 지급
```

## 로컬 실행

```bash
git clone https://github.com/djai32521/Sky_Metropolis.git
cd Sky_Metropolis
npx serve .        # 또는 python -m http.server 8080
```

## 파일 구조

```
index.html   화면 구조 + SEO 메타태그 + JSON-LD + three.js importmap
app.js       Three.js 섬·건물·자동차·낮밤, 도시 시뮬레이션(RCI·전력·행복도·재정), Gemini 호출(목표·신문), 저장
i18n.js      한국어/영어 문구 + 기본 목표 + 데모 응답
styles.css   스타일 (반응형, 모바일)
```

## 시리즈: AI Studio 게임 31선

30번째 게임입니다. 전체 목록은 블로그와 [GitHub 프로필](https://github.com/djai32521)에서 확인하세요.

## 라이선스

MIT

---

### English

**Sky Metropolis** — a free isometric 3D city builder made with Google AI Studio (Gemini API) and Three.js. Lay roads on a floating island above the clouds, zone residential/commercial/industrial land and watch buildings grow when they have road access and power. Gemini reads a JSON snapshot of your city and returns the mayor's three goals (metric, target, reward) as structured output, and writes a city newspaper that quotes your numbers. Default model `gemini-4-neon` (selectable). Playable without an API key (built-in goals and local news); `?demo` shows every AI feature with sample replies. Korean by default, English via the top-right toggle.
