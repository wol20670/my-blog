---
layout: post
title: "로그인 실패 메시지가 남의 것으로 바뀌었다: 폼 로그인 흐름과 싱글톤 실패 핸들러"
date: 2026-11-06 11:38:00 +0900
description: "Spring Security 세션 로그인 실습에서 UserDetailsService, UserDetails, PasswordEncoder, 성공·실패 핸들러를 채워 넣었다. 다시 실행해 보니 '존재하지 않는 아이디' 분기는 한 번도 타지 않았고, 잠긴 계정은 올바른 비밀번호로도 잠김 메시지를 받았다. 그리고 잠긴 계정 요청과 없는 아이디 요청을 동시에 섞어 보내자 600건 중 10건 넘게 서로의 실패 메시지를 받았다. 싱글톤 실패 핸들러의 필드를 요청마다 바꾸던 setDefaultFailureUrl이 원인이었다."
categories: [Exploration]
tags: [java, spring, spring-security, authentication, singleton]
mermaid: true
---

## 들어가며

JPA 다음은 Spring Security였다. 첫 모듈은 **세션 기반 폼 로그인**이다. 실습은 뼈대가 주어지고 `// TODO` 자리를 채우는 방식이었다. 회원가입, 로그인, 로그인 실패 횟수 누적과 계정 잠금, 로그인 로그 저장까지 들어 있다.

TODO를 채우고 로그인이 되는 걸 확인한 뒤 넘어갔었다. 이번에 정리하면서 실패 시나리오를 하나씩, 그리고 **여러 요청을 동시에** 보내 봤다. 그러다 실패 메시지가 다른 사람의 것으로 바뀌는 현상을 만났다.

> 실습은 MySQL을 쓰는데, 정리할 때는 로컬 MySQL을 켤 수 없었다. 그래서 복사본에서 DB만 H2 인메모리로 바꿔 실행했다. Security 설정과 코드는 그대로다.

## 로그인 요청은 컨트롤러에 오지 않는다

`AuthController`에는 `GET /auth/login`(로그인 화면)만 있고 `POST /auth/login`은 없다. 수업 주석의 표현대로 "Security 필터가 가로챈다".

```java
.formLogin(login -> {
    login.loginPage("/auth/login");           // GET: 로그인 화면 (컨트롤러)
    login.usernameParameter("user");          // input name="user"
    login.passwordParameter("pass");          // input name="pass"
    login.successHandler(authSuccessHandler);
    login.failureHandler(authFailHandler);
})
```

[MVC 인터셉터 글]({{ site.baseurl }}/posts/spring-mvc-exception-handler-interceptor/)에서 필터는 `DispatcherServlet`보다 앞에 있다고 정리했다. Security는 그 **필터 체인** 안에서 동작한다. 그래서 로그인 POST는 컨트롤러까지 가지 않고 필터에서 처리가 끝난다.

```mermaid
sequenceDiagram
    participant B as 브라우저
    participant F as Security 필터
    participant AS as AuthService<br/>(UserDetailsService)
    participant P as PasswordEncoder
    participant H as 성공/실패 핸들러
    B->>F: POST /auth/login (user, pass)
    F->>AS: loadUserByUsername(user)
    AS-->>F: AuthDetails (UserDetails)
    F->>F: isAccountNonLocked() 등 계정 상태 검사
    F->>P: matches(입력 pass, DB 해시)
    alt 성공
        F->>F: 세션에 Authentication 저장
        F->>H: AuthSuccessHandler
    else 실패
        F->>H: AuthFailHandler (예외 타입으로 원인 구분)
    end
    H-->>B: 302 redirect
```

내가 채운 건 세 부분이다.

```java
// ① 아이디로 회원을 "조회"만 한다. 비밀번호 비교는 Security가 한다.
@Override
public UserDetails loadUserByUsername(String username) {
    LoginUserDTO loginUser = memberService.findByUsername(username);
    if (Objects.isNull(loginUser)) {
        throw new UsernameNotFoundException("회원정보가 존재하지 않습니다!");
    }
    return new AuthDetails(loginUser);   // 이 객체가 세션에 저장된다
}

// ② Security가 판단에 쓰는 값을 내 DTO에서 꺼내 준다
public class AuthDetails implements UserDetails {
    public String getPassword() { return loginUserDTO.getPassword(); }   // BCrypt 해시
    public String getUsername() { return loginUserDTO.getUserId(); }
    public boolean isAccountNonLocked() { return !loginUserDTO.isAccountLocked(); }
    public Collection<? extends GrantedAuthority> getAuthorities() { ... }  // "USER,ADMIN" → 권한 목록
}

// ③ 실패 원인을 예외 타입으로 구분해서 메시지를 만든다
if (exception instanceof BadCredentialsException) {
    errorMessage = "아이디가 존재하지 않거나 비밀번호가 일치하지 않습니다.";
    memberService.incrementLoginFailCount(username);   // 5회면 잠금
} else if (exception instanceof LockedException) {
    errorMessage = "계정이 잠겨있습니다. 관리자에게 문의하세요.";
} else if (exception instanceof UsernameNotFoundException) {
    errorMessage = "존재하지 않는 아이디입니다.";
} ...
```

비밀번호는 회원가입 때 `BCryptPasswordEncoder.encode()`로 해시해서 저장한다. 로그인 때는 Security가 `matches(입력값, 저장된 해시)`로 비교한다. 내 코드에는 비밀번호를 비교하는 줄이 한 줄도 없다.

## 발견 1: "존재하지 않는 아이디입니다"는 한 번도 나오지 않았다

없는 아이디(`ghost`)와 있는 아이디의 틀린 비밀번호로 각각 로그인해 봤다. 실패 페이지로 redirect되는 URL의 `message`를 비교했다.

| 시도 | 실패 메시지 |
|------|-------------|
| 없는 아이디 `ghost` | 아이디가 존재하지 않거나 비밀번호가 일치하지 않습니다. (실패 횟수: 누적) |
| `alice` + 틀린 비밀번호 | 아이디가 존재하지 않거나 비밀번호가 일치하지 않습니다. (실패 횟수: 누적) |

`AuthService`는 분명히 `UsernameNotFoundException`을 던진다. 그런데 실패 핸들러에는 `BadCredentialsException`으로 도착했다.

Security의 인증 처리기(`DaoAuthenticationProvider`)는 기본값으로 `hideUserNotFoundExceptions = true`다. `UsernameNotFoundException`을 받으면 `BadCredentialsException`으로 **바꿔서** 던진다. 이유는 보안이다. "없는 아이디"와 "비밀번호 틀림"을 구분해서 알려 주면, 공격자가 로그인 화면만으로 어떤 아이디가 가입되어 있는지 알아낼 수 있다(계정 열거 공격). 그래서 실패 핸들러의 `UsernameNotFoundException` 분기는 기본 설정에서는 실행되지 않는다.

덤으로, 없는 아이디에도 "(실패 횟수: 누적)"이 붙는다. 실제로는 `ifPresent`라서 아무 카운트도 올라가지 않는다. 메시지가 사실과 다르니, 이 문구는 빼는 게 맞다.

## 발견 2: 잠긴 계정은 비밀번호가 맞아도 들어올 수 없다

`bob` 계정으로 틀린 비밀번호를 6번 보낸 뒤, 올바른 비밀번호로 로그인해 봤다.

| 시도 | 결과 메시지 |
|------|-------------|
| 틀림 1~5회 | 아이디가 존재하지 않거나 비밀번호가 일치하지 않습니다. |
| 틀림 6회 | **계정이 잠겨있습니다.** 관리자에게 문의하세요. |
| **올바른 비밀번호** | **계정이 잠겨있습니다.** 관리자에게 문의하세요. |

5번째 실패에서 `increaseLoginFailCount()`가 `isAccountLocked = true`로 바꿨다. 6번째부터는 `LockedException`이다. 올바른 비밀번호도 막힌다. Security가 **비밀번호를 비교하기 전에** `isAccountNonLocked()` 같은 계정 상태를 먼저 검사하기 때문이다. 잠긴 계정이면 비밀번호가 맞는지 확인할 필요도 없이 거절한다.

`AuthSuccessHandler`의 `resetLoginFailCount()`는 실패 횟수만 0으로 돌린다. 잠금은 풀지 않는다. 잠긴 계정은 성공 핸들러까지 올 수 없으니, 잠금 해제는 관리자 기능 같은 별도 경로가 필요하다.

## 발견 3: 동시에 실패하면 서로의 메시지를 받는다

실패 핸들러의 마지막 부분은 TODO 안내대로 작성했다.

```java
errorMessage = URLEncoder.encode(errorMessage, "UTF-8");
setDefaultFailureUrl("/auth/fail?message=" + errorMessage);
super.onAuthenticationFailure(request, response, exception);
```

`setDefaultFailureUrl()`로 이동할 URL을 정하고, 부모 메서드가 그 URL로 redirect한다. 혼자 로그인해 볼 때는 문제가 없었다.

그런데 `AuthFailHandler`는 `@Component`, 즉 **싱글톤 Bean**이다. `setDefaultFailureUrl()`은 메서드처럼 보이지만 실제로는 부모 클래스의 **필드**를 바꾼다. 모든 실패 요청이 핸들러 객체 하나의 필드 하나를 번갈아 덮어쓰는 구조다. [IoC 글]({{ site.baseurl }}/posts/spring-ioc-container-bean-scope/)에서 "싱글톤 Bean에 요청마다 바뀌는 상태를 두면 모든 요청이 그 값을 공유한다"고 정리했던 바로 그 상황이다.

정말 섞이는지 확인해 봤다. 미리 잠가 둔 `carol`(→ "계정이 잠겨있습니다")과 없는 아이디 `ghost`(→ "아이디가 존재하지 않거나…")의 로그인 실패 요청을 300개씩 섞어 **동시에 64개씩** 보냈다. 그리고 각 응답이 자기 메시지를 받았는지 셌다.

| 라운드 | ghost → ghost 메시지 | ghost → **잠김 메시지** | carol → **ghost 메시지** | carol → carol 메시지 |
|--------|-----|-----|-----|-----|
| 1 | 292 | **8** | **11** | 289 |
| 2 | 295 | **5** | **10** | 290 |
| 3 | 298 | **2** | **9** | 291 |

매 라운드 600건 중 11~19건이 **다른 사람의 실패 메시지**를 받았다. 요청 A가 필드에 URL을 쓰고, 부모 메서드가 그 필드를 읽기 직전에 요청 B가 덮어쓴 것이다.

```text
스레드 A (carol): setDefaultFailureUrl("...계정이 잠겨있습니다")
스레드 B (ghost): setDefaultFailureUrl("...아이디가 존재하지 않거나")   ← 덮어씀
스레드 A (carol): super.onAuthenticationFailure()  → 필드를 읽음 → ghost의 메시지로 redirect
```

지금은 메시지 문구가 바뀌는 정도다. 하지만 같은 패턴으로 사용자별 URL이나 토큰을 필드에 담았다면 남의 정보가 다른 사람에게 가는 사고가 된다.

### 고친 버전

필드를 바꾸지 않고, 이번 요청의 URL로 바로 redirect하면 된다.

```java
errorMessage = URLEncoder.encode(errorMessage, "UTF-8");
getRedirectStrategy().sendRedirect(request, response, "/auth/fail?message=" + errorMessage);
```

URL은 지역 변수에만 있다. 지역 변수는 스레드마다 따로라서 섞일 수 없다. 같은 테스트를 다시 돌렸다.

| 라운드 | ghost → ghost | ghost → 잠김 | carol → ghost | carol → carol |
|--------|-----|-----|-----|-----|
| 1 | 300 | 0 | 0 | 300 |
| 2 | 300 | 0 | 0 | 300 |
| 3 | 300 | 0 | 0 | 300 |

1,800건 모두 자기 메시지를 받았다.

## 정리

- 폼 로그인 POST는 컨트롤러가 아니라 Security 필터가 처리한다. 나는 회원 조회(`UserDetailsService`)와 정보 포장(`UserDetails`)만 맡고, 비밀번호 비교는 Security가 한다.
- `UsernameNotFoundException`은 기본 설정에서 `BadCredentialsException`으로 바뀐다. "없는 아이디"를 따로 알려 주지 않는 게 의도된 보안 동작이다.
- 계정 상태(`isAccountNonLocked` 등)는 비밀번호보다 먼저 검사된다. 잠긴 계정은 올바른 비밀번호로도 막힌다.
- 핸들러는 싱글톤이다. `setDefaultFailureUrl()`처럼 필드를 바꾸는 메서드를 요청마다 호출하면 동시 요청끼리 값이 섞인다. 실제로 600건 중 최대 19건이 섞였다.
- 요청마다 다른 값은 지역 변수로 다루고, `getRedirectStrategy().sendRedirect()`로 바로 보낸다.

## 더 학습하면 좋은 개념

- **`SecurityFilterChain`의 필터 순서** — `UsernamePasswordAuthenticationFilter`, `SecurityContextHolderFilter`, `ExceptionTranslationFilter` 같은 필터가 어떤 순서로 동작하는지 알면, 로그인·인가·예외가 각각 어디서 처리되는지 그릴 수 있다.
- **`SecurityContextHolder`와 `ThreadLocal`** — 이번 버그의 반대편이다. Security는 요청마다 다른 인증 정보를 **스레드별 저장소**에 담아서 싱글톤 Bean에서도 안전하게 꺼내 쓴다.
- **BCrypt의 솔트와 strength** — 같은 비밀번호도 저장할 때마다 해시가 다르다. 그런데도 `matches()`가 비교할 수 있는 이유, 그리고 cost 값이 로그인 시간에 주는 영향을 알아 두면 좋다.
- **로그인 시도 제한의 다른 방식** — 계정 잠금은 공격자가 남의 계정을 일부러 잠글 수 있다는 약점이 있다. IP 기반 제한, 점진적 지연, CAPTCHA와 비교해 볼 만하다.

## 참고 자료

- [Spring Security Reference - Form Login](https://docs.spring.io/spring-security/reference/servlet/authentication/passwords/form.html)
- [Spring Security Reference - DaoAuthenticationProvider](https://docs.spring.io/spring-security/reference/servlet/authentication/passwords/dao-authentication-provider.html)
- [Spring Security Reference - Password Storage (BCrypt)](https://docs.spring.io/spring-security/reference/features/authentication/password-storage.html)
- [Spring Security API - SimpleUrlAuthenticationFailureHandler](https://docs.spring.io/spring-security/reference/api/java/org/springframework/security/web/authentication/SimpleUrlAuthenticationFailureHandler.html)
- [OWASP - Authentication Cheat Sheet (계정 열거, 계정 잠금)](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
