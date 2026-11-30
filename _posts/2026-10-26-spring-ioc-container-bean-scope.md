---
layout: post
title: "프로토타입이라고 이름 붙인 Bean은 싱글톤이었다: IoC 컨테이너와 Bean 스코프"
date: 2026-10-26 15:29:00 +0900
description: "Spring Core 첫 수업에서 결제 서비스 예제로 IoC 컨테이너를 배웠다. new로 구현체를 직접 만들던 코드를 인터페이스와 @Configuration으로 옮기고, Bean 스코프를 확인하는 실습까지 했다. 정리하며 다시 실행해 보니 'proto' Bean에도 @Scope(\"singleton\")이 붙어 있어서 프로토타입 시연이 실제로는 싱글톤이었다. 스코프를 고친 결과와 함께, 싱글톤 Bean에 상태를 두면 왜 위험한지, @Configuration 클래스가 왜 프록시인지 정리했다."
categories: [Exploration]
tags: [java, spring, ioc, bean-scope, singleton]
---

## 들어가며

Spring Core 첫 수업은 결제 시스템 예제 하나를 세 단계로 바꿔 가는 수업이었다. 처음에는 Spring 없이 `new`로 짜고, 다음에 IoC 컨테이너에 맡기고, 마지막으로 컨테이너가 만든 객체의 **스코프**를 확인했다.

이 글은 그 세 단계를 다시 실행하며 정리한 기록이다. 마지막 단계에서 수업 때는 놓친 부분을 하나 발견했다.

## 1단계: `new`로 직접 만들면 생기는 일

처음 `PaymentService`는 결제 구현체를 생성자에서 직접 만들었다.

```java
public class PaymentService {

//    private NaverPayGateway naverPayGateway;
    private KakaoPayGateway kakaoPayGateway;

    public PaymentService() {
        this.kakaoPayGateway = new KakaoPayGateway();
    }

    public boolean processPay(String orderId, int amount) {
        boolean result = kakaoPayGateway.pay(orderId, amount);
        // ...
    }
}
```

주석 처리된 줄이 이 코드의 역사다. 원래 네이버페이를 쓰다가 "카카오페이로 바꿔 주세요"라는 요구가 들어왔다. 그래서 필드 타입, 생성자, 호출부를 전부 고쳤다. 게다가 두 구현체는 메서드 모양도 달랐다.

```java
// KakaoPayGateway
public boolean pay(String orderId, int amount) { ... }

// NaverPayGateway
public boolean pay(String orderId, double amount) { ... }
```

`amount` 타입이 `int`와 `double`로 다르다. 결제 수단을 바꿀 때 호출하는 쪽 코드까지 맞춰 고쳐야 할 수 있다는 뜻이다. 수업 메모에서는 이걸 **개방-폐쇄 원칙(OCP)** 위반이라고 불렀다. "확장에는 열려 있고 변경에는 닫혀 있어야 한다"는 원칙인데, 결제 수단 하나 추가하는 게 서비스 코드 수정으로 번진다.

## 2단계: 인터페이스로 모양을 맞추고, 생성은 컨테이너에게

먼저 인터페이스로 모양을 통일했다.

```java
public interface PaymentInterface {
    boolean processPay(String orderId, int amount);
}
```

`PaymentService`는 이제 구현체를 모른다. 인터페이스 타입만 받는다.

```java
public class PaymentService {

    private final PaymentInterface paymentInterface;

    public PaymentService(PaymentInterface paymentInterface) {
        this.paymentInterface = paymentInterface;
    }
    // ...
}
```

그럼 누가 `new`를 할까? 설정 클래스가 한다.

```java
@Configuration
public class AppConfig {

    @Bean
    public KakaoPayGateway kakaoPayGateway() { return new KakaoPayGateway(); }

    @Bean
    public NaverPayGateway naverPayGateway() { return new NaverPayGateway(); }

    @Bean
    public PaymentService paymentService() {
        return new PaymentService(naverPayGateway());
    }
}
```

```java
ApplicationContext context = new AnnotationConfigApplicationContext(AppConfig.class);
PaymentService paymentService = context.getBean("paymentService", PaymentService.class);
paymentService.processPay("order-001", 3);
```

```text
결제 비즈니스 로직 시작! 주문 ID = order-001, 수량 = 3
네이버페이로 결제 시작! : 주문ID = order-001, 수량 = 3
결제 성공!
결제 결과 : true
```

이제 결제 수단을 바꾸려면 `AppConfig`의 `naverPayGateway()`를 `kakaoPayGateway()`로 바꾸면 된다. `PaymentService`는 손대지 않는다. 객체를 만들고 연결하는 제어권이 내 코드에서 컨테이너로 넘어갔다. 그래서 **제어의 역전(IoC, Inversion of Control)**이라고 부른다.

### `naverPayGateway()`를 직접 호출하는데 왜 객체가 하나일까?

여기서 궁금한 게 생겼다. `paymentService()` 안에서 `naverPayGateway()`를 그냥 메서드처럼 호출한다. 그 메서드는 `return new NaverPayGateway();`다. 그러면 컨테이너가 Bean으로 만든 것 하나, `paymentService()`가 호출해서 만든 것 하나, 이렇게 **두 개**가 생겨야 하지 않을까?

직접 확인해 봤다.

```java
AppConfig cfg = ctx.getBean(AppConfig.class);
System.out.println(cfg.getClass().getSimpleName());
System.out.println(cfg.naverPayGateway() == ctx.getBean("naverPayGateway"));
System.out.println(cfg.naverPayGateway() == cfg.naverPayGateway());
```

```text
AppConfig$$SpringCGLIB$$0
true
true
```

컨테이너에 들어 있는 `AppConfig`는 내가 쓴 `AppConfig`가 아니었다. Spring이 CGLIB로 만든 **하위 클래스(프록시)**였다. 이 프록시가 `@Bean` 메서드 호출을 가로채서, 이미 만든 Bean이 있으면 `new`를 실행하지 않고 그 Bean을 돌려준다. 그래서 몇 번을 호출해도 같은 객체가 나온다. `@Configuration`을 붙여야 하는 이유가 이거였다.

## 3단계: Bean 스코프, 그리고 발견

마지막 섹션은 Bean이 몇 개 만들어지는지(스코프)를 확인하는 실습이었다. `PaymentService`에 일부러 상태 필드 `orderId`를 추가했다.

```java
public class PaymentService {
    private final PaymentInterface paymentInterface;
    private String orderId;   // 마지막 주문 번호를 기억하는 상태

    public boolean processPay(String orderId, int amount) {
        this.orderId = orderId;
        // ...
    }

    public String getOrderId() { return this.orderId; }
}
```

그리고 같은 클래스로 Bean을 두 개 등록했다. 하나는 싱글톤, 하나는 프로토타입을 보여 주려는 의도였다.

```java
@Bean("single")
@Scope("singleton") // default 설정은 싱글톤이다.
public PaymentService paymentService() {
    return new PaymentService(kakaoPayGateway());
}

@Bean("proto")
@Scope("singleton") // default 설정은 싱글톤이다.
public PaymentService paymentService2() {
    return new PaymentService(kakaoPayGateway());
}
```

실행 결과는 이랬다.

```text
========싱글톤 확인 구분선========
결제 비즈니스 로직 시작! 주문 ID = order-001, 수량 = 3
카카오페이로 결제 시작! : 주문ID = order-001, 수량 = 3
결제 성공!
single의 주문 ID : order-001
single2의 주문 ID : order-001
========프로토타입 확인 구분선========
결제 비즈니스 로직 시작! 주문 ID = order-002, 수량 = 3
카카오페이로 결제 시작! : 주문ID = order-002, 수량 = 3
결제 성공!
proto 주문 ID : order-002
proto 주문 ID : order-002
```

싱글톤 쪽은 기대대로다. `getBean("single")`을 두 번 했는데, 두 번째로 꺼낸 `single2`도 `order-001`을 기억하고 있다. 같은 인스턴스라는 증거다.

그런데 **프로토타입 쪽도 똑같이 나왔다.** `proto2`는 `processPay`를 호출한 적이 없는데 `order-002`를 들고 있다. 코드를 다시 보니 `"proto"` Bean의 어노테이션도 `@Scope("singleton")`이었다. 위 메서드를 복사하면서 스코프를 바꾸지 않은 것이다. 이름만 `proto`인 두 번째 싱글톤이었다.

`@Scope("prototype")`으로 고치고 다시 실행했다.

```text
========프로토타입 확인 구분선========
결제 비즈니스 로직 시작! 주문 ID = order-002, 수량 = 3
카카오페이로 결제 시작! : 주문ID = order-002, 수량 = 3
결제 성공!
proto 주문 ID : order-002
proto 주문 ID : null
```

이제 두 번째 `getBean("proto")`는 **새 인스턴스**라서 `orderId`가 `null`이다. 프로토타입은 꺼낼 때마다 새로 만든다.

| | 싱글톤 (기본값) | 프로토타입 |
|---|---|---|
| 인스턴스 수 | 컨테이너당 1개 | `getBean`/주입할 때마다 새로 |
| 상태 필드 | 모든 사용처가 공유 | 각자 따로 |
| 생명주기 관리 | 컨테이너가 끝까지 관리 | 만들어 주고 나면 관리하지 않음 |

이번 일로 배운 게 하나 있다. 실습 코드의 출력이 "기대한 것처럼 보이는지"만 보면 이런 실수를 못 잡는다. 싱글톤 결과와 프로토타입 결과가 **똑같이 나왔다는 것 자체**가 이상 신호였다.

## 싱글톤 Bean에 상태를 두면 안 되는 이유

수업 메모에서 "가장 주의!!!!"라고 적은 부분이다.

> Bean이 상태(필드) 값을 가지게 되면 모든 요청이 해당 필드 값을 공유하게 된다. 따라서 필드에는 행위 위주의 클래스(ex) service, dao)만 작성하고, 데이터 저장이 필요한 경우에는 각 요청별로 DTO를 통해서 데이터를 저장한다.

위 실행 결과의 `single2의 주문 ID : order-001`이 바로 그 공유다. 콘솔 프로그램에서는 신기한 결과 정도지만, 웹 애플리케이션이라면 문제가 된다. 요청마다 스레드가 따로 돌지만 서비스 Bean은 하나다. A 사용자의 요청이 `orderId`를 쓰고 B 사용자의 요청이 덮어쓰면, A가 B의 주문 번호를 보게 된다.

[이전 글]({{ site.baseurl }}/posts/servlet-thread-process/)에서 서블릿 객체 하나를 여러 요청이 공유하는 걸 콘솔 로그로 확인했다. 그때와 같은 구조다. Spring의 싱글톤 Bean도 "객체는 하나, 요청은 여러 개"다. 그래서 `PaymentService` 같은 Bean에는 `paymentInterface`처럼 **한 번 정해지면 바뀌지 않는 협력 객체**만 필드로 두고, 요청마다 달라지는 값은 메서드 매개변수나 DTO로 주고받는다.

## 정리

- `new`로 구현체를 직접 만들면 구현체 교체가 서비스 코드 수정으로 번진다(OCP 위반).
- 인터페이스로 모양을 맞추고, 객체 생성과 연결은 IoC 컨테이너(`@Configuration` + `@Bean`)에 맡긴다.
- `@Configuration` 클래스는 CGLIB 프록시라서 `@Bean` 메서드를 여러 번 호출해도 같은 싱글톤을 돌려준다.
- Bean은 기본이 싱글톤이다. 프로토타입은 꺼낼 때마다 새로 만든다. 두 결과가 똑같다면 스코프 설정을 의심한다.
- 싱글톤 Bean에 요청마다 바뀌는 상태를 두면 모든 요청이 그 값을 공유한다.

## 더 학습하면 좋은 개념

- **싱글톤 안의 프로토타입** — 프로토타입 Bean을 싱글톤 Bean에 주입하면 주입 시점에 한 번만 만들어진다. 매번 새로 받으려면 `ObjectProvider`나 메서드 주입을 써야 한다.
- **`@Configuration(proxyBeanMethods = false)`** — 프록시를 끄는 옵션이다. 끄면 `@Bean` 메서드를 직접 호출할 때마다 정말 `new`가 실행된다. Spring Boot 자동 설정에서 자주 보인다.
- **웹 스코프(`request`, `session`)** — 요청 하나, 세션 하나 동안만 사는 Bean이다. 요청마다 다른 값을 Bean에 담아야 할 때의 공식적인 방법이다.
- **Bean 생명주기 콜백(`@PostConstruct`, `@PreDestroy`)** — 컨테이너가 Bean을 만들고 없애는 시점에 끼어드는 방법이다. 프로토타입 Bean에는 소멸 콜백이 호출되지 않는다는 차이도 함께 볼 만하다.

## 참고 자료

- [Spring Framework Reference - Introduction to the Spring IoC Container and Beans](https://docs.spring.io/spring-framework/reference/core/beans/introduction.html)
- [Spring Framework Reference - Bean Scopes](https://docs.spring.io/spring-framework/reference/core/beans/factory-scopes.html)
- [Spring Framework Reference - Using the @Configuration annotation](https://docs.spring.io/spring-framework/reference/core/beans/java/configuration-annotation.html)
