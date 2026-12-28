---
layout: post
title: "물어볼 때는 포트로, 알릴 때는 이벤트로: 수강과 결제를 나눈 경계를 로그와 테스트로 확인하기"
date: 2026-12-28 10:20:00 +0900
description: "LMS의 강좌, 수강, 결제를 컨텍스트로 나누고 포트와 이벤트로 이었다. 결제 한 건이 세 스레드를 지나 수강 승인이 되는 과정을 로그로 따라가고, 같은 409가 서로 다른 곳에서 나오는 이유를 살펴봤다. 의존 규칙은 ArchUnit으로 지키는데, 일부러 깨서 정말 잡아내는지도 확인했다."
categories: [Exploration]
tags: [java, spring-boot, clean-architecture, spring-event, archunit, asynchronous]
mermaid: true
---

## 들어가며

[스프링 이벤트 글]({{ site.baseurl }}/posts/spring-event-transactional-event-listener/)에서는 결제가 수강 승인을 직접 호출하던 코드를 이벤트로 바꿨다. 그때의 관심사는 **트랜잭션**이었다. 이번 Clean Architecture 실습에서는 같은 LMS를 두고 다른 질문을 했다.

> 결제와 수강은 서로를 **어디까지** 알아도 될까? 그리고 그 약속은 누가 지켜 줄까?

서버는 강좌(`course`), 수강 관리(`enrollment`), 결제(`payment`) 세 컨텍스트로 나뉜다. 각 컨텍스트 안은 `domain`, `application`, `infrastructure`, `presentation` 네 계층이고, 의존은 안쪽인 `domain`을 향한다.

## 컨텍스트를 잇는 두 가지 방법

결제하기 한 번에 두 컨텍스트는 두 번 만난다. 그런데 만나는 방법이 다르다.

| | 결제 → 수강 | 수강 ← 결제 |
|---|---|---|
| 하는 말 | "이 수강을 얼마에 결제할 수 있나?" | "결제가 끝났다" |
| 성격 | 질문 (답이 있어야 진행한다) | 사실 (답을 기다리지 않는다) |
| 방법 | 포트 + 어댑터 (동기 호출) | 도메인 이벤트 (비동기) |
| 상대에게서 아는 것 | 공개된 UseCase | 공개된 이벤트 |

금액을 모르면 결제를 시작할 수 없으니 물어보는 쪽은 기다려야 한다. 반대로 결제가 끝난 뒤 수강이 무엇을 하는지는 결제가 알 필요가 없다.

### 질문은 내 말로 적는다

결제는 필요한 것을 포트로 선언한다. 여기에는 수강의 말이 없다.

```java
public interface EnrollmentPort {
    PayableEnrollment getPayableEnrollment(Long enrollmentId);
}

public record PayableEnrollment(Long enrollmentId, int amount, boolean payable) {
}
```

수강의 말을 결제의 말로 옮기는 일은 바깥 계층의 어댑터가 맡는다.

```java
@Override
public PayableEnrollment getPayableEnrollment(Long enrollmentId) {
    EnrollmentView enrollment = enrollmentQueryUseCase.findEnrollment(enrollmentId);
    return new PayableEnrollment(enrollment.enrollmentId(), enrollment.price(),
            "APPLIED".equals(enrollment.status()));
}
```

결제 서비스는 `APPLIED`라는 상태가 있는지도 모르고 `payable`만 본다. 수강 상태가 바뀌거나 수강이 다른 서버로 나가도 고칠 곳은 이 어댑터다. 이런 번역층을 **ACL(Anti-Corruption Layer)** 이라고 부른다.

### 사실은 이벤트로 알린다

`Payment`는 이벤트를 **기록만** 한다. 스프링의 `ApplicationEventPublisher`를 모르기 때문이다. 발행은 저장을 마친 서비스가 한다.

```java
/* 도메인: Payment */
public void complete(Instant now) {
    ensureStarted();
    this.status = PaymentStatus.COMPLETED;
    domainEvents.add(new PaymentCompletedEvent(id, enrollmentId, now));
}
```

```java
/* 수강의 infrastructure: PaymentResultListener */
@Async
@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
public void on(PaymentCompletedEvent event) {
    enrollmentCommandUseCase.approve(event.enrollmentId());
}
```

리스너는 `infrastructure`에 있다. 컨트롤러가 HTTP 요청을 UseCase 호출로 바꾸듯, 리스너는 이벤트를 UseCase 호출로 바꾼다. 들어오는 문이 하나 더 있는 셈이다.

## 로그로 따라간 결제 한 건

9만 원짜리 강좌를 결제하고 콘솔을 봤다. SQL은 짧게 줄였다.

```text
54.726 [nio-8081-exec-6] SQL                        : insert into arch_payment ...
54.741 [lms-async-1    ] PaymentStartedEventHandler : [결제] 결제 시작됨을 받았다 -> 결제 시스템 호출 (enrollmentId=1)
54.752 [lms-async-1    ] FakePaymentGatewayAdapter  : [결제 시스템] 결제 요청 - paymentId=1, amount=90000 (2초 걸린다)
56.764 [lms-async-1    ] FakePaymentGatewayAdapter  : [결제 시스템] 승인 - paymentId=1
56.769 [lms-async-1    ] SQL                        : update arch_payment ...
56.783 [lms-async-2    ] PaymentResultListener      : [수강] 결제 완료됨을 받았다 -> 수강 승인하기 (enrollmentId=1)
56.788 [lms-async-2    ] SQL                        : update arch_enrollment ...
```

요청 하나가 스레드 셋을 지난다.

```mermaid
sequenceDiagram
    participant C as 수강생
    participant W as 요청 스레드
    participant A1 as lms-async-1
    participant A2 as lms-async-2
    C->>W: POST /payments
    W->>W: 포트로 금액 확인, 결제 INSERT, 커밋
    W-)A1: 결제 시작됨
    W-->>C: 202 Accepted
    A1->>A1: 결제 시스템 호출 (2초), 결제 UPDATE, 커밋
    A1-)A2: 결제 완료됨
    A2->>A2: 수강 UPDATE, 커밋
```

- **결제 시스템은 2초가 걸리지만 응답은 약 0.04초 만에 왔다.** 그래서 상태 코드가 201이 아니라 "받았지만 결과는 아직"이라는 뜻의 202다.
- **결제와 수강의 UPDATE가 서로 다른 스레드에서 나갔다.** 트랜잭션도 따로라서, 수강 승인이 실패해도 이미 커밋된 결제는 남는다.
- **`REQUIRES_NEW` 없이도 UPDATE가 나갔다.** 지난 글에서는 커밋 뒤 같은 스레드에서 도는 리스너의 UPDATE가 사라졌다. 이번에는 `@Async`로 스레드가 바뀌어서, 스레드에 묶여 있던 이전 트랜잭션에 참여할 일이 없다.

150만 원짜리 강좌로 결제하면 실패 경로도 볼 수 있다. 가짜 결제 시스템은 100만 원이 넘으면 거절한다.

| | 결제 | 수강 | 강좌의 남은 자리 |
|---|---|---|---|
| 결제 중 | `STARTED` | `APPLIED` | 29 |
| 거절된 뒤 | `FAILED` | `REJECTED` | 30 |

`결제 실패됨`을 들은 수강이 자기 상태를 바꾸고, 강좌에는 포트로 자리를 돌려준다. 결제는 자리라는 개념을 끝까지 모른다.

## 흥미로운 지점 1: 같은 409, 다른 문지기

중복 결제를 두 가지 방법으로 시도했다. 상태 코드는 둘 다 409인데 메시지가 다르다.

| 시도 | 응답 메시지 | 막은 곳 |
|------|-------------|---------|
| 승인이 끝난 수강을 다시 결제 | 신청 상태의 수강만 결제할 수 있습니다. | 애플리케이션 (`payable = false`) |
| 결제 버튼을 연달아 두 번 | 이미 처리된 요청입니다. | DB의 UNIQUE 제약 |

두 번째 요청이 왔을 때 첫 결제는 아직 2초를 기다리는 중이고, 수강은 여전히 `APPLIED`다. 그러니 `payable`은 `true`이고 애플리케이션 검사를 통과한다. INSERT까지 간 뒤에야 막혔다.

```text
[nio-8081-exec-6] SQL   : insert into arch_payment ...
[nio-8081-exec-6] error : Duplicate entry '3' for key 'arch_payment.uk_arch_payment_enrollment'
```

비동기로 바꾸면서 "결제는 시작됐지만 수강은 아직 모르는" 2초가 생겼고, 그 틈은 `enrollment_id`의 UNIQUE 제약이 메운다. 규칙은 도메인에 두는 게 원칙이지만, **동시에 들어오는 요청까지 막으려면 DB 제약이 함께 필요하다.**

## 흥미로운 지점 2: 경계를 테스트가 지킨다

"다른 컨텍스트의 저장소는 쓰지 않는다"는 약속은 `import` 한 줄이면 깨진다. 컴파일도 되고 기능도 잘 돌아가니 알아채기 어렵다. 그래서 바이트코드를 분석해 구조를 검사하는 라이브러리인 **ArchUnit**으로 규칙 10개를 테스트로 적었다. 그중 하나다.

```java
@ArchTest
static final ArchRule 수강의_안쪽은_다른_컨텍스트를_모른다 = noClasses()
        .that().resideInAnyPackage("..enrollment.domain..", "..enrollment.application..")
        .should().dependOnClassesThat().resideInAnyPackage("..course..", "..payment..");
```

10개 모두 통과했다. 하지만 초록불만으로는 규칙이 제대로 걸려 있는지 알 수 없다. 그래서 프로젝트를 복사해 두 곳을 일부러 깼다.

1. 도메인인 `Course`에 `@Entity`와 `@Id`를 붙인다.
2. 수강의 `EnrollmentCommandService`에 강좌의 `CourseRepository`를 필드로 넣는다.

컴파일은 문제없이 됐고, 테스트는 10개 중 3개가 실패했다.

```text
도메인은_Spring_과_JPA_를_모른다 FAILED
수강의_안쪽은_다른_컨텍스트를_모른다 FAILED
수강은_강좌의_공개_UseCase_만_안다 FAILED
```

```text
Field <...EnrollmentCommandService.courseRepository> has type
<...course.domain.repository.CourseRepository> in (EnrollmentCommandService.java:0)
```

두 곳을 깼는데 셋이 실패한 이유는 2번이 규칙 두 개를 동시에 어겼기 때문이다. 안쪽 계층이 다른 컨텍스트를 알았고, 그것도 공개된 UseCase가 아닌 저장소를 알았다. 어느 필드가 문제인지까지 알려 주니 코드 리뷰에서 눈으로 찾을 필요가 없다.

이 테스트는 DB도 스프링도 띄우지 않는다. 도메인이 순수 자바라서 도메인 테스트 9개도 마찬가지다.

## 실습하며 걸린 것들

**스크립트가 실행되지 않았다.** 테이블을 만드는 SQL이 IDE에서 돌지 않았다. 스크립트에는 `USE`가 없고, IDE의 접속 URL도 `jdbc:mysql://localhost:3306`에서 끝나 스키마가 없었다. 같은 조건으로 쿼리를 보내 보니 이렇게 나왔다.

```text
ERROR 1046 (3D000): No database selected
```

스크립트 맨 위에 `USE menudb;`를 넣어 해결했다. IDE 설정을 고쳐도 되지만, 파일에 적어 두면 누가 어디서 실행하든 같은 스키마에 들어간다.

**SQL 순서가 코드 순서와 달랐다.** 수강 신청 코드는 자리를 먼저 잡고(강좌 UPDATE) 수강을 저장한다(INSERT). 로그는 반대였다.

```text
select ... from arch_course ... for update
insert into arch_enrollment ...
update arch_course ...
```

강좌는 변경 감지로 저장하므로 UPDATE가 flush 때 나간다. 반면 수강은 ID 생성 전략이 `IDENTITY`라서, INSERT를 실행해야 ID를 알 수 있어 먼저 나갔다. 정원 확인은 그보다 앞선 `for update`로 행을 잠근 상태에서 끝나므로, 이 순서가 바뀌어도 정원을 넘기지 않는다.

## 아직 남은 것

경계를 잘 나눴다고 모든 문제가 풀리지는 않는다. 코드를 읽으며 찾은 빈틈이다.

- **두 컨텍스트는 여전히 서로를 안다.** 결제의 어댑터는 수강의 UseCase를, 수강의 리스너는 결제의 이벤트를 `import`한다. 의존이 사라진 게 아니라 **바깥 계층의 공개된 약속으로 좁혀진** 것이다. 그래서 이벤트의 필드를 바꾸는 일은 API를 바꾸는 일만큼 조심해야 한다.
- **멈춘 결제를 되살릴 방법이 없다.** 2초를 기다리는 사이 서버가 꺼지면 결제는 `STARTED`로 남는다. 다시 결제하려 해도 이번에는 UNIQUE 제약이 막는다. 할 일을 DB에 함께 저장하는 **트랜잭셔널 아웃박스**나, 오래된 `STARTED`를 찾아 재처리하는 작업이 필요하다.
- **외부 호출이 트랜잭션 안에 있다.** 결제 시스템을 기다리는 동안 DB 커넥션을 쥐고 있어서, 결제가 몰리면 커넥션 풀이 먼저 바닥날 수 있다. 호출은 트랜잭션 밖으로 빼고 결과 저장만 묶는 편이 낫다.
- **중복 신청은 막지 않는다.** 결제와 달리 수강에는 `(course_id, student_id)` 제약이 없다. 같은 학생이 같은 강좌를 두 번 신청할 수 있는 구조다.

## 마무리

처음의 질문으로 돌아가면 이렇게 답할 수 있다. 서로에 대해 **공개된 UseCase와 이벤트까지만** 알면 되고, 그 약속은 사람의 기억이 아니라 **테스트**가 지킨다.

폴더를 나누는 것만으로는 경계가 생기지 않는다. 넘었을 때 빨간불이 켜져야 경계다.

## 참고 자료

- [Spring Framework - Transaction-bound Events](https://docs.spring.io/spring-framework/reference/data-access/transaction/event.html)
- [Javadoc - TransactionalEventListener](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/transaction/event/TransactionalEventListener.html)
- [ArchUnit User Guide](https://www.archunit.org/userguide/html/000_Index.html)
- [Hibernate ORM User Guide](https://docs.hibernate.org/orm/current/userguide/html_single/)
- [MySQL 8.0 - USE Statement](https://dev.mysql.com/doc/refman/8.0/en/use.html)
