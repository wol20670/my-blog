---
layout: post
title: "이벤트로 바꿨는데 왜 아직 롤백될까: @EventListener에서 @TransactionalEventListener와 REQUIRES_NEW까지"
date: 2026-12-17 10:40:00 +0900
description: "결제가 수강 승인과 알림을 직접 호출하던 코드를 스프링 이벤트로 바꿨다. 코드 의존성은 사라졌지만 알림이 실패하면 결제는 여전히 롤백됐다. @EventListener가 같은 스레드, 같은 트랜잭션에서 동기로 돈다는 걸 확인하고, @TransactionalEventListener로 커밋 이후에 실행되게 바꿨다. 그런데 커밋 뒤의 리스너에서 DB를 바꾸려면 REQUIRES_NEW가 필요했다. 그 이유를 TransactionSynchronization 문서로 정리했다."
categories: [Exploration]
tags: [java, spring, spring-event, transaction, propagation]
mermaid: true
---

## 들어가며

스프링 이벤트 수업에서 LMS의 "수강 신청과 결제" 흐름으로 실습했다. 이벤트 스토밍 보드에 그린 흐름은 다음과 같다.

> 결제하기 → **결제 완료됨** → (시스템) 수강 승인하기 → 수강 승인됨, 그리고 결제 알림 보내기

결제, 수강, 알림은 서로 다른 바운디드 컨텍스트다. 컨텍스트 맵에서는 결제와 수강 관리를 "Event"로 연결하기로 정했다. 실습은 이벤트 없이 직접 호출하는 코드에서 시작해서 세 단계로 고쳐 나갔다.

| 섹션 | 방식 | 코드 의존성 | 알림이 실패하면 |
|------|------|-------------|-----------------|
| section01 | 다른 컨텍스트를 직접 호출 | 결제가 수강과 알림을 안다 | 결제와 수강 승인까지 롤백 |
| section02 | `@EventListener` | 결제는 이벤트만 발행한다 | **여전히** 결제까지 롤백 |
| section03 | `@TransactionalEventListener` + `REQUIRES_NEW` | 결제는 이벤트만 발행한다 | 결제는 커밋된 채 남는다 |

이 글에서 가장 흥미로웠던 지점은 두 가지다. 하나는 section02가 "이벤트로 바꿨는데도 왜 롤백되는가"이고, 다른 하나는 section03이 "커밋 뒤에 실행했는데 왜 UPDATE가 사라질 수 있는가"이다.

## section01: 직접 호출의 두 가지 문제

```java
@Transactional
public Payment pay(Long enrollmentId, int amount) {
    Payment payment = paymentRepository.save(new Payment(enrollmentId, amount));

    enrollmentService.approve(enrollmentId);                       // 수강 컨텍스트 직접 호출
    notificationSender.send(amount + "원 결제가 완료되었습니다.");   // 알림 컨텍스트 직접 호출
    return payment;
}
```

문제는 두 가지다.

1. **결합.** 결제 서비스가 `EnrollmentService`와 `NotificationSender`를 필드로 들고 있다. 결제가 끝난 뒤에 할 일(포인트 적립, 강사 알림 등)이 늘어날 때마다 결제 코드를 고쳐야 한다.
2. **트랜잭션 공유.** 모든 작업이 `@Transactional` 하나로 묶여 있다. 부가 기능인 알림이 실패하면 결제와 수강 승인까지 함께 롤백된다. 실습에서는 `PUT /notification/fail-mode?enabled=true`로 알림 장애를 흉내 내서 확인한다.

실제로 알림 장애 모드를 켜고 결제하면 이렇게 된다.

```text
[nio-8081-exec-6] PaymentService     : [결제] 결제 완료됨 - paymentId=8
[nio-8081-exec-6] EnrollmentService  : [수강] 수강 승인됨 - enrollmentId=2, 트랜잭션=...section01.coupling.PaymentService.pay
[nio-8081-exec-6] [dispatcherServlet] : ... IllegalStateException: 알림 시스템 장애로 알림을 보내지 못했습니다.
```

응답은 500이다. 로그만 보면 결제 8번이 저장되고 수강 2번도 승인된 것 같지만, 조회해 보면 결제 8번은 없고 수강 2번은 `APPLIED` 그대로다. 알림 예외 하나 때문에 같은 트랜잭션에 있던 작업이 전부 롤백됐다.

## section02: 이벤트로 의존성은 끊었지만

결제 서비스는 자기 일만 하고 "결제가 완료되었다"는 사실을 이벤트로 발행한다.

```java
@Transactional
public Payment pay(Long enrollmentId, int amount) {
    Payment payment = paymentRepository.save(new Payment(enrollmentId, amount));
    eventPublisher.publishEvent(new PaymentCompletedEvent(payment.getPaymentId(), enrollmentId, amount));
    log.info("[결제] 결제하기 메서드 끝 (아직 커밋 전)");
    return payment;
}
```

이벤트는 엔티티가 아니라 받는 쪽에 필요한 값만 담은 `record`로 만든다. 엔티티를 그대로 넘기면 다른 컨텍스트가 결제의 내부 구조에 묶이기 때문이다.

```java
public record PaymentCompletedEvent(Long paymentId, Long enrollmentId, int amount) {}
```

구독하는 쪽은 메서드 파라미터의 타입으로 어떤 이벤트를 받을지 정한다.

```java
@EventListener
@Order(1)
public void approve(PaymentCompletedEvent event) {
    enrollmentService.approve(event.enrollmentId());
}

@EventListener
@Order(2)
public void notifyStudent(PaymentCompletedEvent event) {
    notificationSender.send(event.amount() + "원 결제가 완료되었습니다.");
}

// SpEL 조건이 참일 때만 실행한다. 15만 원 이상 결제는 관리자에게도 알린다.
@EventListener(condition = "#event.amount() >= 150000")
@Order(3)
public void notifyAdmin(PaymentCompletedEvent event) {
    notificationSender.send("[관리자] 고액 결제 발생 - paymentId=" + event.paymentId());
}
```

| 요소 | 역할 |
|------|------|
| `ApplicationEventPublisher.publishEvent(Object)` | 컨테이너에 이벤트를 발행한다. 어떤 객체든 이벤트가 될 수 있다. |
| `@EventListener` | 파라미터 타입과 맞는 이벤트를 받는다. |
| `@Order(n)` | 같은 이벤트를 받는 리스너가 여럿이면 숫자가 작은 것부터 실행한다. |
| `condition = "SpEL"` | 조건이 참일 때만 실행한다. `#event`는 파라미터 이름이다. |

새로운 후속 작업이 생겨도 결제 코드는 그대로 두고 리스너만 추가하면 된다. 결합 문제는 이렇게 풀렸다.

### 흥미로운 지점 1: 그래도 결제가 롤백된다

알림 장애 모드를 켜고 결제하면 응답은 여전히 500이고, 결제와 수강 승인이 모두 롤백된다. [공식 문서](https://docs.spring.io/spring-framework/reference/core/beans/context-introduction.html#context-functionality-events)에 따르면 기본 이벤트 리스너는 **동기**로 실행된다. `publishEvent()`는 모든 리스너가 처리를 마칠 때까지 블로킹된다.

```mermaid
sequenceDiagram
    participant P as PaymentService (트랜잭션 T1)
    participant E as EnrollmentEventListener
    participant N as NotificationEventListener
    P->>P: 결제 INSERT
    P->>E: publishEvent (같은 스레드, T1)
    E->>E: 수강 UPDATE (T1에 참여)
    P->>N: (같은 스레드, T1)
    N--xP: 예외 발생
    P->>P: T1 롤백 (결제와 수강 모두)
```

실제 실행 로그로 확인해 봤다. 먼저 장애가 없을 때 15만 원을 결제한 로그다.

```text
[nio-8082-exec-2] PaymentService     : [결제] 결제 완료됨 - paymentId=5
[nio-8082-exec-2] EnrollmentService  : [수강] 수강 승인됨 - enrollmentId=5, 트랜잭션=...section02.event.PaymentService.pay
[nio-8082-exec-2] NotificationSender : [알림] 150000원 결제가 완료되었습니다.
[nio-8082-exec-2] NotificationSender : [알림] [관리자] 고액 결제 발생 - paymentId=5, 150000원
[nio-8082-exec-2] PaymentService     : [결제] 결제하기 메서드 끝 (아직 커밋 전)
```

- 모든 로그가 같은 스레드(`exec-2`)에서 찍혔다.
- 리스너 안에서 `TransactionSynchronizationManager.getCurrentTransactionName()`으로 찍은 트랜잭션 이름이 `PaymentService.pay`다. 리스너가 결제 트랜잭션 안에서 돌고 있다는 뜻이다.
- 리스너는 `@Order` 순서대로 실행됐다. 수강 승인(1), 수강생 알림(2), 관리자 알림(3) 순서다. 15만 원 이상이라 `condition`이 참이 되어 관리자 알림까지 실행됐다.
- 리스너가 모두 끝난 **다음에야** "결제하기 메서드 끝"이 찍혔다. `publishEvent()`가 리스너를 기다렸다는 증거다.

알림 장애 모드를 켜고 결제하면 section01과 똑같이 500이 나온다. 결제 6번과 수강 2번 승인은 모두 롤백됐다.

결국 `publishEvent()`는 "누가 받는지 모르는 메서드 호출"에 가깝다. 코드 의존성은 사라졌지만 실행 흐름은 section01과 같다. 스레드도 같고 트랜잭션도 같으며, 예외도 그대로 전파된다.

## section03: 커밋 이후에 실행하기

`@TransactionalEventListener`는 이벤트를 발행한 트랜잭션의 **결과에 맞춰** 리스너를 실행한다.

| phase | 실행 시점 |
|-------|-----------|
| `AFTER_COMMIT` (기본값) | 커밋에 성공한 뒤 |
| `AFTER_ROLLBACK` | 롤백된 뒤 |
| `AFTER_COMPLETION` | 커밋이든 롤백이든 끝난 뒤 |
| `BEFORE_COMMIT` | 커밋 직전, 같은 트랜잭션 안 |

트랜잭션 없이 발행된 이벤트는 기본적으로 무시된다. 트랜잭션 밖에서도 실행되게 하려면 `fallbackExecution = true`를 준다.

```java
@TransactionalEventListener
@Transactional(propagation = Propagation.REQUIRES_NEW)
public void approve(PaymentCompletedEvent event) {
    enrollmentService.approve(event.enrollmentId());
}

@TransactionalEventListener
public void notifyStudent(PaymentCompletedEvent event) {
    notificationSender.send(event.amount() + "원 결제가 완료되었습니다.");
}
```

알림 장애 모드를 켠 채로 결제한 실제 로그다.

```text
[nio-8083-exec-4] PaymentService     : [결제] 결제 완료됨 - paymentId=9
[nio-8083-exec-4] PaymentService     : [결제] 결제하기 메서드 끝 (아직 커밋 전)
[nio-8083-exec-4] EnrollmentService  : [수강] 수강 승인됨 - enrollmentId=2, 트랜잭션=...section03.transaction.EnrollmentEventListener.approve
Hibernate: update tbl_enrollment set status=?,student_name=? where enrollment_id=?
[nio-8083-exec-4] TransactionSynchronizationUtils : TransactionSynchronization.afterCompletion threw exception
java.lang.IllegalStateException: 알림 시스템 장애로 알림을 보내지 못했습니다.
```

section02와 비교하면 순서가 뒤집혔다.

- 이번에는 "결제하기 메서드 끝"이 리스너보다 **먼저** 찍혔다. 리스너는 결제 트랜잭션이 커밋된 뒤에 실행된다.
- 수강 승인의 트랜잭션 이름이 `PaymentService.pay`가 아니라 `EnrollmentEventListener.approve`다. `REQUIRES_NEW`로 새 트랜잭션이 열렸고, 실제로 UPDATE 쿼리도 나갔다.
- 알림 예외는 `TransactionSynchronizationUtils`가 "afterCompletion threw exception"이라는 로그로만 남겼다. AFTER_COMMIT 리스너는 트랜잭션 완료 콜백 안에서 실행되는데, 그 안에서 난 예외는 호출한 쪽으로 전달되지 않는다.
- 그래서 응답은 **200**이었다. 조회해 보면 결제 9번이 저장되어 있고, 수강 2번도 `APPROVED`다.

스레드 이름은 여전히 `exec-4` 하나다. 커밋 뒤에 실행될 뿐, 리스너는 여전히 요청 스레드에서 돈다.

### 흥미로운 지점 2: 커밋 뒤인데 UPDATE가 사라진다

수업 코드의 TODO에는 "먼저 `@TransactionalEventListener`만 붙여서 결과를 확인해 보자"라고 적혀 있다. 그래서 DB를 초기화하고, 리스너에서 `@Transactional(propagation = Propagation.REQUIRES_NEW)`만 뺀 채로 수강 1번(`APPLIED`)을 결제해 봤다.

| | 결제 전 | 결제 후 |
|---|---|---|
| 응답 | | 200 |
| 결제 1번 | 없음 | 저장됨 |
| 수강 1번 | `APPLIED` | **`APPLIED` 그대로** |

"수강 승인됨" 로그는 찍혔는데 DB는 그대로였다. 예외도 나지 않았다. 무슨 일이 있었는지 보려고 `JpaTransactionManager`의 debug 로그를 켜고 다시 돌렸다.

```text
[결제] 결제하기 메서드 끝 (아직 커밋 전)
JpaTransactionManager : Committing JPA transaction on EntityManager [SessionImpl(1176753547<open>)]
JpaTransactionManager : Found thread-bound EntityManager [SessionImpl(1176753547<open>)] for JPA transaction
JpaTransactionManager : Participating in existing transaction
Hibernate: select e1_0.enrollment_id,e1_0.status,e1_0.student_name from tbl_enrollment e1_0 where e1_0.enrollment_id=?
EnrollmentService     : [수강] 수강 승인됨 - enrollmentId=1, 트랜잭션=...common.enrollment.EnrollmentService.approve
JpaTransactionManager : Closing JPA EntityManager after transaction
```

1. 결제 트랜잭션이 `SessionImpl(1176753547)`로 커밋된다.
2. 커밋이 끝났는데도 **같은 EntityManager가 스레드에 묶여 있다** ("Found thread-bound EntityManager").
3. `EnrollmentService.approve()`의 `REQUIRED`는 이것을 진행 중인 트랜잭션으로 보고 참여한다 ("Participating in existing transaction").
4. SELECT는 나가고 엔티티 상태도 바뀌지만, 이후로 flush와 커밋이 일어나지 않는다. **UPDATE 쿼리는 한 번도 나가지 않고** EntityManager가 닫힌다.

`REQUIRES_NEW`를 붙였을 때의 로그에서는 `update tbl_enrollment ...`가 나갔던 것과 비교된다.

이 동작은 [`TransactionSynchronization.afterCommit()`의 Javadoc](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/transaction/support/TransactionSynchronization.html#afterCommit())에 그대로 적혀 있다.

> The transaction will have been committed already, but the transactional resources might still be active and accessible. As a consequence, any data access code triggered at this point will still "participate" in the original transaction, allowing to perform some cleanup (with no commit following anymore!), unless it explicitly declares that it needs to run in a separate transaction. Hence: Use `PROPAGATION_REQUIRES_NEW` for any transactional operation that is called from here.

정리하면 다음과 같다.

```mermaid
flowchart TD
    A[결제 트랜잭션 T1 커밋] --> B[AFTER_COMMIT 리스너 실행]
    B --> C{리스너의 전파 속성}
    C -->|REQUIRED / 없음| D[아직 묶여 있는 T1의 커넥션과 영속성 컨텍스트에 참여]
    D --> E[변경 감지는 되지만 다시 커밋되지 않음<br/>UPDATE가 조용히 사라짐]
    C -->|REQUIRES_NEW| F[새 트랜잭션 T2 시작]
    F --> G[수강 UPDATE 후 T2 커밋]
```

`EnrollmentService.approve()`에 붙은 `@Transactional`의 기본 전파 속성은 `REQUIRED`다. 그래서 이 메서드도 "이미 커밋이 끝난" T1에 참여하고, 이후로 커밋이 일어나지 않는다. 리스너에 `REQUIRES_NEW`를 붙이면 리스너가 새 트랜잭션 T2를 열고, `approve()`는 T2에 참여해서 정상적으로 커밋된다. 로그의 트랜잭션 이름도 `EnrollmentEventListener.approve`로 바뀐다.

스프링도 이 실수를 막고 있다. Spring Framework 6.1부터는 `@TransactionalEventListener` 메서드에 `@Transactional`을 붙일 때 `REQUIRES_NEW` 또는 `NOT_SUPPORTED`만 허용한다. `REQUIRED`를 붙이면 실행할 때 오류가 난다. 다만 이번처럼 리스너에는 아무것도 붙이지 않고 **안에서 호출하는 서비스**가 `REQUIRED`인 경우는 이 검사에 걸리지 않는다. 위 실험이 바로 그 경우였다. 오류 없이 실행됐고, UPDATE만 조용히 사라졌다.

### 트랜잭션 이름 로그에 속을 수 있다

이 실험에서 하나 더 놀란 점이 있다. 리스너 안에서 찍은 트랜잭션 이름이 `EnrollmentService.approve`였다. 로그만 보면 새 트랜잭션이 정상적으로 열린 것처럼 보인다. 하지만 debug 로그를 보면 실제로는 이미 커밋된 트랜잭션에 "참여"한 것이었다.

AFTER_COMMIT 리스너가 실행될 때는 원래 트랜잭션의 동기화가 이미 정리된 상태다. 그래서 참여하는 쪽이 동기화를 새로 등록하면서 자기 메서드 이름을 트랜잭션 이름으로 다시 찍는 것으로 보인다. 결국 `getCurrentTransactionName()`만 보고 "새 트랜잭션이 열렸다"고 판단하면 안 된다. 진짜로 새 트랜잭션이 열렸는지는 `JpaTransactionManager` debug 로그의 **"Creating new transaction"** 으로 확인해야 한다.

## 실행 결과 정리

같은 DB에서 세 앱을 각각 실행하고, 알림 장애 모드를 켠 채로 결제를 요청했다.

| | section01 | section02 | section03 |
|---|---|---|---|
| 응답 | 500 | 500 | **200** |
| 결제 저장 | 롤백 (8번 없음) | 롤백 (6번 없음) | 커밋 (9번 있음) |
| 수강 승인 | 롤백 (`APPLIED`) | 롤백 (`APPLIED`) | 커밋 (`APPROVED`) |
| 리스너의 트랜잭션 | (직접 호출) `PaymentService.pay` | `PaymentService.pay` | `EnrollmentEventListener.approve` |
| 리스너 실행 시점 | (직접 호출) | "메서드 끝" **전** | "메서드 끝" **후** |
| 스레드 | 요청 스레드 | 요청 스레드 | 요청 스레드 |

덤으로 찾은 것이 하나 있다. 결제를 조회해 보면 번호가 `1, 3, 4, 5, 7, 9`처럼 중간중간 비어 있다. 비어 있는 번호는 모두 롤백된 결제의 번호다. MySQL InnoDB의 `AUTO_INCREMENT` 값은 트랜잭션이 롤백돼도 되돌아가지 않기 때문에, 롤백된 INSERT가 번호만 소모한 것이다. DB에 롤백의 흔적이 남아 있었던 셈이다.

## 기존 지식과 연결

- **JPA 변경 감지와 커밋.** 엔티티의 상태를 바꿔도 flush와 커밋이 있어야 DB에 반영된다. 끝난 트랜잭션에 참여한 변경은 커밋될 기회 자체가 없다. "로그는 찍혔는데 DB는 그대로"인 상황이 생기는 이유다.
- **트랜잭션 전파.** `REQUIRED`는 "있으면 참여"한다. 그런데 AFTER_COMMIT 시점에는 "있는" 트랜잭션이 이미 끝난 트랜잭션이다. 전파 속성을 고를 때는 "지금 어떤 트랜잭션이 걸려 있는가"를 먼저 봐야 한다.
- **OSIV 끄기.** 실습 설정에서 `open-in-view: false`로 둔 것도 같은 맥락이다. 트랜잭션 경계가 서비스 계층에서 끝나는 걸 그대로 관찰하기 위해서다.

## 활용과 발전 방향

section03에서도 아직 남은 문제가 있다.

- **정합성 공백.** 결제는 커밋됐는데 수강 승인 리스너가 실패하면, 결제만 되고 수강은 승인되지 않은 상태로 남는다. AFTER_COMMIT 리스너의 예외는 호출한 쪽으로 오지 않기 때문에 재시도도 자동으로 일어나지 않는다.
- **여전히 같은 스레드.** 리스너는 커밋 뒤에 실행되지만 요청 스레드에서 돈다. 알림이 느리면 결제 응답도 그만큼 늦어진다. 다음 단계는 `@Async`로 리스너를 다른 스레드로 넘기는 것이다.

## 더 학습하면 좋은 개념

- **`@Async`와 `TaskExecutor`** — 리스너를 별도 스레드에서 실행해 응답 지연을 끊는다. 스레드가 바뀌면 트랜잭션과 `ThreadLocal`이 전파되지 않는다는 점까지 함께 봐야 한다.
- **트랜잭셔널 아웃박스 패턴** — 이벤트를 비즈니스 데이터와 같은 트랜잭션으로 DB에 저장한 뒤 따로 발행한다. 위에서 말한 "결제만 되고 수강은 승인되지 않은" 정합성 공백을 메우는 대표적인 방법이다.
- **Spring Modulith의 이벤트 발행 레지스트리** — 완료되지 않은 이벤트 발행을 저장하고 다시 시도하는 기능을 스프링 쪽에서 제공한다.
- **`TransactionSynchronization` 콜백** — `@TransactionalEventListener`는 이 콜백 위에서 동작한다. 원리를 알면 phase별 동작이 자연스럽게 이해된다.

## 참고 자료

- [Spring Framework - Standard and Custom Events](https://docs.spring.io/spring-framework/reference/core/beans/context-introduction.html#context-functionality-events)
- [Spring Framework - Transaction-bound Events](https://docs.spring.io/spring-framework/reference/data-access/transaction/event.html)
- [Javadoc - TransactionSynchronization](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/transaction/support/TransactionSynchronization.html)
- [Javadoc - TransactionalEventListener](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/transaction/event/TransactionalEventListener.html)
