---
layout: post
title: "잠갔는데 아직 열려 있다: 늦게 온 세션 응답과 실패한 다시 읽기"
date: 2026-12-03 17:12:00 +0900
description: "매장 PC를 같이 쓰는 서비스에서 원장 PIN을 잠갔는데, 화면에는 'PIN 인증 중' 표시와 전체 연락처가 그대로 남는 문제가 세 번 연달아 나왔다. 늦게 도착한 결제 응답, 잠금 전에 출발한 세션 응답, 잠금 뒤 실패한 다시 읽기. 같은 뿌리를 가진 세 버그를 팀원과 나눠 고친 과정과, 마지막 실패 경로를 막은 방법을 정리했다."
categories: [Troubleshooting]
tags: [react, typescript, race-condition, session, fetch]
mermaid: true
---

## 들어가며

Keepsy는 뷰티샵 매장 PC 한 대를 직원 여럿이 같이 쓰는 고객관리 서비스다. 그래서 POS처럼 PIN으로 근무자를 바꾸고, 매출이나 고객 전체 연락처 같은 민감한 기능은 원장 PIN으로 잠근다. PIN 인증은 10분 뒤 풀리고, 상단바의 [잠금] 버튼으로 바로 잠글 수도 있다.

권한 검사는 서버가 한다. 잠긴 상태에서 전체 연락처 API를 부르면 403이다. 문제는 화면이었다. **서버는 잠겼는데 화면에는 열린 정보가 남는** 버그가 코드 동결 직전에 세 번 연달아 나왔다.

프론트의 세션 상태는 모듈 변수 하나에 두고, `useSyncExternalStore`로 화면 여러 곳이 같은 값을 구독하는 구조다.

```ts
let current: Session | null = null;  // pinStaff, pinExpiresAt, currentStaff ...
export function useSession() {
  return useSyncExternalStore(subscribe, () => current, () => null);
}
```

## 버그 1: 잠근 뒤 도착한 결제 이력 응답

먼저 팀원이 찾아 고친 버그다. 고객 상세에서 「결제 이력 보기」를 누르고 응답을 기다리는 사이 [잠금]을 누르면, 늦게 도착한 응답이 그대로 저장돼 잠긴 화면에 결제 금액이 보였다.

전에 [useEffect의 ignore 플래그로 늦게 온 응답 버리기]({{ site.baseurl }}/posts/react-use-effect-race-condition-ignore-flag/)를 정리했는데, 같은 종류였다. 다른 점은 이번에는 요청을 보낸 "id"가 바뀐 게 아니라 **권한**이 바뀌었다는 것이다. 수정은 응답을 저장하기 직전에 현재 권한을 ref로 다시 확인하는 것이었다.

## 버그 2: 잠금 전에 출발한 세션 응답

두 번째도 팀원이 고쳤다. 이번에는 세션 자체였다.

`refreshSession()`은 화면 여러 곳이 동시에 처음 세션을 읽을 때 요청을 한 번만 보내려고, 진행 중인 요청이 있으면 그 Promise를 같이 받았다.

```ts
// 수정 전 (단순화)
let loading: Promise<Session | null> | null = null;
export function refreshSession() {
  loading ??= api<Session>('/api/session').then(set).finally(() => (loading = null));
  return loading;
}
```

그런데 [잠금] 직전에 다른 화면이 세션 읽기를 보내 놓았다면, 잠금 뒤의 `refreshSession()`은 새로 읽지 않고 **잠금 전에 출발한 요청**을 같이 받는다. 그 응답에는 당연히 "PIN 인증 중"이 들어 있다.

```mermaid
sequenceDiagram
    participant UI as 화면
    participant S as session.ts
    participant API as 서버
    UI->>S: refreshSession() (다른 화면)
    S->>API: GET /api/session ①
    UI->>API: DELETE /api/session/pin (잠금)
    API-->>UI: 200 (서버는 잠김)
    UI->>S: refreshSession()
    Note over S: 진행 중인 ①을 같이 받음
    API-->>S: ① 응답: pinStaff = 원장
    S-->>UI: 화면은 계속 "PIN 인증 중"
```

수정은 두 가지였다.

- 상태를 바꾼 뒤에는 `refreshSession({ fresh: true })`로 진행 중인 요청을 공유하지 않고 새로 보낸다.
- 요청마다 순번을 붙이고, **가장 나중에 출발한 요청의 응답만** 반영한다.

```ts
export function refreshSession(options?: { fresh?: boolean }) {
  if (loading && !options?.fresh) return loading;
  const seq = ++latest;
  const request = api<Session>('/api/session').then((s) => {
    if (seq !== latest) return loading ?? current; // 더 나중에 출발한 읽기가 있다
    set(s);
    return s;
  });
  // ... catch / finally 생략
  loading = request;
  return request;
}
```

모든 읽기를 항상 새로 보내는 대안도 있었지만, 처음 화면을 열 때 같은 요청이 여러 번 나가게 된다. 그래서 "상태를 바꾼 뒤에만 새로 읽기 + 순번으로 옛 응답 버리기"를 골랐다.

## 버그 3: 잠금 뒤 다시 읽기가 실패하면

여기서부터가 내가 맡은 부분이다. 버그 2의 수정을 최종 회귀 검증하면서 Playwright로 `GET /api/session` 응답을 조작해 봤다. 지연시키면 응답이 도착하는 순간 결국 잠겼다. 그런데 **실패**시키면 끝까지 잠기지 않았다.

| 잠금 뒤 다시 읽기 | 화면 |
| --- | --- |
| 정상 응답 | 잠김 (정상) |
| 3초 지연 | 응답이 올 때까지 "PIN 인증 중" 유지 |
| 500 응답 | **계속 "PIN 인증 중", 전체 연락처 보임** |
| 네트워크 실패 | **계속 "PIN 인증 중", 전체 연락처 보임** |

### 원인: 화면 상태가 "다시 읽기 결과"로만 바뀐다

`lockPin()`은 DELETE가 성공한 뒤 다시 읽어서 그 결과로 화면을 바꿨다. 다시 읽기가 실패하면 "지금 값은 그대로 두고 실패만 알린다"는 규칙 때문에 이전 상태, 즉 PIN 인증 중 상태가 남았다. PIN이 10분이 지나 자연히 만료될 때도 같았다. 만료 타이머가 다시 읽기를 보내는데, 그게 실패하면 만료된 PIN 표시가 계속 남았다.

일반적인 화면이라면 "읽기 실패 시 이전 값 유지"가 맞다. 잠깐 네트워크가 끊겼다고 화면이 비면 곤란하다. 문제는 **서버에서 이미 확정된 사실**까지 다시 읽기 결과를 기다리고 있었다는 점이다.

### 해결: 확정된 사실은 기다리지 않고 바로 반영한다

```ts
/** 화면의 PIN 인증만 내린다. 현재 근무자 · 매장 로그인은 그대로 둔다 */
function dropPin(): void {
  if (current?.pinStaff || current?.pinExpiresAt) {
    set({ ...current, pinStaff: null, pinExpiresAt: null });
  }
}

export async function lockPin(): Promise<void> {
  try {
    await api('/api/session/pin', { method: 'DELETE' });
  } catch {
    return; // 잠금 자체가 실패했으면 아무것도 바꾸지 않는다
  }
  dropPin(); // 서버 잠금은 성공했다: 다시 읽기가 늦거나 실패해도 바로 내린다
  await refreshSession({ fresh: true });
}
```

자연 만료 쪽은 조금 더 조심해야 했다. 처음에는 "만료 타이머가 울리면 무조건 PIN을 내리고 다시 읽기"를 생각했다. 그런데 다른 탭에서 [연장]을 눌렀다면 서버에서는 아직 유효하다. 무조건 내리면 잠깐 잠겼다 풀리면서, 열어 둔 전체 연락처가 다시 가려지는 회귀가 생긴다.

그래서 **다시 읽기가 실패했고, 만료 시각도 이미 지났을 때만** 내리기로 했다.

```ts
.catch(() => {
  if (seq !== latest) return loading ?? current;
  if (pinExpired(current)) dropPin(); // 만료 시각이 지난 PIN은 서버에서도 이미 풀렸다
  failed = true;
  notify();
  return null;
});
```

| 상황 | 판단 |
| --- | --- |
| 잠금 DELETE 성공 | 서버에서 확정 → 바로 내림 |
| 만료 뒤 다시 읽기 성공 | 응답을 따른다 (다른 탭 연장이면 유지) |
| 만료 뒤 다시 읽기 실패 + 만료 시각 지남 | 서버에서도 풀렸다 → 내림 |
| 만료 전 다시 읽기 실패 | 일시적인 실패일 수 있다 → 유지 |

## 결과

- 테스트 5개를 더했다. 잠금 뒤 다시 읽기 500 · 네트워크 실패 · 지연, 만료 뒤 다시 읽기 실패, 만료 전 실패 시 유지. 앞의 4개는 수정을 빼고 돌리면 실패하는 것을 확인했다. 프론트 테스트는 250개에서 255개가 됐다.
- 브라우저에서 같은 조작을 다시 해 보니 세 경우 모두 상단 PIN 표시가 바로 내려가고, 전체 번호가 마스킹으로 돌아가고(`010-****-0000` 형태), 결제 금액이 숨겨졌다.
- 남은 동작도 적어 두었다. 만료 타이머의 다시 읽기가 실패가 아니라 **지연**되는 동안은 응답이 올 때까지 이전 표시가 남는다. 서버는 만료 시각부터 막으므로 데이터는 새지 않는다.

## 배운 점

- 같은 뿌리의 버그가 세 번 나온 이유는 "화면 상태는 서버 응답으로만 바뀐다"는 가정 하나였다. 응답이 늦거나(1, 2), 오래됐거나(2), 오지 않으면(3) 화면이 서버와 어긋난다.
- 비동기 결과를 반영할 때는 세 가지를 물어야 했다. 이 응답은 최신인가? 그 사이 조건(권한)이 바뀌지 않았나? 응답이 안 오면 무엇을 믿을까?
- 서버가 이미 성공을 돌려준 사실은 다시 읽기를 기다릴 필요가 없다. 반대로 확신할 수 없는 경우(만료 전 실패)는 성급하게 바꾸지 않는다.
- 권한 검사는 서버가 해서 데이터는 새지 않았다. 하지만 공용 PC에서 화면에 남은 전체 연락처는 그 자체로 노출이다. 화면 표시도 보안 요구사항의 일부였다.

## 더 학습하면 좋은 개념

- **AbortController** — 늦은 응답을 무시하는 대신 요청 자체를 취소한다. 순번 방식과 같이 쓰면 불필요한 네트워크도 줄일 수 있다.
- **TanStack Query의 invalidate · cancelQueries** — 서버 상태 라이브러리가 "오래된 응답"과 "다시 읽기"를 어떻게 다루는지 비교해 볼 만하다.
- **낙관적 업데이트(Optimistic Update)** — 이번 `dropPin()`은 서버 성공 뒤에 바로 반영하는 방식이었다. 성공 전에 반영하고 실패하면 되돌리는 패턴과의 차이.
- **`useSyncExternalStore`** — React 밖의 저장소를 화면 여러 곳이 일관되게 구독하는 방법. 이번 세션 모듈의 바탕이다.

## 참고 자료

- [React 공식 문서 - useSyncExternalStore](https://react.dev/reference/react/useSyncExternalStore)
- [React 공식 문서 - useEffect: Fetching data with Effects](https://react.dev/reference/react/useEffect#fetching-data-with-effects)
- [MDN - AbortController](https://developer.mozilla.org/en-US/docs/Web/API/AbortController)
