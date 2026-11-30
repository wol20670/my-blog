---
layout: post
title: "비어 있던 TODO 두 개: equals 없는 UserDetails와 걸리지 않은 @PreAuthorize"
date: 2026-11-06 11:39:00 +0900
description: "Spring Security 실습에서 URL 단위 권한(authorizeHttpRequests), 메서드 단위 권한(@PreAuthorize), 한 계정 동시 접속 1개 제한(maximumSessions)을 설정했다. TODO를 다 채운 줄 알았는데 두 개가 비어 있었다. 그 결과 USER 계정이 'ADMIN 권한 확인 완료!' 화면을 봤고, 같은 계정이 두 브라우저에서 동시에 로그인했고, 관리자 화면의 활성 사용자 수는 실제 2명을 4명으로 셌다. 에러는 하나도 나지 않았다. 두 TODO를 채워 다시 실행한 결과까지 정리했다."
categories: [Exploration]
tags: [java, spring, spring-security, authorization, session]
---

## 들어가며

[폼 로그인 글]({{ site.baseurl }}/posts/spring-security-form-login-fail-handler/)에 이어서, 같은 실습의 **로그인 이후**를 정리한다. 로그인한 사용자가 어디까지 들어갈 수 있는지(인가), 한 계정으로 몇 군데서 동시에 접속할 수 있는지(세션 관리)다.

이 실습은 `// TODO`를 채우는 방식이었다. 나는 TODO를 다 채웠다고 생각했다. 정리하면서 실제로 요청을 보내 보니 두 개가 비어 있었다. 그런데 앱은 아무 에러 없이 잘 돌아갔다. 이 글은 그 **조용한 실패**에 대한 기록이다.

> 앞 글과 마찬가지로, 정리할 때는 복사본에서 DB만 H2 인메모리로 바꿔 실행했다.

## URL 단위 권한: 기대대로 동작했다

```java
http.authorizeHttpRequests(auth -> {
    auth.requestMatchers("/auth/login", "/user/signup", "/auth/fail", "/").permitAll();
    auth.requestMatchers("/admin/*").hasAnyAuthority("ADMIN");
    auth.requestMatchers("/user/*").hasAnyAuthority("USER", "ADMIN");
    auth.anyRequest().authenticated();
})
```

위에서부터 순서대로 검사하고, 처음 일치한 규칙을 적용한다. `alice`(USER)로 로그인해서 확인했다.

| 요청 | 비로그인 | `alice` (USER) |
|------|----------|----------------|
| `/user/page` | 302 → `/auth/login` | 200 |
| `/admin/page` | 302 → `/auth/login` | **403** |

로그인하지 않았으면 로그인 페이지로 보내고(인증 필요), 로그인은 했지만 권한이 없으면 403(인가 실패)이다. 두 경우를 다르게 처리하는 것까지 기대대로였다.

## 비어 있던 TODO 1: `@PreAuthorize`가 걸리지 않았다

URL 규칙 말고, 메서드에 직접 권한을 다는 방식도 실습에 있었다.

```java
// IndexController
@GetMapping("/method/admin")
// TODO @PreAuthorize 로 ADMIN 만 호출 가능하도록 막아보자.
@ResponseBody
public String methodAdmin() {
    return "ADMIN 권한 확인 완료! (@PreAuthorize 통과)";
}
```

```java
// SecurityConfig
@Configuration
@EnableWebSecurity
// TODO [메서드 권한] @EnableMethodSecurity 를 추가해서 핸들러 메서드의 @PreAuthorize 가 동작하도록 해보자.
public class SecurityConfig { ... }
```

두 TODO가 모두 주석 그대로 남아 있었다. `alice`(USER)로 `/method/admin`을 요청했다.

```text
GET /method/admin  (alice, USER)
200
ADMIN 권한 확인 완료! (@PreAuthorize 통과)
```

USER가 **"ADMIN 권한 확인 완료"** 화면을 받았다. `/method/*`에는 URL 규칙이 없으니 `anyRequest().authenticated()`, 즉 "로그인만 하면 통과"가 적용된 것이다. 메서드 단위 검사는 애초에 없었다. 반환 문자열이 성공 메시지라서, 화면만 보면 권한 검사를 통과한 것처럼 읽힌다.

두 줄을 채웠다.

```java
@EnableWebSecurity
@EnableMethodSecurity           // @PreAuthorize를 해석하는 AOP를 켠다
public class SecurityConfig { ... }

@GetMapping("/method/admin")
@PreAuthorize("hasAuthority('ADMIN')")
@ResponseBody
public String methodAdmin() { ... }

@GetMapping("/method/user")
@PreAuthorize("hasAnyAuthority('USER', 'ADMIN')")
@ResponseBody
public String methodUser() { ... }
```

```text
GET /method/admin  (alice, USER) → 403
GET /method/user   (alice, USER) → 200 USER 또는 ADMIN 권한 확인 완료! (@PreAuthorize 통과)
```

`@PreAuthorize`는 [AOP 글]({{ site.baseurl }}/posts/spring-aop-around-exception-wrapping/)에서 본 프록시 방식으로 동작한다. `@EnableMethodSecurity`가 그 프록시를 만드는 스위치다. 스위치가 꺼져 있으면 `@PreAuthorize`는 **그냥 붙어 있기만 한 어노테이션**이다. 컴파일러도 Spring도 아무 경고를 하지 않는다. 이번에는 `@PreAuthorize`조차 안 달려 있었지만, 달려 있었어도 결과는 같았다.

## 비어 있던 TODO 2: 같은 계정이 두 곳에서 로그인됐다

세션 설정은 이렇게 채웠다.

```java
.sessionManagement(session -> {
    session.maximumSessions(1).sessionRegistry(sessionRegistry);   // 한 계정 당 동시 접속 1개
    session.invalidSessionUrl("/");
})
```

`alice`로 브라우저 A에서 로그인하고, 브라우저 B에서 또 로그인했다. 그다음 A로 다시 요청했다.

```text
A: 로그인 → /user/page 200
B: 로그인 → /user/page 200
A: /user/page → 200       ← 아직 살아 있다
```

동시 접속이 1개로 제한되지 않았다. 관리자 화면의 "현재 활성 사용자 수"도 이상했다. 그때까지 로그인한 사람은 `alice`(세 번)와 `admin`(한 번), 두 명이었다.

```text
현재 활성 사용자 수: 4
```

### 원인: 같은 사람을 같은 사람으로 알아보지 못했다

`AuthDetails` 맨 아래에 TODO 두 줄이 그대로 있었다.

```java
// TODO equals(Object o) 오버라이딩 : userId(getUsername()) 가 같으면 같은 사용자
// TODO hashCode() 오버라이딩 : userId(getUsername()) 기준으로 생성 (Objects.hash 활용)
```

그 바로 위 주석에 이유가 이미 적혀 있었다.

> Spring Security의 SessionRegistry는 내부적으로 Map 형태로 사용자를 관리한다. 같은 사용자라도 로그인할 때마다 새로운 AuthDetails 객체가 생성되므로 기본 Object.equals()(주소값 비교)를 쓰면 서로 다른 사용자로 인식된다. → 동시 접속 제한(maximumSessions), 활성 사용자 수 계산이 틀어진다.

`SessionRegistry`는 "사용자(principal) → 그 사용자의 세션 목록"을 `Map`으로 들고 있다. 로그인할 때마다 `loadUserByUsername()`이 `new AuthDetails(...)`를 만든다. `equals`/`hashCode`가 없으면 `Map`은 주소값으로 비교하니, 같은 `alice`의 세 번째 로그인도 **새로운 사용자**로 등록된다. 사용자마다 세션이 하나씩이니 "1개 제한"에 걸리지 않고, 활성 사용자는 로그인 횟수만큼 세어진다.

[JPA 영속성 컨텍스트 글]({{ site.baseurl }}/posts/jpa-persistence-context-dirty-checking/)에서 본 "같은 행인데 다른 객체" 문제와 같은 모양이다. 거기서는 영속성 컨텍스트가 동일성을 보장해 줬다. 여기서는 내가 `equals`로 **"무엇이 같으면 같은 사람인가"**를 정해 줘야 한다.

### 채운 뒤

```java
@Override
public boolean equals(Object o) {
    if (this == o) return true;
    if (!(o instanceof AuthDetails that)) return false;
    return Objects.equals(getUsername(), that.getUsername());
}

@Override
public int hashCode() {
    return Objects.hash(getUsername());
}
```

같은 순서로 다시 실행했다.

```text
A: 로그인 → /user/page 200
B: 로그인 → /user/page 200
A: /user/page → This session has been expired (possibly due to multiple concurrent logins being attempted as the same user).
```

B가 로그인하는 순간 A 세션이 만료됐다. `maximumSessions(1)`의 기본 동작은 **먼저 로그인한 세션을 끊는 것**이다. 활성 사용자 수도 `alice`, `admin` 두 명으로 `2`가 나왔다.

A가 받은 영어 문장은 Security의 기본 만료 응답이다. 설정에 있던 `invalidSessionUrl("/")`은 "세션 ID가 유효하지 않을 때"용이라서, "다른 곳에서 로그인해 만료된 세션"에는 적용되지 않는다. 만료 시 이동할 페이지는 `maximumSessions(1).expiredUrl(...)`로 따로 지정해야 한다.

## 왜 둘 다 조용했을까

두 TODO의 공통점은 **빠져 있어도 아무것도 깨지지 않는다**는 것이다.

| 빠진 것 | 컴파일 | 실행 | 실제 결과 |
|---------|--------|------|-----------|
| `@EnableMethodSecurity`, `@PreAuthorize` | 통과 | 정상 | USER가 ADMIN 기능 호출 |
| `equals`/`hashCode` | 통과 | 정상 | 동시 접속 무제한, 활성 사용자 수 부풀려짐 |

보안 설정의 실패는 대부분 이런 식이다. 기능이 안 되면 바로 알 수 있다. 하지만 **막아야 할 것을 못 막는** 실패는, 막혀야 할 요청을 일부러 보내 보기 전까지 드러나지 않는다. 이번에도 ADMIN 계정이나 브라우저 하나로만 확인했다면 끝까지 몰랐을 것이다.

그래서 보안 설정을 확인할 때는 "되는지"보다 **"안 되어야 할 게 안 되는지"**를 먼저 본다.

- 권한 없는 계정으로 관리자 URL/메서드 → 403이 나오는가
- 같은 계정 두 번째 로그인 → 첫 번째 세션이 끊기는가
- 로그인 안 한 상태 → 로그인 페이지로 가는가

## 정리

- URL 단위 권한은 `authorizeHttpRequests`에서 위에서부터 첫 일치 규칙으로 검사한다. 비로그인은 로그인 페이지로(302), 권한 부족은 403이다.
- `@PreAuthorize`는 `@EnableMethodSecurity`가 있어야 동작한다. 없으면 경고 없이 무시된다.
- `maximumSessions`와 `SessionRegistry`는 principal을 `Map` 키로 쓴다. `UserDetails` 구현체에 `equals`/`hashCode`가 없으면 같은 사용자를 다른 사용자로 본다.
- 동시 접속 제한의 기본 동작은 먼저 로그인한 세션 만료다. 만료 시 이동 페이지는 `expiredUrl`로 정한다.
- 보안 설정은 "막혀야 할 요청"을 직접 보내서 확인한다. 빠져도 에러가 나지 않는다.

## 더 학습하면 좋은 개념

- **`maxSessionsPreventsLogin(true)`** — 기본값과 반대로, 이미 로그인된 세션이 있으면 **새 로그인을 막는** 옵션이다. "다른 기기에서 로그아웃하고 다시 시도하세요" 같은 정책에 쓴다.
- **CSRF 보호** — 이번 실습은 학습 목적으로 `csrf().disable()`을 했다. 세션 쿠키 기반 인증에서는 반드시 켜야 한다. 타임리프의 `th:action`이 CSRF 토큰을 자동으로 넣어 주는 원리와 함께 볼 만하다.
- **`@AuthenticationPrincipal`** — `UserController`에 주석으로 남아 있던 예시다. 작성자 같은 정보를 hidden input이 아니라 서버의 인증 정보에서 꺼내야 조작을 막을 수 있다.
- **세션 vs JWT** — 이번 모듈의 동시 접속 제한, 강제 로그아웃은 서버가 세션을 들고 있어서 가능했다. 토큰 기반에서는 같은 기능을 어떻게 만드는지 비교하면 두 방식의 트레이드오프가 보인다.

## 참고 자료

- [Spring Security Reference - Authorize HttpServletRequests](https://docs.spring.io/spring-security/reference/servlet/authorization/authorize-http-requests.html)
- [Spring Security Reference - Method Security](https://docs.spring.io/spring-security/reference/servlet/authorization/method-security.html)
- [Spring Security Reference - Session Management (Concurrent Session Control)](https://docs.spring.io/spring-security/reference/servlet/authentication/session-management.html)
- [Java SE 21 API - Object.equals / hashCode 계약](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Object.html#equals(java.lang.Object))
