---
layout: post
title: "기다리지 않게 만들었더니 생긴 질문들: @Async에서 @Retryable, @Scheduled까지"
date: 2026-12-18 09:00:00 +0900
description: "결제 시스템 응답 3초를 사용자가 기다리지 않도록 @Async로 바꿨다. 그러자 예외는 어디로 가는지, 스레드 풀이 넘치면 어떻게 되는지, 응답이 안 오면 실패로 볼지 같은 질문이 생겼다. 직접 돌려본 로그와 응답 시간으로 @Async, CompletableFuture, @Retryable, @Scheduled가 각각 어떤 문제를 맡는지 정리했다."
categories: [Exploration]
tags: [java, spring, asynchronous, thread, retry]
mermaid: true
---

## 들어가며

[지난 글]({% post_url 2026-12-17-spring-event-transactional-event-listener %})에서는 스프링 이벤트로 결제와 수강 승인을 떼어냈다. 이번 수업은 그다음 질문에서 시작했다. 이벤트 스토밍 보드의 Hot Spot은 이랬다.

> 결제 시스템 응답이 늦거나 실패하면 수강은 어떻게 되나요?

실습은 세 섹션으로 나뉘어 있었고, 각 섹션의 TODO를 채운 뒤 서버를 직접 띄워 응답 시간과 콘솔 로그를 확인했다.

| 섹션 | 다룬 것 | 풀려는 문제 |
|------|---------|-------------|
| section01 | `@EnableAsync`, `@Async`, `CompletableFuture`, 스레드 풀 | 느린 작업을 요청 스레드에서 떼어내기 |
| section02 | 결제 시스템을 비동기로 호출 | 사용자를 3초 동안 기다리게 하지 않기 |
| section03 | `@Retryable`, `@Scheduled` | 응답이 안 오면 바로 다시 하고, 그래도 안 되면 나중에 확인하기 |

가장 흥미로웠던 건 각 기능을 붙일 때마다 "그럼 이건 어떻게 되지?" 하는 질문이 하나씩 따라 나왔다는 점이다. 그 질문을 따라가면 다음 기능이 왜 필요한지가 보였다.

## section01: @Async는 무엇을 바꾸는가

### 첫 실수: @Async를 클래스에 붙였다

TODO 1은 "`@Async`가 동작하도록 기능을 켠다"였다. 처음에는 이름 그대로 메인 클래스에 `@Async`를 붙였다.

```java
@SpringBootApplication
@Async          // 기능을 켜는 어노테이션이 아니다
public class Section01Application { ... }
```

`@Async`는 "이 메서드를 비동기로 실행해 달라"는 표시일 뿐이다. 그 표시를 읽고 프록시를 만들어 주는 건 `@EnableAsync`가 등록하는 `AsyncAnnotationBeanPostProcessor`다. 기능을 켜는 쪽은 `@EnableAsync`, 표시하는 쪽은 `@Async`다.

```java
@SpringBootApplication
@EnableAsync
public class Section01Application { ... }
```

```java
@Async
public void sendAsync(String to) {
    sleep(2000);
    log.info("[알림] {} 에게 발송 완료", to);
}

@Async
public CompletableFuture<String> send(String channel, String to) {
    sleep(2000);
    return CompletableFuture.completedFuture(channel + " 발송 완료");
}
```

### 직접 돌려본 결과

알림 발송 한 건에 2초가 걸리는 상황에서 엔드포인트별로 응답 시간과 실행 스레드를 비교했다.

| 요청 | 응답 시간 | 알림을 보낸 스레드 | 의미 |
|------|-----------|--------------------|------|
| sync | 2008ms | `nio-8081-exec-2` (요청 스레드) | 요청 스레드가 직접 2초를 기다린다 |
| async | **2ms** | `async-1` | 프록시가 스레드 풀에 맡기고 바로 돌아온다 |
| parallel (이메일 + 문자) | **2015ms** | `async-1`, `async-2` 동시 | 4초가 아니라 2초. `join()`으로 둘 다 기다린다 |
| self-invocation | **4023ms** | `exec-10` (요청 스레드) | `this.sendAsync()`는 프록시를 안 거친다 |

self-invocation이 4초가 걸린 건 `@Transactional`과 같은 이유다. `@Async`도 프록시가 호출을 가로채는 방식이라 같은 클래스 안에서 `this`로 부르면 프록시를 건너뛴다. 어노테이션이 붙어 있어도 아무 일도 일어나지 않는다.

### void 메서드의 예외는 어디로 가는가

`void`를 반환하는 `@Async` 메서드에서 예외를 던져 봤다. HTTP 요청은 18ms 만에 **성공**으로 끝났고, 예외는 콘솔에만 남았다.

```text
[async-2] SimpleAsyncUncaughtExceptionHandler : Unexpected exception occurred invoking async method: ... sendWithError(java.lang.String)
java.lang.IllegalStateException: 홍길동 에게 알림 발송 실패
```

호출한 쪽은 이미 다른 일을 하러 떠났으니 예외를 돌려받을 곳이 없다. 그래서 스프링은 `AsyncUncaughtExceptionHandler`에게 넘기고, 기본 구현은 로그만 남긴다. 결과나 예외를 호출한 쪽에서 알아야 한다면 반환 타입을 `CompletableFuture`로 바꿔야 한다.

### 스레드 풀이 넘치면: 순서가 뒤집힌다

`application.yaml`의 스레드 풀 설정은 이렇다.

```yaml
spring:
  task:
    execution:
      thread-name-prefix: async-
      pool:
        core-size: 2
        queue-capacity: 10
        max-size: 4
```

10건을 한 번에 맡기면 10건 모두 접수됐다. 로그에는 `async-1`, `async-2`만 보였고 2건씩 2초 간격으로 처리됐다. 스레드는 늘지 않고 나머지 8건이 큐에서 기다린 것이다.

20건을 맡기면 **14건 접수, 6건 거절**이었다. 여기서 로그를 보다가 눈에 띈 게 있다.

```text
09:49:14.209 [async-3] [알림] 수강생13 에게 발송 완료
09:49:14.209 [async-2] [알림] 수강생1 에게 발송 완료
09:49:14.209 [async-1] [알림] 수강생2 에게 발송 완료
09:49:14.209 [async-4] [알림] 수강생14 에게 발송 완료
09:49:16.218 [async-4] [알림] 수강생6 에게 발송 완료
...
```

수강생13과 14가 큐에서 기다리던 수강생3~12보다 **먼저** 처리됐다. 작업이 들어올 때 `ThreadPoolExecutor`가 판단하는 순서를 그려 보면 이유가 보인다.

```mermaid
flowchart TD
    A[작업 도착] --> B{실행 중 스레드 < core-size?}
    B -->|Yes| C[새 스레드를 만들고<br/>이 작업을 바로 실행]
    B -->|No| D{큐에 자리가 있나?}
    D -->|Yes| E[큐에서 대기]
    D -->|No| F{스레드 < max-size?}
    F -->|Yes| G[새 스레드를 만들고<br/>이 작업을 바로 실행]
    F -->|No| H[거절<br/>TaskRejectedException]
```

| 수강생 | 가는 곳 |
|--------|---------|
| 1, 2 | core 스레드 2개(`async-1`, `async-2`)가 바로 실행 |
| 3 ~ 12 | 큐 10칸에서 대기 |
| 13, 14 | 큐가 꽉 차서 새 스레드(`async-3`, `async-4`)를 만들고 **바로** 실행 |
| 15 ~ 20 | max-size 4개를 다 써서 거절 |

새로 만든 스레드는 큐에서 꺼내는 게 아니라, 자기를 만들게 한 그 작업을 첫 작업으로 들고 시작한다. 그래서 큐에서 기다리던 작업보다 나중에 들어온 작업이 먼저 끝난다. 스레드 풀이 들어온 순서대로 처리해 준다고 기대하면 안 된다는 걸 로그로 확인한 셈이다.

그리고 스레드가 늘어나는 건 큐가 **꽉 찬 뒤**다. 큐를 무제한으로 두면(스프링 부트 기본값) max-size까지 가는 일이 없어서 스레드는 core 개수에서 늘지 않는다.

## section02: 사용자를 기다리게 하지 않는 결제

결제 시스템(가짜)은 응답에 3초가 걸린다. 결제를 `REQUESTED`로 저장하고 커밋한 다음, 결제 시스템 호출은 다른 스레드에 맡기고 202 Accepted로 바로 응답한다. 결과는 사용자가 `GET /payments/{id}`로 다시 조회한다.

```java
@PostMapping
@ResponseStatus(HttpStatus.ACCEPTED)
public Payment pay(@RequestParam Long enrollmentId, @RequestParam int amount) {
    Payment payment = paymentService.start(enrollmentId, amount);   // 커밋까지 끝남

    Long paymentId = payment.getPaymentId();
    paymentGateway.approve(paymentId, payment.getAmount())          // @Async, 바로 CompletableFuture 반환
            .thenAccept(approved -> paymentService.finish(paymentId, approved));

    return payment;
}
```

```mermaid
sequenceDiagram
    participant U as 사용자
    participant C as Controller (요청 스레드)
    participant G as PaymentGateway (async 스레드)
    participant S as PaymentService
    U->>C: POST /payments
    C->>S: start() - REQUESTED 저장 후 커밋
    C->>G: approve() 맡기기
    C-->>U: 202 Accepted (REQUESTED)
    Note over G: 3초
    G->>S: thenAccept → finish() - COMPLETED / FAILED
    U->>C: GET /payments/{id}
    C-->>U: COMPLETED
```

| 확인 항목 | 결과 |
|-----------|------|
| 결제 요청 응답 시간 | 0.25초, 상태 `REQUESTED` |
| 3.5초 뒤 조회 | `COMPLETED` |
| 결제 시스템 호출과 결과 반영 스레드 | `async-1` (요청 스레드 아님) |
| 거절 모드에서 3.5초 뒤 조회 | `FAILED` |

`start()`가 먼저 커밋을 끝내야 하는 이유도 지난 글과 이어진다. 커밋 전에 async 스레드가 `finish()`에서 결제를 조회하면 아직 저장되지 않은 결제라 찾을 수 없다.

여기서 질문이 하나 생긴다. 결제 시스템이 아예 응답을 안 주면 어떻게 될까? 그 답이 section03이다.

## section03: 응답이 안 오면 바로 다시, 그래도 안 되면 나중에

### "응답 시간 초과"는 실패가 아니라 "모름"이다

수업에서 가장 오래 생각하게 된 문장이다. 결제 시스템이 시간 초과를 냈다고 해서 결제가 안 된 게 아니다. 결제 시스템은 이미 승인했는데 응답만 늦었을 수도 있다. 그래서 실패를 두 종류로 나눴다.

| 실패 종류 | 예시 | 다시 하면? | 처리 |
|-----------|------|------------|------|
| 일시적 장애 | 응답 시간 초과, 연결 끊김 | 성공할 수 있다 | 재시도 O |
| 업무상 거절 | 카드 한도 초과 | 몇 번을 해도 같다 | 재시도 X, 바로 `FAILED` |

### @Retryable: 지금 몇 번 더 해 보기

Spring Framework 7부터는 별도 라이브러리 없이 `spring-context`에 `@Retryable`이 들어 있다. `@EnableResilientMethods`로 기능을 켠다.

```java
@EnableAsync
@EnableResilientMethods
@EnableScheduling
@SpringBootApplication
public class Section03Application { ... }
```

```java
@Async
@Retryable(includes = GatewayTimeoutException.class, maxRetries = 3, delay = 500, multiplier = 2)
public CompletableFuture<Boolean> approve(Long paymentId, int amount) { ... }
```

| 속성 | 값 | 의미 |
|------|----|------|
| `includes` | `GatewayTimeoutException.class` | 이 예외일 때만 재시도. 거절은 재시도하지 않는다 |
| `maxRetries` | 3 | 재시도 횟수. 첫 호출은 세지 않으므로 최대 4번 호출 |
| `delay` | 500 | 첫 재시도 전 0.5초 대기 |
| `multiplier` | 2 | 대기 시간을 0.5초 → 1초 → 2초로 늘린다 (지수 백오프) |

간격을 늘리는 이유는 장애가 난 시스템에 요청을 계속 쏟아부어 더 힘들게 만들지 않기 위해서다.

시간 초과를 2번 내도록 설정하고 결제를 요청했더니 로그가 이렇게 찍혔다.

```text
09:43:55.712 [async-1] [결제 시스템] 승인 요청 - paymentId=1
09:43:56.727 [async-1] [결제 시스템] 결제 처리 (paymentId 당 한 번만 실행된다.) - paymentId=1, 승인=true
09:43:56.727 [async-1] [결제 시스템] 응답 시간 초과 - paymentId=1
09:43:57.230 [async-1] [결제 시스템] 승인 요청 - paymentId=1        ← 0.5초 뒤
09:43:58.244 [async-1] [결제 시스템] 응답 시간 초과 - paymentId=1
09:43:59.246 [async-1] [결제 시스템] 승인 요청 - paymentId=1        ← 1초 뒤
09:44:00.267 [async-1] [결제] 결제 완료됨 - paymentId=1
```

여기서 두 가지가 보였다.

1. **재시도가 전부 `async-1` 한 스레드에서 일어났다.** 공식 문서에 따르면 `@Async`와 `@Retryable`을 같이 쓰면 advice 순서가 `Async (OUTER) → Retry (INNER) → target method`다. 비동기 실행기에 한 번 맡겨지고, 그 스레드 안에서 재시도가 돈다. 사용자는 이미 202를 받았으니 기다리지 않는다. 대신 재시도하는 동안 async 스레드 하나를 계속 붙잡고 있다. section01에서 본 스레드 풀 크기와 같이 생각해야 하는 부분이다.
2. **"결제 처리"는 한 번만 찍혔다.** 승인 요청은 3번 갔지만 결제 시스템은 `paymentId`를 멱등 키로 보고, 이미 처리한 결제면 처음 결과를 그대로 돌려준다. 재시도를 하려면 받는 쪽이 같은 요청을 여러 번 받아도 한 번만 처리해야 한다. 그래야 재시도해도 두 번 결제되지 않는다.

거절 모드에서는 승인 요청이 **딱 한 번**만 찍히고 바로 `FAILED`가 됐다. `includes`에 없는 경우라서 재시도하지 않았다.

### @Scheduled: 재시도를 다 써도 안 되면, 나중에 조회해서 마무리

시간 초과를 10번 내도록 바꾸면 재시도 3번으로는 부족하다. 4번째 호출까지 실패하면 컨트롤러의 `exceptionally`로 넘어간다. 여기서 결제를 `FAILED`로 바꾸지 않고 `REQUESTED`로 남겨 둔다. 결과를 "모르는" 상태이기 때문이다.

이 결제를 마무리하는 게 스케줄러다.

```java
@Scheduled(fixedDelay = 5000)
@Transactional
public void recheckRequestedPayments() {
    List<Payment> payments = paymentRepository.findByStatusAndRequestedAtBefore(
            Payment.Status.REQUESTED, LocalDateTime.now().minusSeconds(15));
    for (Payment payment : payments) {
        Boolean result = paymentGateway.findResult(payment.getPaymentId());
        payment.finish(result != null && result);   // null = 요청이 도착하지 않음 -> 실패
    }
}
```

| 선택 | 이유 |
|------|------|
| `fixedDelay` (`fixedRate` 아님) | 이전 실행이 **끝나고** 5초 뒤에 실행한다. 작업이 길어져도 실행이 겹치지 않는다 |
| 15초 기준 | 재시도에 걸리는 최대 시간보다 넉넉하게 잡는다. 아직 재시도 중인 결제를 건드리지 않기 위해서다 |
| 다시 결제하지 않고 **조회** | 결제 시스템에 남은 기록을 확인할 뿐이라 두 번 결제될 위험이 없다 |
| `Payment.finish()`는 `REQUESTED`일 때만 상태를 바꾼다 | 재시도와 스케줄러가 같은 결제를 두 번 반영해도 결과가 같다 (멱등) |

실제로 돌려 보니 시간 순서가 이렇게 흘렀다.

```mermaid
sequenceDiagram
    participant A as async-2
    participant G as 결제 시스템
    participant DB as DB
    participant SC as scheduling-1
    Note over DB: 09:44:02 REQUESTED 저장
    A->>G: 승인 요청 (1회 + 재시도 3회)
    G-->>A: 4번 모두 시간 초과 (결제는 이미 승인됨)
    Note over A: 09:44:09 재시도 모두 실패 → REQUESTED 유지
    Note over DB: 10초 뒤 조회해도 REQUESTED
    SC->>DB: 09:44:17 15초 넘은 REQUESTED 조회
    SC->>G: findResult(paymentId)
    G-->>SC: true
    SC->>DB: COMPLETED
```

재시도 간격은 로그에서 0.5초 → 1초 → 2초로 늘어났다. 결제는 요청 15초 뒤인 09:44:17에 `scheduling-1` 스레드에서 `COMPLETED`로 정리됐다.

```text
09:44:17.102 [scheduling-1] [결제 재확인] paymentId=2, 결제 시스템 기록=true -> COMPLETED
```

## 정리: 질문이 다음 기능을 불렀다

```mermaid
flowchart LR
    A[느린 작업] -->|"@Async"| B[사용자는 안 기다림]
    B --> C{결과가 필요한가?}
    C -->|Yes| D[CompletableFuture]
    C -->|No| E[void: 예외는 로그로만]
    D --> F{응답이 안 오면?}
    F -->|일시적 장애| G["@Retryable<br/>지금 몇 번 더"]
    G -->|그래도 실패| H["REQUESTED 유지<br/>@Scheduled가 나중에 조회"]
    F -->|업무상 거절| I[바로 FAILED]
```

| 기능 | 맡은 문제 | 대가 |
|------|-----------|------|
| `@Async` | 요청 스레드를 붙잡지 않기 | 예외 전달, 실행 순서, 스레드 풀 크기를 직접 신경 써야 한다 |
| `CompletableFuture` | 비동기 결과를 이어서 처리하기 | 콜백(`thenAccept`, `exceptionally`)이 다른 스레드에서 돈다 |
| `@Retryable` | 일시적 장애를 "지금" 넘기기 | 재시도하는 동안 스레드를 붙잡는다. 받는 쪽이 멱등해야 한다 |
| `@Scheduled` | 재시도로도 안 된 건, 서버가 꺼져 사라진 작업을 "나중에" 정리하기 | 결과가 늦게 확정된다. 서버가 여러 대면 중복 실행된다 |

배운 점을 한 줄로 줄이면 이렇다. 비동기로 바꾸는 순간 "실패"를 세 가지로 나눠 생각해야 했다. 확실히 실패한 것, 다시 하면 될 것, 그리고 결과를 모르는 것이다. 특히 마지막 경우를 실패로 단정하지 않고 `REQUESTED`로 남겨 두는 설계가 가장 인상 깊었다.

## 더 생각해 볼 것

- **분산 스케줄러 락 (ShedLock 등)** — 서버를 여러 대 띄우면 `@Scheduled`가 모든 서버에서 동시에 돈다. 실무에서는 한 서버만 실행하게 막아야 한다.
- **스레드 풀 분리와 거절 정책** — 재시도가 async 스레드를 오래 붙잡으면 알림 같은 다른 `@Async` 작업까지 밀린다. 작업 종류별로 Executor를 나누고 `RejectedExecutionHandler`를 고르는 방법을 알아 두면 좋다.
- **멱등 키(Idempotency Key)** — 이번 실습에서는 `paymentId`가 그 역할을 했다. 실제 PG사 API가 멱등 키를 어떻게 받는지 보면 재시도 설계가 더 구체적으로 보인다.
- **Jitter와 Circuit Breaker** — 재시도 간격을 조금씩 흩뜨리면 여러 요청이 같은 순간에 몰리지 않는다. 장애가 길어지면 아예 호출을 끊는 서킷 브레이커가 다음 단계다.
- **Transactional Outbox 패턴** — 서버가 꺼지면 메모리의 비동기 작업은 사라진다. 이번에는 스케줄러가 보완했지만, "할 일"을 DB에 먼저 남기는 방식도 비교해 볼 만하다.

## 참고 자료

- [Spring Framework Reference - Resilience Features (@Retryable, @EnableResilientMethods)](https://docs.spring.io/spring-framework/reference/core/resilience.html)
- [Spring Framework Javadoc - @Retryable](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/resilience/annotation/Retryable.html)
- [Spring Framework Reference - Task Execution and Scheduling (@Async, @Scheduled)](https://docs.spring.io/spring-framework/reference/integration/scheduling.html)
- [Spring Boot Reference - Task Execution and Scheduling (spring.task.execution)](https://docs.spring.io/spring-boot/reference/features/task-execution-and-scheduling.html)
- [Java SE 21 API - ThreadPoolExecutor](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/ThreadPoolExecutor.html)
