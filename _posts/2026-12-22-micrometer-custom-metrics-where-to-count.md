---
layout: post
title: "무엇을, 어디서 셀 것인가: Micrometer 커스텀 메트릭을 놓는 네 자리"
date: 2026-12-22 12:24:40 +0900
description: "LMS 서버에 커스텀 메트릭을 붙였다. Interceptor, AOP, ControllerAdvice, 도메인 코드는 각자 볼 수 있는 것이 달랐다. API는 202로 성공했는데 결제는 실패한 경우를 통해, 운영에 필요한 지표를 어떻게 설계하고 어디서 세야 하는지 정리했다."
categories: [Exploration]
tags: [java, spring-boot, observability, micrometer, aop]
mermaid: true
---

## 들어가며

[지난 글]({{ site.baseurl }}/posts/spring-boot-actuator-health-metrics-loggers/)에서 Actuator가 코드 한 줄 없이 보여 주는 메트릭을 살펴봤다. 그런데 두 가지가 아쉬웠다.

- 기본 메트릭 `http.server.requests`에는 **도메인** 태그가 없다. "결제 쪽 API가 느린가?"를 한 번에 물을 수 없다.
- 정원 초과는 정상적인 거절인데 **500**으로 세어졌다.

그래서 이번에는 같은 LMS 서버(강좌, 수강 신청, 결제)에 메트릭을 직접 붙였다. 처음에는 `MeterRegistry` 사용법을 익히는 실습이라고 생각했는데, 실제로 고민할 거리는 **무엇을, 어디서 세느냐**였다.

오늘 수업을 관통한 메시지는 "구현 위주가 아니라 **운영 위주의 개발자**가 되어야 한다"였다. 구현만 생각하면 결제 API가 202를 돌려주는 순간 일이 끝난다. 운영까지 생각하면 질문이 이어진다. 그 결제는 정말 완료됐을까? 실패가 늘고 있다면 나는 그걸 어떻게 알 수 있을까?

## 먼저 정할 것: 무엇을 셀 것인가

Actuator는 이미 메모리, CPU, 스레드, 요청 수 같은 **시스템 지표**를 보여 준다. 하지만 이 숫자로는 서버가 버티고 있는지만 알 수 있고, 서비스가 제 역할을 하는지는 알 수 없다. 그건 우리 서비스에 맞춰 직접 설계해야 한다.

그래서 메트릭 이름보다 **운영하면서 묻게 될 질문**을 먼저 놓고 정리해 봤다. LMS에서 핵심은 수강생이 결제를 마치고 강의를 듣게 되는 것이다.

| 운영 중에 묻는 질문 | 지표 | 메트릭 |
|---------------------|------|--------|
| 수강생이 결제에 성공하고 있나? | 결제 성공률 | `lms.payment.results` |
| 거절이 아닌 진짜 장애가 늘었나? | 서버 오류율 | `lms.api.errors`, `lms.api` |
| 어느 도메인이 느린가? | 도메인별 응답 시간 | `lms.api`, `lms.command` |
| 느린 게 우리 탓인가, 외부 탓인가? | 외부 시스템 호출 시간 | `lms.external` |

첫 줄이 핵심 비즈니스 지표이고, 나머지는 그 숫자가 나빠졌을 때 원인을 좁혀 가는 지표다.

## 네 자리

| 자리 | 메트릭 | 볼 수 있는 것 | 못 보는 것 |
|------|--------|---------------|------------|
| Interceptor | `lms.api` | 모든 API의 요청 수, 시간, 상태 코드 | 웹 요청 밖에서 도는 코드 |
| AOP | `lms.command`, `lms.external` | 메서드의 실행 시간과 예외 | 정상 반환된 값의 의미 |
| ControllerAdvice | `lms.api.errors` | 컨트롤러 밖으로 나온 예외와 상태 코드 | 예외가 아닌 실패 |
| 도메인 코드 | `lms.payment.results` | 결제 성공과 실패의 의미 | 직접 세지 않은 것 전부 |

결제 한 건의 흐름에 놓으면 이렇다.

```mermaid
sequenceDiagram
    participant C as 수강생
    participant W as 웹 요청 스레드
    participant A as @Async 스레드
    C->>W: POST /payments
    Note over W: Interceptor: lms.api 시작
    W->>W: PaymentService.start()
    Note over W: AOP: lms.command (start)
    W->>A: PaymentGateway.approve()
    W-->>C: 202 Accepted
    Note over W: Interceptor: lms.api 끝
    A->>A: 결제 시스템 응답 대기 (3초)
    Note over A: AOP: lms.external
    A->>A: PaymentService.finish()
    Note over A: AOP: lms.command (finish)<br/>도메인: lms.payment.results
```

수강생이 202를 받은 뒤에 정작 중요한 일이 벌어진다. 웹 요청만 재서는 이 뒷부분을 알 수 없다.

## 1. Interceptor: 모든 API를 도메인별로

`preHandle`에서 시간을 재기 시작하고, 응답이 끝난 뒤 `afterCompletion`에서 멈춘다.

```java
@Override
public void afterCompletion(HttpServletRequest request, HttpServletResponse response,
                            Object handler, Exception ex) {
    if (!(handler instanceof HandlerMethod method)) {
        return;
    }
    Timer timer = Timer.builder("lms.api")
            .tag("domain", StringUtils.unqualify(method.getBeanType().getPackageName()))
            .tag("api", request.getMethod() + " "
                    + request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE))
            .tag("status", String.valueOf(response.getStatus()))
            .register(meterRegistry);
    ((Timer.Sample) request.getAttribute(SAMPLE)).stop(timer);
}
```

`domain` 값은 컨트롤러의 패키지 이름에서 꺼낸다. 패키지를 도메인별로 나눠 둔 덕분에 `com.wanted.lms.payment`가 그대로 `payment` 태그가 된다. `afterCompletion`은 예외 처리가 끝난 뒤에 불리므로, 아래 ControllerAdvice가 정한 상태 코드까지 담을 수 있다.

### 태그에 실제 id를 넣으면 안 되는 이유

`api` 태그에는 `/payments/1`이 아니라 경로 패턴 `/payments/{paymentId}`를 넣었다. 메트릭은 **태그 값의 조합마다 따로** 만들어진다. 실제 id를 넣으면 결제 건수만큼 메트릭이 늘어나고, 그만큼 메모리와 저장 공간을 쓴다. 태그에는 값의 종류가 정해진 것만 넣어야 한다. 한 건 한 건을 추적하는 일은 로그의 몫이다.

## 2. AOP: 웹 요청 밖까지

```java
@Around("within(com.wanted.lms..*Service)")
public Object command(ProceedingJoinPoint joinPoint) throws Throwable { ... }

@Around("@annotation(externalSystem)")
public Object external(ProceedingJoinPoint joinPoint, ExternalSystem externalSystem) throws Throwable {
    return record(joinPoint, "lms.external", "system", externalSystem.value());
}
```

두 포인트컷은 고르는 기준이 다르다.

- `within(...)`은 **위치**로 고른다. `*Service`의 메서드를 모두 잰다.
- `@annotation(...)`은 **특징**으로 고른다. 도메인과 상관없이 `@ExternalSystem`을 붙인 메서드만 잰다.

시간을 남기는 코드는 하나로 모았다. `finally`에서 멈추므로 실패한 호출의 시간도 남고, 예외는 그대로 다시 던져서 원래 동작을 바꾸지 않는다.

```java
Timer.Sample sample = Timer.start(meterRegistry);
String exception = "none";
try {
    return joinPoint.proceed();
} catch (Throwable e) {
    exception = e.getClass().getSimpleName();
    throw e;
} finally {
    sample.stop(Timer.builder(name).tags(tags).tags("exception", exception).register(meterRegistry));
}
```

`PaymentService.finish()`는 `@Async` 스레드에서 이어지는 작업이라 Interceptor가 볼 수 없다. AOP는 스레드가 아니라 메서드 호출을 감싸므로 이것도 잰다.

### 오타는 에러가 나지 않는다

코드를 다시 점검하다가 `@ExternalSystem("payment-gateway")`를 `"payments-gateway"`로 잘못 적은 것을 발견했다. 태그 값은 그냥 문자열이라 컴파일도 되고 측정도 된다. 다만 `tag=system:payment-gateway`로 조회하면 찾을 수 없다. 대시보드나 알람이 이 이름을 보고 있었다면 조용히 비어 있었을 것이다. **메트릭 이름과 태그 값도 다른 도구가 의존하는 약속**이다.

## 3. ControllerAdvice: 거절과 장애를 나누기

```java
HttpStatus status = switch (e) {
    case IllegalStateException rejected -> HttpStatus.CONFLICT;     // 정원 초과
    case NoSuchElementException notFound -> HttpStatus.NOT_FOUND;   // 없는 강좌, 수강, 결제
    default -> HttpStatus.INTERNAL_SERVER_ERROR;
};
meterRegistry.counter("lms.api.errors",
        "domain", domain, "status", String.valueOf(status.value()),
        "exception", e.getClass().getSimpleName()).increment();
```

정원이 찬 강좌를 신청하고, 없는 수강을 결제해 봤다.

| 확인 | 결과 |
|------|------|
| 정원 초과 신청 | 409 (지난 모듈에서는 500) |
| 없는 수강 결제 | 404 |
| `lms.api.errors` | `COUNT = 2` |
| `lms.api.errors?tag=status:500` | 404 |

마지막 404는 고장이 아니다. 이 Counter는 해당 태그 조합을 **처음 셀 때** 만들어지므로, 500이 한 번도 없었다면 조회할 메트릭도 없다. "0"과 "아직 없음"이 다르다는 점은 알람을 만들 때도 조심해야 할 것 같다.

이제 `서버 오류율 = 5xx 수 ÷ 전체 요청 수`를 구해도 정원 마감이 섞이지 않는다.

## 4. 도메인 코드: API는 성공, 결제는 실패

이번 실습에서 가장 흥미로웠던 지점이다. 결제 시스템을 거절 모드로 바꾸고 결제하면 어떻게 될까?

- API 응답은 **202**다. 요청은 정상적으로 접수됐다.
- `approve()`는 예외 없이 `false`를 돌려준다. AOP가 보기에는 `exception = none`이다.
- 예외가 없으니 ControllerAdvice도 불리지 않는다.

앞의 세 자리에서는 **모두 정상**이다. 그런데 수강생은 결제를 못 했다. `false`가 "결제 실패"라는 뜻임을 아는 곳은 도메인뿐이라서, `PaymentService.finish()`에서 직접 센다.

```java
meterRegistry.counter("lms.payment.results", "result", approved ? "completed" : "failed")
        .increment();
```

이 숫자가 있으면 `결제 성공률 = completed ÷ (completed + failed)`를 구할 수 있다. 오류율이 0%여도 결제 성공률이 떨어지고 있다면 서비스에는 문제가 있는 것이다.

## 정리: 자리를 고르는 질문

```mermaid
flowchart TD
    Q1{도메인만 아는<br/>결과인가?} -->|Yes| D[도메인 코드]
    Q1 -->|No| Q2{API 예외를<br/>세려는가?}
    Q2 -->|Yes| E[ControllerAdvice]
    Q2 -->|No| Q3{모든 API에<br/>공통인가?}
    Q3 -->|Yes| I[Interceptor]
    Q3 -->|No| A[AOP]
```

공통으로 잴 수 있는 것은 Interceptor와 AOP에 맡기면 도메인 코드가 깨끗하게 남는다. 유지보수에도 유리하다. 새 도메인에 `*Service`를 추가하면 측정 코드를 쓰지 않아도 `lms.command`에 잡히고, 새 외부 시스템은 `@ExternalSystem` 하나만 붙이면 된다. 측정 방식을 바꿀 때도 `metrics` 패키지만 고치면 된다.

하지만 모든 메트릭을 도메인 밖으로 빼는 것이 정답은 아니었다. **의미를 아는 곳에서 세야 하는 숫자**가 있고, 서비스가 제 역할을 하는지는 그 숫자가 말해 준다.

운영 위주로 개발한다는 건 배포한 뒤에 모니터링 도구를 붙이는 일이 아니었다. 기능을 만들 때 "이게 잘 돌고 있다는 걸 무엇으로 알 수 있지?"를 함께 묻고, 그 답을 코드에 남겨 두는 일에 가까웠다.

## 더 알아볼 것

- **백분위(p95)와 Prometheus**: 평균은 느린 소수의 요청을 가린다. `lms.api`와 `lms.external`은 구간별 개수(histogram)를 내보내도록 설정해 두었고, 다음 모듈에서 Prometheus로 p95를 계산한다.
- **예외 타입과 상태 코드의 연결**: `IllegalStateException`은 라이브러리도 던질 수 있다. 그러면 진짜 장애가 409로 숨는다. 정원 초과 전용 예외를 만드는 편이 더 안전해 보인다.
- **트랜잭션과 카운터**: 카운터는 롤백되지 않는다. `finish()` 안에서 센 뒤 커밋이 실패하면 숫자와 DB가 어긋난다. 정확도가 중요하다면 커밋 이후에 세는 방법을 찾아봐야 한다.

## 참고 자료

- [Spring Boot Reference - Metrics](https://docs.spring.io/spring-boot/reference/actuator/metrics.html)
- [Micrometer - Timers](https://docs.micrometer.io/micrometer/reference/concepts/timers.html)
- [Micrometer - Counters](https://docs.micrometer.io/micrometer/reference/concepts/counters.html)
- [Micrometer - Naming Meters](https://docs.micrometer.io/micrometer/reference/concepts/naming.html)
- [Spring Framework - Interception](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-servlet/handlermapping-interceptor.html)
- [Spring Framework - Declaring a Pointcut](https://docs.spring.io/spring-framework/reference/core/aop/ataspectj/pointcuts.html)
