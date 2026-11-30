---
layout: post
title: "await는 코드를 동기로 만들지 않는다: 콜백 지옥, Promise, async/await, 그리고 fetch의 Response"
date: 2026-11-20 13:39:00 +0900
description: "1초마다 10P씩 적립되는 포인트 예제를 콜백, Promise, async/await 세 방식으로 바꿔 짰다. 수업 메모에는 async/await가 '비동기 처리를 동기 방식으로 동작하게 만든다'고 적었는데, Node로 실행해 보니 await로 6초를 기다리는 동안에도 다음 줄의 코드와 다른 타이머가 계속 실행됐다. 멈춘 건 그 함수 하나뿐이었다. fetch 실습에서는 res가 '문자열 json'이 아니라 Response 객체라는 것, 404에서도 fetch가 에러를 던지지 않는다는 것까지 확인했다."
categories: [Exploration]
tags: [javascript, promise, async-await, fetch]
---

## 들어가며

[이전 글]({{ site.baseurl }}/posts/sync-async-task-queue-event-loop/)에서는 `setTimeout`과 떡볶이 가게 비유로 동기/비동기, 이벤트 루프를 정리했다. 같은 날 오후 수업은 그 비동기를 **어떻게 순서대로 다루느냐**였다. 콜백 → Promise → async/await 순서로 같은 예제를 다시 짰고, 마지막에 `fetch`로 실제 API를 불렀다.

수업 메모에 이렇게 적어 뒀다.

> promise, async, await는 비동기 처리의 단점인 어느 시점에 실행될 지 모르는 단점을 해결하기 위한 문법이다. 비동기 처리를 동기 방식으로 동작하게 만드는 아주 중요한 문법이다.

"동기 방식으로 동작하게 만든다"가 정말일까? 이전 글의 동기 `sleep()`과 나란히 실행해 봤다.

## 같은 요구사항, 세 가지 방식

요구사항은 이렇다. **1초마다 10P씩 적립, 한도는 50P.** 다음 적립은 이전 적립 결과(현재 포인트)를 받아야 하니 순서가 중요하다.

### 1. 콜백: 순서를 지키려면 안으로 들어간다

```js
function pointCallback(point, func) {
    setTimeout(() => {
        const result = point + 10;
        if (func) func(result);
    }, 1000);
}

pointCallback(0, point => {
    console.log(`${point}P`);
    pointCallback(point, point => {
        console.log(`${point}P`);
        pointCallback(point, point => {
            console.log(`${point}P`);
            // ... 50P까지 계속 안으로
        });
    });
});
```

"다음 일"을 함수로 넘기다 보니 단계가 늘어날수록 안으로 파고든다. 이게 **콜백 지옥**이다. 에러 처리까지 넣으면 단계마다 성공/실패 분기가 붙어서 더 깊어진다.

### 2. Promise: 결과를 담는 상자

```js
function earnPoint(point) {
    return new Promise((resolve, reject) => {
        setTimeout(() => {
            const result = point + 10;
            if (result > 50) return reject(new Error("적립 한도 초과"));
            return resolve(result);
        }, 1000);
    });
}

earnPoint(0)
    .then(point => { console.log(`${point}P`); return earnPoint(point); })
    .then(point => { console.log(`${point}P`); return earnPoint(point); })
    // ... 5번
    .catch(e => console.log(e, '발생~!!!!!!'))
    .finally(() => console.log("포인트 적립 종료"));
```

`earnPoint()`는 결과를 바로 돌려주지 않고 **"나중에 결과가 담길 상자(Promise)"**를 돌려준다. 성공하면 `resolve(값)`, 실패하면 `reject(에러)`로 상자를 채운다. `.then()` 안에서 다음 Promise를 `return`하면 체인이 그 결과를 기다렸다가 다음 `.then()`으로 넘긴다. 중첩이 세로 한 줄로 펴졌고, 에러는 어느 단계에서 나든 마지막 `.catch()` 하나가 받는다.

이 체인은 50P를 출력한 뒤 다섯 번째 `.then()`에서 `earnPoint(50)`을 한 번 더 부른다. 60P가 되니 `reject`되고, `.catch()`가 "적립 한도 초과"를 출력한다. 한도 처리까지 확인하는 구성이다.

### 3. async/await: Promise를 위에서 아래로 읽기

```js
async function runAsync() {
    try {
        let point = await earnPoint(0);
        console.log(`${point}P`);
        point = await earnPoint(point);
        console.log(`${point}P`);
        // ...
    } catch (e) {
        console.log(e, '발생!!!');
    }
}
```

`await`는 Promise가 채워질 때까지 기다렸다가 **안에 든 값**을 꺼내 준다. `reject`되면 그 자리에서 예외가 던져지니 평범한 `try-catch`로 받는다. 코드가 동기 코드처럼 위에서 아래로 읽힌다.

## 실험: await하는 동안 다른 코드는 멈출까?

`runAsync()`를 호출한 바로 다음 줄에 주문 받기를 두고, 100ms마다 카운트를 올리는 타이머도 같이 돌렸다(실험용 코드, Node 24).

```js
const p = runAsync();
console.log("runAsync() 호출 직후, 반환값 =", p);
console.log("다음 손님 주문 하세요~");

let ticks = 0;
const iv = setInterval(() => { ticks++; }, 100);
await p;
clearInterval(iv);
console.log(`await 하는 동안 다른 타이머 콜백 실행 횟수 = ${ticks}`);
```

```text
[0.0s] runAsync() 호출 직후, 반환값 = Promise { <pending> }
[0.0s] 다음 손님 주문 하세요~
[1.0s] 10P
[2.0s] 20P
[3.0s] 30P
[4.0s] 40P
[5.0s] 50P
[6.1s] 적립 한도 초과 발생!!!
[6.1s] await 하는 동안 다른 타이머 콜백 실행 횟수 = 55
```

이전 글의 동기 `sleep()`으로 1초를 기다리게 하고 같은 타이머를 돌려 비교했다.

```js
function sleep(func, delay) {
    const until = Date.now() + delay;
    while (Date.now() < until);   // 1초 동안 콜 스택을 붙잡음
    func();
}
```

```text
[sleep] 조리 완료 (1s)
[sleep] 이 줄은 sleep이 끝난 뒤에야 실행됨
[sleep] sleep 하는 1초 동안 다른 타이머 콜백 실행 횟수 = 1 (sleep 끝난 뒤 50ms 동안 포함)
```

| | `await earnPoint()` × 6 | 동기 `sleep(1000)` |
|---|---|---|
| 다음 줄(`다음 손님 주문 하세요~`) | **0.0초**에 바로 실행 | sleep이 끝난 뒤 |
| 기다리는 동안 다른 타이머 | 6초간 **55번** 실행 | 1초간 **0번** (끝난 뒤 1번) |
| `runAsync()`의 반환값 | 바로 `Promise { <pending> }` | — |

`await`는 프로그램 전체를 멈추지 않았다. 멈춘 건 **`runAsync` 함수 하나**였다. `await`를 만나면 함수는 "이 Promise가 끝나면 여기서부터 이어서 해 줘"라고 예약하고 **콜 스택에서 빠진다.** 그래서 호출한 쪽은 곧바로 `Promise { <pending> }`를 받고 다음 줄로 넘어간다. 1초 뒤 Promise가 채워지면 이벤트 루프가 함수의 나머지를 다시 콜 스택에 올린다. 이전 글에서 본 그 구조 그대로다.

반대로 `sleep()`은 `while` 반복문이 콜 스택을 1초 동안 붙잡는다. 그동안 이벤트 루프는 아무것도 올리지 못한다. 이게 진짜 "동기로 기다리기"다.

버튼을 빠르게 두 번 누른 상황도 흉내 내 봤다. 0.3초 간격으로 `runAsync`를 두 번 호출했다.

```text
[1.0s] 클릭1: 10P
[1.3s] 클릭2: 10P
[2.0s] 클릭1: 20P
[2.3s] 클릭2: 20P
[3.0s] 클릭1: 30P
[3.3s] 클릭2: 30P
```

두 번째 호출은 첫 번째가 끝날 때까지 기다리지 않았다. 각자 자기 `point`로 번갈아 진행된다. 코드가 정말 동기라면 클릭2는 6초 뒤에야 시작했을 것이다.

그래서 메모를 이렇게 고쳤다.

> ~~비동기 처리를 동기 방식으로 동작하게 만든다~~
> → 비동기 처리를 **동기 코드처럼 읽히게** 만든다. 기다리는 건 그 `async` 함수 하나뿐이고, 나머지 프로그램은 계속 돈다.

## fetch: `res`는 문자열이 아니었다

마지막 실습은 `fetch`로 리뷰 목록을 받아 오는 것이었다.

```js
async function getReviews() {
    const data = fetch('https://jsonplaceholder.typicode.com/posts?_limit=5');
    console.log(data);

    const res = await data;           // 문자열 json  ← 수업 메모
    const reviews = await res.json(); // js 객체 변환

    console.log(reviews[0].title);
}
```

같은 코드를 Node에서 실행하면서 각 단계의 정체를 찍어 봤다.

```text
data = Promise { <pending> }
res 의 정체 = Response | typeof = object | status = 200 | ok = true | content-type = application/json; charset=utf-8
res.json() 결과 = 배열 5개 | reviews[0].title = sunt aut facere repellat provident occaecati excepturi optio reprehenderit
```

`fetch()`도 `earnPoint()`처럼 Promise를 돌려준다. 그걸 `await`해서 받는 `res`는 메모에 적은 "문자열 json"이 아니라 **`Response` 객체**다. 상태 코드(`status`), 성공 여부(`ok`), 헤더, 그리고 아직 읽지 않은 **본문 스트림**을 가지고 있다. 본문은 응답이 도착하는 대로 흘러 들어오기 때문에, 다 읽고 JSON으로 해석하는 `res.json()`도 다시 Promise를 돌려준다. 그래서 `await`가 두 번 필요하다.

본문이 스트림이라는 건 이렇게도 확인된다.

```text
res.json() 두 번째 호출 → TypeError: Body is unusable: Body has already been read
```

한 번 읽은 본문은 다시 읽을 수 없다. 응답 본문을 두 군데서 쓰려면 한 번 읽은 결과(`reviews`)를 변수에 담아 재사용해야 한다.

### 404에서도 fetch는 에러를 던지지 않는다

수업 코드에는 에러 처리가 없다. 주소를 일부러 틀려 봤다.

```text
잘못된 주소 → fetch가 throw 했나? 아니오 | status = 404 | ok = false
수업 코드처럼 reviews[0].title 접근 → TypeError: Cannot read properties of undefined (reading 'title')
```

`fetch`는 서버가 **응답을 보내기만 하면** 404든 500이든 성공으로 처리한다. `reject`되는 건 네트워크가 끊기는 등 응답 자체를 못 받았을 때다. 그래서 에러는 엉뚱하게도 그다음 줄, `reviews[0].title`에서 `TypeError`로 터졌다. 상태 코드는 `res.ok`로 직접 확인해야 한다(예시 코드).

```js
async function getReviews() {
    try {
        const res = await fetch('https://jsonplaceholder.typicode.com/posts?_limit=5');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const reviews = await res.json();
        console.log(reviews[0].title);
    } catch (e) {
        console.log('리뷰를 불러오지 못했습니다:', e.message);
    }
}
```

이 부분은 나중에 React에서 로딩·에러 상태를 다루면서 [fetch와 상태 코드]({{ site.baseurl }}/posts/react-fetch-loading-error-state/)로 다시 만나게 된다.

## 정리

- 콜백은 순서를 지키려면 안으로 중첩된다. Promise는 "나중에 채워질 결과 상자"로 그 중첩을 `.then()` 체인으로 편다. async/await는 그 체인을 위에서 아래로 읽히게 쓴다.
- `await`는 프로그램을 멈추지 않는다. 그 `async` 함수만 멈추고 콜 스택에서 빠진다. 6초를 `await`하는 동안 다음 줄은 0초에 실행됐고 다른 타이머는 55번 돌았다. 동기 `sleep`은 1초 동안 0번이었다.
- `async` 함수는 호출 즉시 Promise를 돌려준다. 같은 함수를 두 번 부르면 두 흐름이 번갈아 진행된다.
- `fetch`의 결과는 문자열이 아니라 `Response`다. 본문은 스트림이라 `json()`도 `await`해야 하고, 한 번만 읽을 수 있다.
- `fetch`는 404/500에서 `reject`하지 않는다. `res.ok`를 직접 확인한다.

## 더 학습하면 좋은 개념

- **마이크로태스크 큐** — Promise의 `.then()`과 `await` 이후 코드는 `setTimeout`의 태스크 큐가 아니라 **마이크로태스크 큐**로 간다. 둘의 우선순위를 알면 `setTimeout(fn, 0)`과 `Promise.resolve().then(fn)` 중 무엇이 먼저 실행되는지 설명할 수 있다.
- **`Promise.all` / `Promise.allSettled`** — 이번 예제는 다음 적립이 이전 결과를 필요로 해서 순서대로 기다려야 했다. 서로 관계없는 요청 여러 개는 `Promise.all`로 동시에 보내면 전체 시간이 가장 긴 요청 하나만큼으로 줄어든다.
- **`AbortController`** — 버튼을 두 번 누르면 요청 두 개가 동시에 진행됐다. 이전 요청을 취소하는 방법이다. React의 요청 경쟁 상태 처리로 이어진다.
- **Top-level await** — 실험 코드는 `.mjs`라서 함수 밖에서도 `await`를 썼다. 모듈에서만 가능한 문법이고, 브라우저의 일반 `<script>`에서는 안 된다.

## 참고 자료

- [MDN - Using promises](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Using_promises)
- [MDN - async function](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/async_function)
- [MDN - await](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/await)
- [MDN - Using the Fetch API](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch)
- [MDN - Response.ok](https://developer.mozilla.org/en-US/docs/Web/API/Response/ok)
