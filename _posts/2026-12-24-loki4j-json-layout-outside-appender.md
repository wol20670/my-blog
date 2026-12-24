---
layout: post
title: "로그는 Loki에 도착했는데 JSON이 아니었다: 한 칸 밖에 놓인 message 태그"
date: 2026-12-24 10:30:00 +0900
description: "Logback의 JsonLayout 설정을 appender 밖에 두었더니 앱은 정상으로 뜨고 로그도 전송되는데 본문만 일반 텍스트였다. 배너 위 WARN 두 줄에서 원인을 찾고, MDC와 TaskDecorator로 @Async 스레드까지 requestId를 이은 뒤 LogQL로 확인한 과정을 정리했다."
categories: [Troubleshooting]
tags: [java, spring-boot, observability, loki, logback, mdc]
mermaid: true
---

## 들어가며

[지난 글]({{ site.baseurl }}/posts/micrometer-custom-metrics-where-to-count/)에서는 LMS 서버(강좌, 수강 신청, 결제)에 메트릭을 붙였다. 메트릭은 결제 실패가 **얼마나** 늘었는지 알려 준다. 하지만 **어느 결제가, 어떤 요청에서** 실패했는지는 로그를 봐야 한다.

그래서 이번에는 로그를 Loki로 보냈다. 목표는 로그를 문장이 아니라 데이터로 쓰는 것이었다. 로그 한 줄이 JSON이면 이렇게 필드로 거를 수 있다.

```text
{app="lms"} | json | event="결제 실패됨"
```

## 문제 상황: 전송은 되는데 JSON이 아니다

`logback-spring.xml`에 loki4j appender를 설정했다. 라벨을 붙이고, 본문을 JSON으로 바꾸고, root logger에 연결하는 세 단계다.

Loki 대신 받은 내용을 그대로 출력하는 작은 HTTP 서버를 세워 확인했더니, 라벨은 맞는데 본문이 이상했다.

```text
라벨: app=lms, instance=localhost:8081, level=WARN
본문: [main] x - hello
```

이 로그에는 `event`와 `requestId`도 붙여 보냈는데 본문 어디에도 없었다. 이 상태로는 `| json`으로 꺼낼 필드가 없다.

앱은 정상으로 떴고, 전송도 성공했고, 콘솔 로그도 멀쩡했다. **실패한 곳이 없는데 결과만 틀린** 상황이었다.

## 원인: message가 appender 밖에 있었다

문제의 설정은 이랬다.

```xml
<appender name="LOKI" class="com.github.loki4j.logback.Loki4jAppender">
    <!-- http, batch, labels ... -->
</appender>
<message class="com.github.loki4j.logback.JsonLayout">
    <kvp><noPrefix>true</noPrefix></kvp>
    <mdc><noPrefix>true</noPrefix></mdc>
</message>
```

`<message>`는 loki4j appender의 속성인데 `</appender>` 뒤에 있다. XML 문법으로는 문제가 없어서 파싱 오류도 나지 않는다.

이 설정으로 앱을 다시 띄워 보니 단서가 있었다. Spring Boot 배너보다도 **위에**, 두 줄이 찍힌다.

```text
|-WARN in ...ImplicitModelHandler - Ignoring unknown property [message] in [ch.qos.logback.classic.LoggerContext]
|-WARN in ...Loki4jAppender[LOKI] - No message layout specified in the config. Using PatternLayout with default settings
```

두 줄이 원인과 결과를 차례로 말해 준다.

1. Logback은 `<message>`를 appender가 아니라 **LoggerContext의 속성**으로 읽었고, 모르는 속성이라 무시했다.
2. loki4j는 레이아웃을 받지 못해서 **기본값인 텍스트 레이아웃**을 썼다.

공식 문서에도 loki4j의 기본 레이아웃은 `PatternLayout` 기반의 일반 텍스트라고 나온다. 기본값이 있어서 오류 없이 동작했고, 그래서 눈에 띄지 않았다.

## 해결: 한 칸 안으로

`<message>` 블록을 `</appender>` 앞으로 옮겼다.

```xml
<appender name="LOKI" class="com.github.loki4j.logback.Loki4jAppender">
    <!-- http, batch ... -->
    <labels>
        app = ${appName}
        instance = localhost:${managementPort}
        level = %level
    </labels>
    <structuredMetadata>off</structuredMetadata>
    <message class="com.github.loki4j.logback.JsonLayout">
        <kvp><noPrefix>true</noPrefix></kvp>
        <mdc><noPrefix>true</noPrefix></mdc>
    </message>
</appender>
```

| | 옮기기 전 | 옮긴 후 |
|---|---|---|
| 본문 | `[main] x - hello` | `{"message":"hello","requestId":"r1","event":"pay",...}` |
| `addKeyValue` 값 | 사라짐 | JSON 필드 |
| MDC 값 | 사라짐 | JSON 필드 |
| 시작할 때 WARN | 2줄 | 없음 |

`noPrefix`도 필요하다. 기본값은 `false`라서 필드 이름이 `kvp_event`, `mdc_requestId`가 되고, `event`로 거르는 쿼리와 어긋난다.

### 무엇을 라벨로, 무엇을 필드로 둘까

| 값 | 자리 | 이유 |
|----|------|------|
| `app`, `instance`, `level` | 라벨 | 값의 종류가 적고, 로그를 처음 좁힐 때 쓴다 |
| `requestId`, `paymentId`, `courseId` | JSON 필드 | 값이 계속 늘어난다. 라벨로 쓰면 값마다 스트림이 생긴다 |

Loki 공식 문서도 trace ID나 주문 ID 같은 값은 라벨로 뽑지 말라고 권한다. 메트릭 태그의 카디널리티와 같은 이야기다.

## JSON이 된 다음: 필드를 채운다

레이아웃은 그릇일 뿐이라, 안에 담을 값은 코드가 정한다.

### 업무 값은 addKeyValue로

```java
String event = approved ? "결제 완료됨" : "결제 실패됨";
log.atLevel(approved ? Level.INFO : Level.WARN).addKeyValue("event", event)
        .addKeyValue("paymentId", paymentId).addKeyValue("enrollmentId", payment.getEnrollmentId())
        .addKeyValue("courseId", enrollment.getCourseId()).addKeyValue("amount", payment.getAmount())
        .log("[결제] {} - paymentId={}", event, paymentId);
```

결제 실패는 ERROR가 아니라 **WARN**이다. 우리 코드가 잘못된 게 아니라 결제 시스템이 거절한 것이기 때문이다. ERROR는 5xx에만 남겼다. 그래야 "ERROR가 1건이라도 있으면 알람"이라는 규칙을 세울 수 있다.

### 요청의 값은 MDC로

`requestId`와 `userId`는 모든 로그에 필요하다. 인터셉터에서 MDC에 한 번 넣으면 그 스레드의 로그에 저절로 붙는다. 요청이 끝나면 반드시 뺀다. 요청 스레드는 재사용되므로, 남겨 두면 다른 로그에 앞 요청의 값이 섞일 수 있다.

### 스레드가 바뀌면 TaskDecorator로

이 서버의 결제 결과는 `@Async` 스레드에서 정해진다. MDC는 스레드마다 따로라서 그대로 두면 정작 중요한 `결제 완료됨` 로그에 `requestId`가 없다. 그래서 작업을 넘길 때 MDC를 복사했다.

```java
@Bean
public TaskDecorator mdcTaskDecorator() {
    return task -> {
        Map<String, String> context = MDC.getCopyOfContextMap();  // 요청 스레드에서 실행된다.
        return () -> {
            if (context != null) {
                MDC.setContextMap(context);
            }
            try {
                task.run();
            } finally {
                MDC.clear();
            }
        };
    };
}
```

여기서도 **위치**가 중요하다. `getCopyOfContextMap()`은 `return () -> {...}` 바깥에 있어야 한다. 안쪽은 이미 `@Async` 스레드라서 복사할 요청의 MDC가 없다.

```mermaid
sequenceDiagram
    participant C as 수강생
    participant W as 요청 스레드
    participant A as @Async 스레드
    C->>W: POST /payments
    Note over W: MDC에 requestId, userId 저장
    W->>W: 로그: 결제 시작됨
    Note over W: MDC 복사
    W->>A: 작업 전달
    W-->>C: 202 + X-Request-Id
    Note over W: MDC에서 제거
    Note over A: 복사한 MDC 적용
    A->>A: 로그: 승인 요청
    A->>A: 로그: 결제 완료됨
    Note over A: MDC.clear()
```

## 결과: 실제 Loki에서 확인

Loki를 켜고 조회, 신청, 결제를 순서대로 실행했다. 결제 응답 헤더의 `X-Request-Id`로 거르니 딱 3줄이 나왔다.

```text
http-nio-8080-exec-10 | [결제] 결제 시작됨 - paymentId=1044
lms-async-3           | [결제 시스템] 승인 요청 - paymentId=1044, amount=40000 (3초 소요)
lms-async-3           | [결제] 결제 완료됨 - paymentId=1044
```

스레드가 바뀌었는데도 요청 하나로 이어진다. 필드가 생기니 로그로 셈도 할 수 있었다.

| 질문 | LogQL의 핵심 | 결과 |
|------|--------------|------|
| 신청한 건 중 결제까지 끝난 비율은? | `count_over_time` 나눗셈 | 0.67 (3건 중 2건) |
| 결제 실패로 놓친 금액은? | `unwrap amount` | 70,000원 |
| 서버 오류가 있었나? | `{app="lms", level="ERROR"}` | 0건 |

ERROR가 필요할 때는 제대로 남는지도 따로 봤다. 메모리 DB를 붙인 복사본에 결제 40건을 한꺼번에 보내 `@Async` 큐를 넘치게 하자, 500 응답이 12건, ERROR 로그도 12건이었다. 404와 409에서는 ERROR가 남지 않았다.

## 배운 점

- **"도착했다"와 "원하는 모양으로 도착했다"는 다르다.** 설정을 바꾸면 실제로 전송된 본문 한 줄을 눈으로 확인하는 게 가장 빠르다.
- **기본값이 있는 설정은 틀려도 조용하다.** 레이아웃이 필수였다면 바로 오류가 났을 것이다. 기본값 덕분에 앱이 떴고, 그래서 실수가 가려졌다.
- **배너 위도 읽는다.** Logback은 앱보다 먼저 준비되므로 설정 경고도 배너보다 먼저 나온다. `|-WARN`으로 시작하는 줄이 있으면 로그 설정부터 의심하면 된다.

다음에는 이 로그와 메트릭으로 알람을 만들 차례다. 평소 0건이던 ERROR가 1건이 되는 순간을 사람이 대시보드를 보고 있지 않아도 알 수 있어야 한다.

## 참고 자료

- [Loki4j - Loki4j configuration](https://loki4j.github.io/loki-logback-appender/docs/configuration)
- [Loki4j - Configuring JSON message layout](https://loki4j.github.io/loki-logback-appender/docs/jsonlayout)
- [Logback Manual - Mapped Diagnostic Context](https://logback.qos.ch/manual/mdc.html)
- [Spring Framework API - TaskDecorator](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/core/task/TaskDecorator.html)
- [Grafana Loki - Label best practices](https://grafana.com/docs/loki/latest/get-started/labels/bp-labels/)
