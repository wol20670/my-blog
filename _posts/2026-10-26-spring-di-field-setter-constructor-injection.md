---
layout: post
title: "필드 주입 주석에 남긴 ??의 답: final 하나가 컴파일 에러를 만들어 준다"
date: 2026-10-26 15:10:00 +0900
description: "IoC 컨테이너 다음 시간에 @ComponentScan으로 Bean 등록을 자동화하고, 필드·setter·생성자 세 가지 의존성 주입 방식을 비교했다. 필드 주입의 단점에 '직접 객체를 생성해서 대입해도 컴파일 에러가 발생하지 않는다. ??'라고 물음표를 남겨 뒀었다. 같은 대입 코드를 생성자 주입과 필드 주입에 각각 넣고, Spring 없이 new로도 만들어 보며 그 물음표의 답을 실행 결과로 확인했다."
categories: [Exploration]
tags: [java, spring, di, component-scan]
---

## 들어가며

[이전 글]({{ site.baseurl }}/posts/spring-ioc-container-bean-scope/)에서는 `AppConfig`에 `@Bean` 메서드를 하나씩 적어서 객체를 컨테이너에 등록했다. 이번 수업은 이런 질문으로 시작했다.

> 문제 제기! : 만약 Bean이 100개라면?

답은 두 가지였다. 등록은 **컴포넌트 스캔**으로 자동화하고, 연결은 **의존성 주입(DI)**으로 컨테이너에 맡긴다. 이 글은 그 두 가지를 정리하다가, 수업 중 주석에 물음표로 남겨 둔 질문에 답을 찾은 기록이다.

## `@ComponentScan`: 등록을 자동으로

`AppConfig`가 텅 비었다.

```java
@Configuration
@ComponentScan(basePackages = "com.wanted.di.section01")
public class AppConfig {
}
```

대신 등록할 클래스에 표시를 한다.

```java
@Component
public class KakaoPayGateway implements PaymentInterface { ... }

@Component
public class NaverPayGateway implements PaymentInterface { ... }

@Service   // @Component의 특수한 형태 — 서비스 계층이라는 의미를 더한다
public class PaymentService { ... }
```

`@ComponentScan`은 지정한 패키지 아래에서 `@Component` 계열 어노테이션이 붙은 클래스를 찾아 Bean으로 등록한다. Bean 이름은 클래스 이름의 앞글자를 소문자로 바꾼 것(`kakaoPayGateway`)이 기본값이다. `basePackages`를 생략하면 `@ComponentScan`이 붙은 클래스의 패키지와 그 하위가 스캔 대상이 된다.

### 구현체가 두 개면 무엇을 주입할까?

`PaymentService`의 생성자는 `PaymentInterface` 하나를 받는다. 그런데 이 인터페이스를 구현한 Bean이 카카오와 네이버 두 개다. 수업 코드에서는 `KakaoPayGateway`에 `@Primary`가 붙어 있었다. 이걸 빼고 실행해 봤다.

```text
NoUniqueBeanDefinitionException: No qualifying bean of type
'com.wanted.di.section02.gateway.PaymentInterface' available:
expected single matching bean but found 2: kakaoPayGateway,naverPayGateway
```

컨테이너는 **타입으로** 주입할 Bean을 찾는다. 후보가 둘이면 고를 수 없어서 컨테이너 생성 자체가 실패한다. `@Primary`는 "후보가 여럿이면 이걸 먼저 써라"라는 표시다. 그래서 `@Primary`를 붙이면 카카오페이가 주입된다.

```text
결제 비즈니스 로직 시작! 주문 ID = order-003, 수량 = 3
카카오페이로 결제 시작! : 주문ID = order-003, 수량 = 3
결제 성공!
```

결제 수단을 바꾸려면 이제 `@Primary`를 옮겨 붙이면 된다.

## 세 가지 주입 방식

같은 `PaymentInterface`를 세 가지 방식으로 받아 봤다.

```java
// 1. 필드 주입
@Service("field")
public class PaymentServiceField {
    @Autowired
    private PaymentInterface paymentInterface;
}

// 2. setter 주입
@Service("setter")
public class PaymentServiceSetter {
    private PaymentInterface paymentInterface;

    @Autowired
    public void setPaymentInterface(PaymentInterface paymentInterface) {
        this.paymentInterface = paymentInterface;
    }
}

// 3. 생성자 주입
@Service("constructor")
public class PaymentServiceConstructor {
    private final PaymentInterface paymentInterface;

    @Autowired   // 생성자가 하나뿐이면 생략 가능
    public PaymentServiceConstructor(PaymentInterface paymentInterface) {
        this.paymentInterface = paymentInterface;
    }
}
```

Spring으로 실행하면 세 방식 모두 똑같이 카카오페이로 결제된다. 차이는 Spring **바깥**에서, 그리고 코드를 **잘못 고쳤을 때** 드러난다.

수업 메모에 적은 장단점은 이랬다.

| | 필드 주입 | setter 주입 | 생성자 주입 |
|---|---|---|---|
| `final` | 불가 | 불가 | 가능 |
| 주입 전 상태 | `null`일 수 있음 | setter 호출 전 `null` | 생성 시점에 반드시 채워짐 |
| 장점 | 코드가 짧다 | 선택적 의존성 표현 | 불변성, 필수 의존성 강제 |
| 메모 | "직접 객체를 생성해서 대입해도 컴파일 에러가 발생하지 않는다. **??**" | | Spring 공식 권장 |

필드 주입 칸의 `??`는 수업 중에 무슨 뜻인지 잘 와닿지 않아서 남긴 물음표다.

## 물음표 풀기: 같은 대입문을 두 클래스에 넣어 보기

생성자 주입 클래스에는 주석 처리된 줄이 하나 있었다.

```java
public boolean processPay(String orderId, int amount) {
//        paymentInterface = new NaverPayGateway();
    ...
}
```

이 줄이 물음표의 답이었다. 메서드 안에서 주입받은 필드를 `new`로 덮어쓰는 코드다. 주석을 풀고 컴파일해 봤다.

```text
PaymentServiceConstructor.java:34: error: cannot assign a value to final variable paymentInterface
1 error
```

`final` 필드라서 생성자 밖에서 다시 대입할 수 없다. 컴파일러가 막는다.

같은 줄을 필드 주입 클래스(`PaymentServiceField`)의 `processPay` 첫 줄에 넣어 봤다. 이번엔 **아무 에러 없이 컴파일된다.** 그대로 Spring으로 실행하면 이렇게 나온다.

```text
결제 비즈니스 로직 시작! 주문 ID = order-003, 수량 = 3
네이버페이로 결제 시작! : 주문 ID = order-003, 수량 = 3
결제 성공!
```

컨테이너는 `@Primary`인 카카오페이를 주입했다. 그런데 메서드가 실행되자마자 그 객체를 버리고 네이버페이를 직접 만들어 썼다. 설정 파일만 보면 카카오페이를 쓰는 것 같지만 실제로는 네이버페이로 결제된다. 에러도 경고도 없다.

메모의 "컴파일 에러가 발생하지 않는다"는 이 상황을 말한 것이다. `final`이 없으면 **DI를 우회하는 코드를 컴파일러가 막아 주지 못한다.** 1단계에서 없애려던 `new`가 아무도 모르게 다시 들어올 수 있다.

## 하나 더: Spring 없이 만들어 보기

생성자 주입의 장점으로 "필수 의존성 강제"가 적혀 있었다. 이건 Spring 없이 `new`로 만들어 보면 체감된다. 테스트 코드를 짤 때가 딱 이 상황이다.

```java
new PaymentServiceConstructor(new KakaoPayGateway()).processPay("order-T", 1);
new PaymentServiceField().processPay("order-T", 1);
```

```text
결제 비즈니스 로직 시작! 주문 ID = order-T, 수량 = 1
카카오페이로 결제 시작! : 주문ID = order-T, 수량 = 1
결제 성공!
결제 비즈니스 로직 시작! 주문 ID = order-T, 수량 = 1
NullPointerException: Cannot invoke "...PaymentInterface.processPay(String, int)"
  because "this.paymentInterface" is null
```

생성자 주입 클래스는 생성자가 `PaymentInterface`를 요구한다. 그래서 의존성 없이는 **객체를 만들 수조차 없다.** 필드 주입 클래스는 기본 생성자로 문제없이 만들어진다. 하지만 `@Autowired`를 처리해 줄 컨테이너가 없으니 필드는 `null`이다. 그 사실은 메서드를 호출하는 순간 `NullPointerException`으로 드러난다.

필드 주입은 "이 클래스는 `PaymentInterface` 없이는 동작하지 않는다"는 사실을 클래스 바깥에 드러내지 않는다. Spring이 몰래 채워 준다는 전제가 숨어 있다. 생성자 주입은 그 전제를 **생성자 시그니처로 공개**한다.

## 정리

- `@ComponentScan` + `@Component`/`@Service`로 Bean 등록을 자동화한다.
- 같은 타입의 Bean이 둘 이상이면 `NoUniqueBeanDefinitionException`이 난다. `@Primary`(또는 `@Qualifier`)로 정해 준다.
- 필드 주입은 `final`을 쓸 수 없어서, 주입받은 필드를 `new`로 덮어써도 컴파일러가 막지 못한다. 생성자 주입 + `final`이면 컴파일 에러가 난다.
- 생성자 주입은 Spring 없이 `new`로 만들 때도 의존성을 요구한다. 필드 주입은 `null`인 채로 만들어졌다가 호출 시점에 NPE가 난다.
- 그래서 Spring 공식 문서도 필수 의존성에는 생성자 주입을 권한다.

## 더 학습하면 좋은 개념

- **`@Qualifier`** — `@Primary`는 "기본값 하나"를 정하고, `@Qualifier("naverPayGateway")`는 주입받는 쪽에서 원하는 Bean을 콕 집는다. 둘이 함께 있으면 어느 쪽이 이기는지도 확인해 볼 만하다.
- **Lombok `@RequiredArgsConstructor`** — `final` 필드를 받는 생성자를 자동으로 만들어 준다. 생성자 주입의 보일러플레이트를 줄이는 가장 흔한 방법이다.
- **순환 참조** — A가 B를, B가 A를 생성자로 요구하면 컨테이너 시작 시점에 에러가 난다. 필드 주입은 이런 설계 문제를 늦게 드러내거나 가려 버린다.
- **`@ComponentScan`의 `excludeFilters`** — 수업 코드에 `ASSIGNABLE_TYPE`, `ANNOTATION`, `REGEX` 세 방식이 주석으로 남아 있다. 테스트용 설정을 분리할 때 쓰인다.

## 참고 자료

- [Spring Framework Reference - Dependency Injection (Constructor-based or setter-based DI?)](https://docs.spring.io/spring-framework/reference/core/beans/dependencies/factory-collaborators.html)
- [Spring Framework Reference - Classpath Scanning and Managed Components](https://docs.spring.io/spring-framework/reference/core/beans/classpath-scanning.html)
- [Spring Framework Reference - Fine-tuning Annotation-based Autowiring with @Primary](https://docs.spring.io/spring-framework/reference/core/beans/annotation-config/autowired-primary.html)
