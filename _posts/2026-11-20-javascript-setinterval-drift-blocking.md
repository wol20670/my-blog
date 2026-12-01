---
layout: post
title: "setInterval(fn, 1000)은 정말 1초마다 실행될까: 밀리는 Node, 버티는 브라우저, 쌓이지 않는 tick"
date: 2026-11-20 13:39:00 +0900
description: "타이머 실습의 배달 카운트다운을 시각과 함께 찍어 보니, Node에서는 tick이 1015, 2018, 3020, 4033ms로 조금씩 밀렸고 그 때문에 3초 치킨 타이머가 세 번째 tick을 앞질렀다. 같은 코드를 브라우저에서 돌리면 밀림이 쌓이지 않았다. 콜백이 1초보다 오래 걸리는 경우까지 재 보니 setInterval은 밀린 tick을 몰아서 실행하지 않았고, 재귀 setTimeout은 간격을 보장하는 대신 주기가 더 길어졌다."
categories: [Exploration]
tags: [javascript, asynchronous, timer, event-loop]
mermaid: true
---

## 들어가며

JavaScript 비동기 수업의 앞 두 파일은 `setTimeout`/`setInterval` 타이머와 떡볶이 가게 비유였다. 동기 `sleep`과 `setTimeout`, 태스크 큐와 이벤트 루프, 지연 시간 0의 의미는 [이벤트 루프 글]({{ site.baseurl }}/posts/sync-async-task-queue-event-loop/)에서 이미 정리했다. 그 글에서 안 다룬 게 `setInterval` 하나였다.

```js
let count = 1;

const interval = setInterval(() => {
    console.log(`배달 도착까지 ${5 - count} 초`);
    count++;

    if (count == 5) {
        clearInterval(interval);
        console.log('배달 완료~~~🛒');
    }
}, 1000);
```

주석에는 "1초 간의 간격으로 반복 실행"이라고 적혀 있다. 이 말이 어디까지 맞는지 궁금해서, 실습 스크립트를 그대로 돌리면서 출력마다 시작 후 경과 시간을 붙여 봤다(Node 24).

## 첫 실행: tick이 조금씩 밀린다

실습 파일에는 위 카운트다운 앞에 5초짜리 피자 타이머와 3초짜리 치킨 타이머가 같이 있다.

```text
    0ms 주문 하실 사람~~~!
 1015ms 배달 도착까지 4 초
 2018ms 배달 도착까지 3 초
 3005ms 3초 경과! 치킨 조리 완료~~🍕
 3020ms 배달 도착까지 2 초
 4033ms 배달 도착까지 1 초
 4033ms 배달 완료~~~🛒
 5013ms 5초 경과! 피자 조리 완료~~🍕
```

순서 자체는 예상대로다. 눈에 띈 건 카운트다운의 시각이었다. 1015 → 2018 → 3020 → 4033ms로, tick마다 몇 ms씩 늦어지는데 그 늦음이 **다음 tick에 그대로 더해진다.** 그래서 같은 3000ms를 노리던 치킨 타이머(3005ms)가 세 번째 tick(3020ms)보다 먼저 찍혔다.

`setTimeout(fn, 3000)`은 한 번만 재는 타이머라 3000ms에서 약간 늦는 데서 끝난다. `setInterval`은 매번 조금씩 늦은 시점을 기준으로 다음 1초를 다시 재는 것처럼 보였다. 이게 정말 누적되는지, 그리고 브라우저에서도 같은지 따로 측정했다.

## 실험 1: 가벼운 콜백 10번, Node와 브라우저

아무 일도 안 하는 콜백을 `setInterval(..., 1000)`으로 10번 실행하고, 매번 `performance.now()`로 시작 후 경과 시간을 기록했다. 브라우저는 같은 스크립트를 로컬 HTTP 서버로 띄워 Playwright의 Chromium으로 열었다.

```js
const t0 = performance.now(); let n = 0; const ts = [];
const id = setInterval(() => {
    ts.push(Math.round(performance.now() - t0));
    if (++n === 10) { clearInterval(id); console.log(ts.join(",")); }
}, 1000);
```

| tick | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|------|---|---|---|---|---|---|---|---|---|----|
| Node 24 (1차) | 1008 | 2020 | 3022 | 4034 | 5049 | 6061 | 7076 | 8090 | 9091 | **10104** |
| Node 24 (2차) | 1009 | 2022 | 3023 | 4036 | 5047 | 6062 | 7077 | 8089 | 9102 | **10117** |
| Chromium | 1010 | 2006 | 3006 | 4004 | 5002 | 6016 | 7001 | 8014 | 9014 | **10012** |

Node는 10번 만에 100ms 넘게 밀렸다. 두 번 돌려도 똑같이 tick마다 10ms 안팎씩 쌓였다. Chromium도 tick 하나하나는 몇 ms씩 늦지만, 그 늦음이 다음 tick으로 넘어가지 않고 매번 1000의 배수 근처로 돌아왔다.

정리하면 `setInterval`의 지연 시간은 "정확히 이 간격마다"가 아니다. **런타임이 다음 실행을 언제 기준으로 잡느냐**에 따라 길게 돌렸을 때 결과가 달라진다. 지연 시간을 "최소 이만큼 뒤"로 읽어야 한다는 MDN 설명은 `setInterval`에도 똑같이 적용된다.

실무에서 카운트다운이나 시계를 만들 때 "tick 한 번 = 1초"로 세면 이 오차가 그대로 화면에 쌓인다. 남은 시간은 매 tick마다 `Date.now()`나 `performance.now()`와의 차이로 다시 계산하는 편이 안전하다.

## 실험 2: 콜백이 1초보다 오래 걸리면

이전 글에서 동기 코드가 콜 스택을 붙잡으면 타이머 콜백이 밀린다는 걸 확인했다. 그렇다면 **interval 콜백 자체가 간격보다 오래 걸리면** 어떻게 될까. 밀린 tick이 큐에 쌓였다가 몰아서 실행될까?

콜백 안에서 1500ms 동안 `while`로 메인 스레드를 붙잡게 했다. 같은 작업을 재귀 `setTimeout`으로도 만들어 비교했다.

```js
const block = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };

// A: setInterval
const id = setInterval(() => { record(); block(1500); /* 5번 후 clearInterval */ }, 1000);

// B: 재귀 setTimeout
const tick = () => { record(); block(1500); /* 5번 전까지 */ setTimeout(tick, 1000); };
setTimeout(tick, 1000);
```

| 방식 | 런타임 | 1 | 2 | 3 | 4 | 5 | 간격 |
|------|--------|---|---|---|---|---|------|
| `setInterval` | Node 24 | 1002 | 2502 | 4002 | 5502 | 7002 | 1500 |
| `setInterval` | Chromium | 1013 | 2513 | 4012 | 5512 | 7012 | 1500 |
| 재귀 `setTimeout` | Node 24 | 1009 | 3510 | 6014 | 8521 | 11033 | 약 2500 |
| 재귀 `setTimeout` | Chromium | 1010 | 3521 | 6024 | 8526 | 11029 | 약 2500 |

여기서는 두 런타임이 똑같이 움직였다.

- **`setInterval`은 밀린 tick을 몰아서 실행하지 않았다.** 7초 동안 "원래대로라면" 7번 실행됐어야 하지만 실제로는 5번이었다. 콜백이 끝나자마자 바로 다음 콜백이 시작돼서 간격이 콜백 실행 시간(1500ms)과 같아졌다. 쉬는 틈이 0이다.
- **재귀 `setTimeout`은 콜백이 끝난 뒤부터 1000ms를 다시 잰다.** 그래서 주기는 1500 + 1000 = 약 2500ms로 늘어나지만, 콜백 사이에 항상 1초의 빈틈이 생긴다.

```mermaid
sequenceDiagram
    participant S as setInterval(1000)
    participant T as 재귀 setTimeout(1000)
    Note over S: 1000 콜백 시작 (1500ms 작업)
    Note over S: 2500 끝 → 다음 tick 이미 지남 → 바로 실행
    Note over S: 4000 끝 → 바로 실행 (쉬는 틈 0)
    Note over T: 1000 콜백 시작 (1500ms 작업)
    Note over T: 2500 끝 → 여기서 1000ms 예약
    Note over T: 3500 다음 콜백 시작 (항상 1초 휴식)
```

브라우저에서 이 차이는 꽤 크다. `setInterval` 쪽은 콜백 사이에 메인 스레드가 비는 순간이 거의 없다. 그 시간 동안 클릭 처리나 렌더링 같은 다른 태스크가 끼어들 틈이 줄어든다. 재귀 `setTimeout`은 주기가 늘어나는 대신 다른 작업이 실행될 시간을 매번 확보해 준다.

| 상황 | 더 맞는 선택 |
|------|--------------|
| 가벼운 콜백, 대략적인 주기면 충분 | `setInterval` |
| 콜백이 오래 걸리거나 실행 시간이 들쭉날쭉함 (예: 서버 폴링) | 재귀 `setTimeout`: 이전 작업이 끝난 뒤 다음을 예약하니 겹치지 않는다 |
| 화면에 보이는 남은 시간, 시계 | 둘 다 tick 횟수로 세지 말고 매번 현재 시각으로 계산 |

## 실습 카운트다운을 다시 보면

실습 코드의 `count`는 "tick이 몇 번 왔는가"를 센다. 콜백이 가볍고 4번만 돌기 때문에 Node에서도 오차는 33ms 정도라 눈에 띄지 않는다. 하지만 같은 방식으로 1시간짜리 타이머를 만들면, 이번 Node 측정처럼 tick당 10ms씩만 밀려도 1시간 뒤엔 30초 넘게 어긋난다. 탭이 백그라운드로 가면 브라우저가 타이머를 더 느리게 돌리기도 하니 오차는 더 커질 수 있다.

그리고 `clearInterval(interval)`을 콜백 **안에서** 부르는 패턴이 실습에서 제일 중요한 부분이었다. 종료 조건이 없으면 interval은 페이지가 살아 있는 동안 계속 돈다. React 같은 프레임워크에서 컴포넌트가 사라질 때 interval을 정리하지 않아 생기는 버그도 같은 뿌리다.

## 정리

- `setInterval(fn, 1000)`의 1000은 정확한 주기가 아니라 최소 간격에 가깝다. Node 24에서는 tick마다 늦은 만큼이 다음 tick에 쌓여 10번 만에 100ms 넘게 밀렸다. Chromium에서는 이번 측정에서 쌓이지 않았다.
- 그 누적 때문에 실습 코드에서 3초 `setTimeout`이 interval의 세 번째 tick을 앞질렀다. 같은 시각을 노린 두 타이머의 순서를 기대하는 코드는 위험하다.
- 콜백이 간격보다 오래 걸리면 `setInterval`은 밀린 tick을 몰아서 실행하지 않고, 쉬는 틈 없이 연달아 실행됐다. 재귀 `setTimeout`은 콜백이 끝난 뒤부터 다시 재서 항상 틈을 남긴다.

## 더 학습하면 좋은 개념

- **`requestAnimationFrame`**: 화면 갱신 주기에 맞춰 실행되는 콜백이다. 애니메이션은 `setInterval`보다 이쪽이 맞고, 백그라운드 탭에서는 알아서 멈춘다.
- **백그라운드 탭 타이머 제한(throttling)**: 브라우저는 보이지 않는 탭의 타이머를 1초 이상 간격으로 묶기도 한다. 카운트다운을 시각 차이로 계산해야 하는 또 하나의 이유다.
- **Node.js 이벤트 루프 단계 (timers, poll, check)**: Node의 타이머가 브라우저와 다르게 스케줄되는 이유는 libuv의 단계 구조를 보면 이해된다. `setImmediate`와 `setTimeout(fn, 0)`의 순서 문제도 여기서 나온다.
- **Web Worker**: 무거운 계산을 메인 스레드 밖으로 빼면 실험 2 같은 상황에서도 화면이 멈추지 않는다.

## 참고 자료

- [MDN - setInterval()](https://developer.mozilla.org/en-US/docs/Web/API/Window/setInterval)
- [MDN - setTimeout(): Reasons for delays longer than specified](https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout#reasons_for_delays_longer_than_specified)
- [HTML Standard - Timers](https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers)
- [Node.js - Timers](https://nodejs.org/api/timers.html)
- [Node.js - The Node.js Event Loop](https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick)
