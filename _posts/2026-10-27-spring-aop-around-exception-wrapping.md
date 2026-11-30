---
layout: post
title: "@Around가 예외를 감싸자 catch가 빗나갔다: 횡단 관심사를 AOP로 떼어 내며"
date: 2026-10-27 14:52:00 +0900
description: "회원 서비스의 모든 메서드에 반복되던 로깅·성능 측정 코드를 AOP로 떼어 냈다. 다섯 가지 Advice가 실제로 어떤 순서로 실행되는지, 컨테이너가 돌려준 MemberService가 왜 프록시인지 실행 결과로 확인했다. 그러다 존재하지 않는 회원을 조회한 테스트에서 예외 메시지 앞에 java.lang.IllegalArgumentException이 붙어 나오는 걸 발견했다. 성능 측정용 @Around가 예외를 RuntimeException으로 감싸서 생긴 일이었고, 그 때문에 타입으로 잡는 catch가 빗나간다는 걸 확인했다."
categories: [Exploration]
tags: [java, spring, aop, proxy, try-catch]
mermaid: true
---

## 들어가며

Spring Core 마지막 수업은 AOP였다. 예제는 회원 관리 서비스다. 기능은 회원가입, 조회, 비밀번호 변경, 탈퇴이고, 모든 기능에 **로깅과 성능 측정**이 붙어 있다.

AOP를 적용하기 전 `MemberService`는 214줄이었다. 적용 후에는 118줄이 됐다. 이 글은 줄어든 코드가 어디로 갔는지 따라가다가, 옮겨 간 코드가 예외를 **바꿔 버리는** 걸 발견한 기록이다.

## AOP 적용 전: 메서드마다 같은 틀이 반복된다

회원가입 메서드의 뼈대만 남기면 이렇다.

```java
public void registerMember(MemberDTO member) {
    long startTime = System.currentTimeMillis();               // 성능 측정 #1
    try {
        System.out.println("[로그] 회원 가입 시작: " + ...);      // 로깅 #2
        // beginTransaction();                                 // 트랜잭션 #3

        // ----- 핵심 비즈니스 로직 -----
        // 유효성 검증, 중복 확인, 저장

        // commitTransaction();
        System.out.println("[로그] 회원 가입 성공: " + ...);
    } catch (Exception e) {
        // rollbackTransaction();
        System.out.println("[로그] 회원 가입 실패: " + e.getMessage());
        throw e;
    } finally {
        long endTime = System.currentTimeMillis();
        System.out.println("[성능] 회원 가입 처리 시간: " + (endTime - startTime) + "ms");
    }
}
```

조회, 비밀번호 변경, 탈퇴도 가운데 "핵심 비즈니스 로직"만 다르고 바깥 틀은 똑같다. 수업 메모에는 문제를 세 가지로 적었다.

1. **코드 중복** — 메서드마다 로깅, 성능 측정, 트랜잭션 코드가 반복된다.
2. **낮은 응집도** — 메서드가 핵심 로직 외의 일을 같이 한다.
3. **유지보수의 어려움** — 로그 양식이 바뀌면 모든 메서드를 고쳐야 한다.

로깅이나 성능 측정처럼 여러 기능을 **가로질러** 반복되는 관심사를 **횡단 관심사(cross-cutting concern)**라고 부른다. AOP는 이걸 한곳에 모으는 방법이다.

## AOP 적용 후: 바깥 틀을 Aspect로 옮기기

`MemberService`에는 핵심 로직만 남았다. 바깥 틀은 두 개의 Aspect로 옮겼다.

```java
@Component
@Aspect
public class LoggingAspect {

    @Before("execution(* com.wanted.aop.section02.MemberService.*(..))")
    public void logBefore(JoinPoint joinPoint) { ... }

    @After("execution(* com.wanted.aop.section02.MemberService.*(..))")
    public void logAfter(JoinPoint joinPoint) { ... }

    @AfterReturning(pointcut = "execution(...)", returning = "result")
    public void logAfterReturning(JoinPoint joinPoint, Object result) { ... }

    @AfterThrowing(pointcut = "execution(...)", throwing = "exception")
    public void logAfterThrowing(JoinPoint joinPoint, Exception exception) { ... }
}
```

```java
@Component
@Aspect
@Order(1)
public class PerformanceAspect {

    @Around("execution(* com.wanted.aop.section02.MemberService.*(..))")
    public Object performance(ProceedingJoinPoint joinPoint) {
        System.out.println("비포 로그 전");
        long startTime = System.currentTimeMillis();
        try {
            Object result = joinPoint.proceed();   // 여기서 실제 메서드가 실행된다
            return result;
        } catch (Throwable e) {
            throw new RuntimeException(e);
        } finally {
            long endTime = System.currentTimeMillis();
            System.out.println("[Around 성능 측정] " + ... + (endTime - startTime) + "(ms)");
        }
    }
}
```

설정 클래스에는 `@EnableAspectJAutoProxy`를 붙였다.

용어를 정리하면 이렇다.

| 용어 | 뜻 | 이 예제에서 |
|------|----|-------------|
| Aspect | 횡단 관심사를 모은 클래스 | `LoggingAspect`, `PerformanceAspect` |
| Advice | 언제 무엇을 할지 | `@Before`, `@After`, `@AfterReturning`, `@AfterThrowing`, `@Around` |
| Pointcut | 어디에 적용할지 | `execution(* ...MemberService.*(..))` = `MemberService`의 모든 메서드 |
| JoinPoint | Advice가 끼어든 지점의 정보 | 메서드 이름, 인자 |

## 실행 순서: Advice는 어떤 순서로 감싸는가

회원 조회(정상)를 실행한 출력이다.

```text
비포 로그 전
[Before 로그] getMember 메서드 실행 시작 됨, 매개변수 : user@example.com ,
[AfterReturn 로그] getMember 메소드 정상 종료, 종료 시 반환값 : MemberDTO(...)
[After 로그] getMember 메서드 실행 완료!
[Around 성능 측정] getMember 메서드 실행 시간 : 1(ms)
```

두 가지가 눈에 띈다.

첫째, **`@Around`가 가장 바깥**에 있다. 가장 먼저 "비포 로그 전"을 찍고, 가장 마지막에 성능 측정을 찍는다. `PerformanceAspect`에는 `@Order(1)`이 붙어 있고, `LoggingAspect`에는 순서 지정이 없다. 숫자가 작을수록 우선순위가 높고, 우선순위가 높은 Aspect가 바깥에서 감싼다.

둘째, 같은 Aspect 안에서 **`@AfterReturning`이 `@After`보다 먼저** 찍혔다. `@After`는 `finally`처럼 정상이든 예외든 항상 실행되는 Advice다. Spring 공식 문서에 따르면 같은 Aspect 안에서는 `@After`가 `@AfterReturning`/`@AfterThrowing` 뒤에 호출된다.

```mermaid
flowchart LR
    A["Around 시작<br/>(Order 1, 바깥)"] --> B[Before]
    B --> C[MemberService.getMember]
    C --> D[AfterReturning<br/>또는 AfterThrowing]
    D --> E["After<br/>(finally 역할)"]
    E --> F[Around 끝<br/>성능 측정 출력]
```

### 감싸는 주체는 프록시다

그럼 누가 이 순서대로 호출해 줄까? 컨테이너에서 꺼낸 `MemberService`의 클래스 이름을 찍어 봤다.

```text
bean class = MemberService$$SpringCGLIB$$0
```

내가 만든 `MemberService`가 아니라 Spring이 만든 **하위 클래스(프록시)**다. `Application`이 `service.getMember(...)`를 호출하면 프록시가 먼저 받는다. 프록시가 Advice들을 순서대로 실행하고, 중간에 진짜 `MemberService`의 메서드를 호출한다. `MemberService` 코드에서 로깅이 사라졌는데도 로그가 찍히는 이유다.

## 발견: 예외 메시지가 바뀌어 있었다

테스트 5번은 이미 탈퇴한 회원을 일부러 조회해서 예외를 내는 테스트였다. 출력은 이랬다.

```text
[테스트 5] 존재하지 않는 회원 조회
비포 로그 전
[Before 로그] getMember 메서드 실행 시작 됨, 매개변수 : user@example.com ,
[AfterThrowing 로그] getMember 메소드 실행 중 예외 발생 : 존재하지 않는 회원입니다: user@example.com
[After 로그] getMember 메서드 실행 완료!
[Around 성능 측정] getMember 메서드 실행 시간 : 1(ms)
예외 발생!! : java.lang.IllegalArgumentException: 존재하지 않는 회원입니다: user@example.com
```

`@AfterThrowing` 로그의 메시지는 `존재하지 않는 회원입니다: ...`다. 그런데 `Application`의 `catch`가 찍은 마지막 줄에는 앞에 `java.lang.IllegalArgumentException: `이 붙어 있다. 같은 예외인데 메시지가 다르다.

원인은 `PerformanceAspect`의 이 부분이다.

```java
} catch (Throwable e) {
    throw new RuntimeException(e);
}
```

`joinPoint.proceed()`는 `Throwable`을 던진다고 선언되어 있다. 그래서 컴파일 에러를 피하려고 `catch`로 잡아서 `RuntimeException`으로 감싼 것이다. `new RuntimeException(cause)`는 메시지를 따로 주지 않으면 `cause.toString()`, 즉 `"클래스이름: 메시지"`를 자기 메시지로 쓴다. 그래서 메시지 앞에 클래스 이름이 붙었다.

`@AfterThrowing`은 `@Around`보다 안쪽에 있어서 원래 예외를 봤다. `Application`은 `@Around`가 감싼 뒤의 예외를 받았다.

### 메시지만 바뀐 게 아니라 타입이 바뀌었다

메시지가 지저분해진 정도면 넘어갈 수도 있다. 문제는 **예외 타입**이다. [이전 글]({{ site.baseurl }}/posts/java-exception-catch-by-type/)에서 "`catch`는 메시지가 아니라 타입을 본다"고 정리했다. 그래서 호출하는 쪽에서 타입별로 잡아 봤다.

```java
try {
    service.getMember("nobody@example.com");
} catch (IllegalArgumentException e) {
    System.out.println(">> IllegalArgumentException으로 잡힘: " + e.getMessage());
} catch (RuntimeException e) {
    System.out.println(">> RuntimeException으로 잡힘: " + e.getClass().getSimpleName()
            + " / cause=" + e.getCause().getClass().getSimpleName());
}
```

```text
>> RuntimeException으로 잡힘: RuntimeException / cause=IllegalArgumentException
```

`MemberService`는 분명히 `IllegalArgumentException`을 던졌다. 그런데 호출하는 쪽에서는 `catch (IllegalArgumentException e)`에 걸리지 않는다. 진짜 예외는 `getCause()` 안에 숨어 있다.

수업 예제의 `Application`은 `catch (Exception e)` 하나로 받아서 메시지만 이상해 보였다. 하지만 실제 서비스라면 `IllegalArgumentException`은 400 응답으로, 나머지는 500 응답으로 처리하는 식의 분기가 흔하다. 그런 코드에서는 **성능 측정을 붙였을 뿐인데** 잘못된 요청이 서버 에러로 바뀐다. AOP는 "핵심 로직을 건드리지 않고 부가 기능을 붙인다"고 배웠는데, 이 `@Around`는 핵심 로직의 **결과(예외 타입)**를 바꾸고 있었다.

### 고친 버전: 예외는 그대로 통과시킨다

`@Around`는 예외를 처리할 생각이 없다면 잡지 말고 그대로 던져야 한다. `throws Throwable`로 선언하면 `catch`가 필요 없다.

```java
@Around("execution(* com.wanted.aop.section02.MemberService.*(..))")
public Object performance(ProceedingJoinPoint joinPoint) throws Throwable {
    long startTime = System.currentTimeMillis();
    try {
        return joinPoint.proceed();
    } finally {
        long endTime = System.currentTimeMillis();
        System.out.println("[Around 성능 측정] " + ... + (endTime - startTime) + "(ms)");
    }
}
```

`finally`가 있으니 성능 측정은 예외가 나도 그대로 찍힌다. 다시 실행한 결과다.

```text
>> IllegalArgumentException으로 잡힘: 존재하지 않는 회원입니다: nobody@example.com
```

```text
예외 발생!! : 존재하지 않는 회원입니다: user@example.com
```

타입도 메시지도 원래대로 돌아왔다.

## 정리

- 여러 메서드에 반복되는 로깅·성능 측정 같은 횡단 관심사는 Aspect로 모은다. 이 예제에서 `MemberService`는 214줄에서 118줄이 됐다.
- Advice 실행 순서: 우선순위가 높은(`@Order` 숫자가 작은) Aspect가 바깥에서 감싼다. 같은 Aspect 안에서는 `@AfterReturning`/`@AfterThrowing` 다음에 `@After`가 실행된다.
- 컨테이너가 주는 Bean은 CGLIB 프록시(`MemberService$$SpringCGLIB$$0`)다. 프록시가 Advice와 실제 메서드를 순서대로 호출한다.
- `@Around`에서 `catch (Throwable e) { throw new RuntimeException(e); }`를 하면 예외 타입이 바뀐다. 타입으로 잡는 `catch`가 빗나가고 메시지에도 클래스 이름이 붙는다.
- 예외를 처리하지 않을 거라면 `throws Throwable`로 그대로 통과시키고, 부가 작업은 `finally`에 둔다.

## 더 학습하면 좋은 개념

- **자기 호출(self-invocation) 문제** — 프록시가 감싸는 건 바깥에서 들어오는 호출뿐이다. `MemberService` 안에서 `this.getMember()`를 부르면 Advice가 적용되지 않는다. 프록시 구조를 알면 바로 이해된다.
- **`@Transactional`도 AOP다** — 수업 코드에 주석으로 남은 `beginTransaction()`/`commitTransaction()`/`rollbackTransaction()`을 Spring이 `@Around`처럼 감싸서 대신 해 준다. [MySQL 트랜잭션 글]({{ site.baseurl }}/posts/sql-constraints-transaction-rollback/)에서 본 commit/rollback이 여기로 이어진다. 롤백이 예외 **타입**으로 결정된다는 점도 이번 글과 연결된다.
- **JDK 동적 프록시 vs CGLIB** — 인터페이스가 있으면 인터페이스 기반 프록시, 없으면 하위 클래스 프록시를 만든다. `final` 클래스·메서드에 AOP가 안 걸리는 이유가 여기서 나온다.
- **어노테이션 기반 Pointcut** — `execution(...)` 대신 `@annotation(com.example.Timed)`처럼 직접 만든 어노테이션이 붙은 메서드에만 Advice를 걸 수 있다. 적용 범위를 코드에서 바로 읽을 수 있게 된다.

## 참고 자료

- [Spring Framework Reference - Declaring Advice (Advice Ordering 포함)](https://docs.spring.io/spring-framework/reference/core/aop/ataspectj/advice.html)
- [Spring Framework Reference - Proxying Mechanisms](https://docs.spring.io/spring-framework/reference/core/aop/proxying.html)
- [Spring Framework Reference - Declaring a Pointcut](https://docs.spring.io/spring-framework/reference/core/aop/ataspectj/pointcuts.html)
- [Java SE 21 API - RuntimeException(Throwable cause)](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/RuntimeException.html#%3Cinit%3E(java.lang.Throwable))
