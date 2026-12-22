---
layout: post
title: "서버 밖에서 서버 안을 보는 창: Spring Boot Actuator의 health, metrics, loggers"
date: 2026-12-22 10:00:00 +0900
description: "LMS 서버에 Actuator를 붙이고 관리 포트를 분리했다. health에 외부 결제 시스템 상태를 더하고, 코드 한 줄 없이 나오는 메트릭으로 요청 수·응답 시간·@Async 스레드를 확인하고, 재시작 없이 로그 레벨을 바꿔 봤다. 무엇을 열고 무엇을 닫을지, 숫자가 실제로 무엇을 말해 주는지 정리했다."
categories: [Exploration]
tags: [java, spring-boot, actuator, observability, micrometer]
mermaid: true
---

## 들어가며

Observability 수업의 첫 모듈은 Spring Boot Actuator였다. 실습 대상은 강좌 조회, 수강 신청, 결제(@Async로 외부 결제 시스템 호출)가 있는 LMS 서버다.

지금까지는 서버가 잘 돌고 있는지 알려면 콘솔 로그를 보거나 API를 직접 불러 보는 수밖에 없었다. 그런데 운영 중인 서버에 대해 물어야 할 건 생각보다 많다.

- 서버는 살아 있나? DB나 결제 시스템과는 연결되어 있나?
- 메모리, CPU는 얼마나 쓰고 있나? 요청은 몇 번 왔고 얼마나 걸렸나?
- 문제가 생겼을 때 서버를 다시 켜지 않고 로그를 더 자세히 볼 수 있나?

Actuator는 이 질문들을 **HTTP 엔드포인트**로 답해 준다. 이번 모듈에서는 그중 `health`, `metrics`, `loggers` 세 개만 열어 봤다.

## Actuator 켜기: 의존성 하나

```groovy
dependencies {
    implementation 'org.springframework.boot:spring-boot-starter-actuator'
}
```

이것만 더해도 `/actuator/health`가 생긴다. 다만 웹으로 열리는 건 기본적으로 `health` **하나뿐**이다. 나머지 엔드포인트는 만들어져 있어도 HTTP로는 노출되지 않는다. 처음에는 "왜 다 안 열어 주지?" 싶었는데, `heapdump`(힙 메모리 통째로 내려받기)나 `shutdown`(서버 끄기) 같은 엔드포인트를 생각하면 기본값을 닫아 두는 게 당연하다.

## 무엇을, 어디에 열 것인가

실습에서 가장 먼저 한 일은 엔드포인트 구현이 아니라 **설정**이었다.

```yaml
management:
  server:
    port: 8081              # Actuator는 관리 포트에만 연다
  endpoints:
    web:
      exposure:
        include: health, metrics, loggers   # 필요한 것만 연다
  endpoint:
    health:
      show-details: always  # 사내망 전용 포트라서 세부 정보를 보여 준다
```

| 설정 | 기본값 | 이번 실습 | 이유 |
|------|--------|-----------|------|
| `management.server.port` | API와 같은 포트 | `8081` | API 포트(8080)는 수강생(인터넷)에게, 관리 포트는 운영자·모니터링 도구(사내망)에게만 |
| `management.endpoints.web.exposure.include` | `health` | `health, metrics, loggers` | 필요한 것만 연다. `heapdump`, `shutdown` 같은 위험한 건 열지 않는다 |
| `management.endpoint.health.show-details` | `never` | `always` | DB, 디스크, 결제 시스템 상태까지 보여 준다. 밖에 열린 포트라면 `never`로 둔다 |

```mermaid
flowchart LR
    S[수강생 / 인터넷] -->|8080| API[API<br/>/courses, /enrollments, /payments]
    O[운영자 / 모니터링 도구<br/>사내망] -->|8081| ACT[Actuator<br/>/actuator/health, metrics, loggers]
    S -.->|8080/actuator/health| X[404]
```

포트를 나누고 나서 `GET http://localhost:8080/actuator/health`를 부르면 **404**가 난다. 같은 서버, 같은 JVM인데 API 포트에는 Actuator가 아예 없다. 흥미로웠던 건 이 분리가 보안 설정 코드 한 줄 없이 **포트 하나로** 끝난다는 점이다. 방화벽에서 8081만 사내망에 열어 주면 된다.

`show-details`도 같은 맥락이다. 세부 정보에는 DB 종류, 디스크 용량 같은 내부 정보가 들어간다. 관리 포트를 분리했기 때문에 `always`로 둘 수 있는 것이지, API 포트에 Actuator가 열려 있었다면 `never`가 맞다. **두 설정은 따로 노는 게 아니라 세트**였다.

## health: 서버는 건강한가

`GET /actuator/health`를 부르면 이런 구성 요소가 나온다.

- `db` (MySQL 연결), `diskSpace`, `ping`, `livenessState`, `readinessState`, `ssl` — Spring Boot가 자동으로 만들어 준 것
- `paymentGateway` — **우리가 직접 만든 것**

### 외부 결제 시스템 상태를 health에 더하기

LMS 서버는 결제를 외부 결제 시스템에 맡긴다. 서버 자체는 멀쩡해도 결제 시스템이 결제를 거절하고 있다면, 사용자 입장에서는 "결제가 안 되는 서비스"다. 그래서 `HealthIndicator`를 구현해 결제 시스템 상태를 health에 더했다.

```java
@Component
@RequiredArgsConstructor
public class PaymentGatewayHealthIndicator implements HealthIndicator {

    private final PaymentGateway paymentGateway;

    @Override
    public @Nullable Health health() {
        return paymentGateway.isFailMode()
                ? Health.down().withDetail("message", "외부 결제 시스템 거부").build()
                : Health.up().build();
    }
}
```

몇 가지 알게 된 점이 있다.

1. **이름은 빈 이름에서 나온다.** 빈 이름 `paymentGatewayHealthIndicator`에서 `HealthIndicator` 접미사가 빠지고 `paymentGateway`가 health 항목 이름이 된다. 따로 이름을 등록하는 코드가 없다.
2. **Spring Boot 4에서는 패키지가 바뀌었다.** 이번 프로젝트(Spring Boot 4.2)에서는 `Health`, `HealthIndicator`를 `org.springframework.boot.health.contributor`에서 import했다. Boot 3 시절 자료의 `org.springframework.boot.actuate.health`를 그대로 따라 치면 컴파일이 안 된다.
3. **하나라도 DOWN이면 전체가 DOWN이다.**

### 하나가 DOWN이면

결제 시스템의 거절 모드를 켜고(`PUT /payment-gateway/fail-mode?enabled=true`) health를 다시 불렀다.

```mermaid
sequenceDiagram
    participant M as 모니터링 도구
    participant A as /actuator/health
    participant DB as db
    participant P as paymentGateway
    M->>A: GET /actuator/health
    A->>DB: health()
    DB-->>A: UP
    A->>P: health()
    P-->>A: DOWN (외부 결제 시스템 거부)
    A-->>M: 503, status = DOWN
```

DB도 디스크도 멀쩡한데 전체 `status`가 `DOWN`이 되고, **HTTP 상태 코드도 200에서 503으로** 바뀐다. 이게 핵심이었다. 모니터링 도구는 JSON 본문을 파싱할 필요 없이 상태 코드만 보고 알림을 보낼 수 있다. 로드밸런서의 헬스 체크도 마찬가지다.

다만 여기서 생각해 볼 점도 생겼다. 결제 시스템 하나가 안 된다고 서버 **전체**를 DOWN으로 보는 게 항상 맞을까? 로드밸런서가 이 503을 보고 서버를 트래픽에서 빼 버리면, 결제와 상관없는 강좌 조회까지 막힌다. 외부 시스템 장애를 "우리 서버가 죽었다"와 같은 신호로 보낼지는 따로 판단해야 하는 문제 같다. (아래 "더 알아볼 것"의 health group 참고)

## metrics: 코드 한 줄 없이 나오는 숫자

`GET /actuator/metrics`를 부르면 측정 항목 이름 목록이 나온다. 실습 기준으로 60개쯤 된다. 이 중 내가 쓴 코드는 하나도 없다. Spring Boot가 Micrometer를 통해 JVM, Tomcat, HikariCP, 실행기(executor) 등을 자동으로 측정한다.

| 메트릭 | 의미 | 읽는 법 |
|--------|------|---------|
| `jvm.memory.used?tag=area:heap` | 지금 쓰는 힙 메모리 | `jvm.memory.max`와 나누면 사용률. 계속 오르기만 하고 안 내려오면 메모리 누수 의심 |
| `jvm.memory.max?tag=area:heap` | 쓸 수 있는 최대 힙 | `-Xmx`를 안 정하면 PC 메모리의 1/4 |
| `process.cpu.usage` | 이 프로세스의 CPU 사용률 | 0~1 사이 (`system.cpu.usage`는 PC 전체) |
| `jvm.threads.live` | 살아 있는 스레드 수 | Tomcat, HikariCP, 관리 포트 스레드 포함 |
| `process.uptime` | 켜진 뒤 지난 시간(초) | 갑자기 작아졌다면 서버가 재시작한 것 |

### 태그로 좁혀 보기: http.server.requests

가장 쓸모 있어 보인 건 `http.server.requests`였다. API 포트로 들어온 요청이 전부 여기 쌓인다.

```http
GET http://localhost:8081/actuator/metrics/http.server.requests?tag=uri:/courses
```

응답에는 세 개의 값이 있다.

- `COUNT` — 요청 수
- `TOTAL_TIME` — 걸린 시간의 합(초)
- `MAX` — 가장 느렸던 한 번(초)

평균 응답 시간은 `TOTAL_TIME ÷ COUNT`로 직접 구한다. 그리고 `availableTags`에 `method`, `status`, `outcome`, `exception`, `uri`가 나오는데, 이 태그를 `?tag=`로 붙여 계속 좁혀 들어갈 수 있다. 하나의 메트릭 이름 아래 태그 조합마다 따로 숫자가 쌓이는 구조다.

### 에러도 숫자로 남는다

정원이 가득 찬 강좌에 수강 신청을 하면 `IllegalStateException`이 터지고 500이 난다. 그 뒤에 이렇게 불러 봤다.

```http
GET http://localhost:8081/actuator/metrics/http.server.requests?tag=status:500
```

`COUNT = 1`, `availableTags`에 `exception [IllegalStateException]`, `uri [/enrollments]`가 찍혔다. 로그를 뒤지지 않아도 "어느 URI에서 어떤 예외로 500이 몇 번 났는지"가 숫자로 나온다.

그런데 여기서 거꾸로 문제가 보였다. **정원 초과는 서버 에러가 아니라 정상적인 거절**이다. 409(Conflict)가 맞는데 500으로 세어지고 있다. 이대로 운영하면 "500 에러율"로 알림을 걸었을 때, 인기 강좌가 마감될 때마다 서버 장애 알림이 울린다. 메트릭을 보기 시작하니 **상태 코드를 제대로 쓰는 게 모니터링의 정확도와 직결**된다는 걸 알게 됐다.

### @Async 스레드 들여다보기

결제는 `@Async`로 외부 결제 시스템을 부르고, 결제 시스템은 승인에 3초가 걸린다. 결제 요청 직후 이걸 불러 봤다.

```http
GET http://localhost:8081/actuator/metrics/executor.active?tag=name:applicationTaskExecutor
```

3초 안에 부르면 `1`, 3초가 지나면 `0`이다. 결제 시스템 응답을 기다리느라 스레드 하나가 잡혀 있는 게 숫자로 보인다.

이 숫자가 중요한 이유는 스레드 풀 설정과 묶어 보면 나온다.

```yaml
spring:
  task:
    execution:
      pool:
        core-size: 4
        max-size: 8
        queue-capacity: 20
```

```mermaid
flowchart LR
    R[결제 요청] --> C{core 4개<br/>여유?}
    C -->|Yes| RUN[바로 실행]
    C -->|No| Q{큐 20개<br/>여유?}
    Q -->|Yes| WAIT[큐에서 대기]
    Q -->|No| M{max 8개까지<br/>늘릴 수 있나?}
    M -->|Yes| RUN
    M -->|No| REJ[거절 → 500]
```

결제가 몰리면 core 스레드 4개가 다 일하고, 그다음 결제는 큐에서 기다린다. 큐가 차야 비로소 스레드가 8개까지 늘고, 그래도 넘치면 거절된다. `executor.active`가 계속 4에 붙어 있다면 큐가 쌓이고 있다는 신호다. 이후 실습에서 k6로 부하를 걸어 이 상황을 직접 만들어 볼 예정이다.

## loggers: 재시작 없이 로그 레벨 바꾸기

결제 시스템 코드에는 평소에는 안 보이는 DEBUG 로그가 있다.

```java
log.debug("[결제 시스템] 승인 응답 - paymentId={}, approved={}", paymentId, approved);
```

`application.yaml`에서 `com.wanted: info`로 정해 두었기 때문이다. 운영 중에 결제가 이상하다는 제보가 들어왔다고 하면, 예전 방식은 설정을 바꾸고 서버를 재시작하는 것이었다. 재시작하는 순간 문제 상황 자체가 사라질 수도 있다.

```http
### 지금 레벨 확인
GET http://localhost:8081/actuator/loggers/com.wanted.lms.payment
# {"effectiveLevel":"INFO"}

### DEBUG로 올리기
POST http://localhost:8081/actuator/loggers/com.wanted.lms.payment
Content-Type: application/json

{"configuredLevel": "DEBUG"}

### 원래대로 되돌리기
POST http://localhost:8081/actuator/loggers/com.wanted.lms.payment
Content-Type: application/json

{"configuredLevel": null}
```

여기서 `configuredLevel`과 `effectiveLevel`의 차이가 재밌었다.

| 필드 | 의미 |
|------|------|
| `configuredLevel` | 이 로거에 **직접** 정한 레벨. 없으면 응답에 안 나온다 |
| `effectiveLevel` | 실제로 적용되는 레벨. 직접 정한 게 없으면 부모(`com.wanted`)에게서 물려받는다 |

처음 조회했을 때 `configuredLevel`이 없고 `effectiveLevel`만 `INFO`였던 건, `com.wanted.lms.payment`에 직접 정한 레벨이 없고 `com.wanted: info`를 물려받았기 때문이다. 되돌릴 때 `"INFO"`가 아니라 `null`을 보내는 이유도 여기 있다. `"INFO"`를 보내면 결과는 같아 보여도 "직접 INFO로 고정"한 상태가 되어, 나중에 부모 레벨을 바꿔도 이 로거는 따라가지 않는다. `null`은 직접 정한 값을 지우고 **상속 상태로 되돌린다.**

DEBUG로 바꾼 뒤 결제를 하면 3초 뒤 콘솔에 `[결제 시스템] 승인 응답` 로그가 찍힌다. 서버를 한 번도 끄지 않았다. 다만 DEBUG 로그는 양이 많으니, 원인 조사가 끝나면 반드시 되돌려야 한다.

## 정리

| 엔드포인트 | 답하는 질문 | 이번에 배운 핵심 |
|------------|-------------|------------------|
| `health` | 서버(와 의존 시스템)가 건강한가? | `HealthIndicator`로 외부 시스템 상태를 더할 수 있고, 하나라도 DOWN이면 503 |
| `metrics` | 서버 안에서 무슨 일이 일어나고 있나? | 코드 없이 자동 측정. 태그로 좁혀 본다. 상태 코드가 틀리면 숫자도 틀린다 |
| `loggers` | 지금 더 자세히 볼 수 있나? | 재시작 없이 레벨 변경. 되돌릴 땐 `null`로 상속 상태 복구 |

Actuator를 배우기 전에는 "모니터링 = 나중에 붙이는 도구"라고 생각했다. 이번에 느낀 건 반대였다. 무엇을 열지(exposure), 어디에 열지(관리 포트), 무엇을 DOWN으로 볼지(health), 어떤 상태 코드로 응답할지(metrics)는 결국 **애플리케이션을 설계하면서 같이 정해야 하는 것들**이었다.

## 더 알아볼 것

- **Health group과 liveness/readiness probe** — health 응답에 이미 `livenessState`, `readinessState`가 있었다. Kubernetes는 "재시작해야 하나(liveness)"와 "트래픽을 보내도 되나(readiness)"를 따로 묻는다. 외부 결제 시스템 장애를 readiness에만 반영하는 식으로, 위에서 고민한 "결제 하나 때문에 서버 전체 DOWN?" 문제를 나눠 풀 수 있을 것 같다.
- **Micrometer와 Prometheus** — `/actuator/metrics`는 지금 이 순간의 값만 보여 준다. "10분 전보다 늘었나?"를 보려면 숫자를 주기적으로 모아 저장하는 쪽이 필요하다. 이후 모듈에서 Prometheus가 이 역할을 한다.
- **커스텀 메트릭(Counter, Timer)** — 자동 메트릭은 HTTP와 JVM 수준이다. "결제 성공/실패 수" 같은 비즈니스 숫자는 직접 `MeterRegistry`에 등록해야 한다.
- **HealthIndicator의 비용** — 실습의 결제 시스템은 가짜라 플래그 하나만 읽지만, 실제로는 외부 API를 호출해야 한다. health가 자주 불릴수록 그 호출도 늘어나므로, 타임아웃이나 결과 캐싱을 어떻게 할지 고민이 필요하다.

## 참고 자료

- [Spring Boot Reference - Actuator Endpoints](https://docs.spring.io/spring-boot/reference/actuator/endpoints.html)
- [Spring Boot Reference - Monitoring and Management over HTTP](https://docs.spring.io/spring-boot/reference/actuator/monitoring.html)
- [Spring Boot Reference - Metrics](https://docs.spring.io/spring-boot/reference/actuator/metrics.html)
- [Spring Boot Reference - Loggers](https://docs.spring.io/spring-boot/reference/actuator/loggers.html)
- [Micrometer Documentation](https://docs.micrometer.io/micrometer/reference/)
