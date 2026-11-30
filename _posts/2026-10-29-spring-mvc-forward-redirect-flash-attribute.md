---
layout: post
title: "redirect하면 Model은 사라지고, flash 값은 세션을 타고 딱 한 번 살아남는다"
date: 2026-10-29 10:56:00 +0900
description: "Spring MVC에서 뷰를 반환하는 방법(String, void, ModelAndView)과 forward, redirect의 차이를 배웠다. 실습 코드를 다시 빌드하니 같은 시그니처의 redirect 메서드가 두 개라 컴파일조차 되지 않았다. 고쳐서 실행하며 redirect 뒤에 Model 값이 사라지는 것, RedirectAttributes의 flash 값이 JSESSIONID 세션을 타고 다음 요청에서 한 번만 보이는 것, 그리고 회원가입 뒤 redirect가 새로고침 중복 실행을 막는 이유(PRG)를 확인했다."
categories: [Exploration]
tags: [spring, spring-mvc, redirect, session, flash-attribute]
mermaid: true
---

## 들어가며

MVC 둘째 날 첫 주제는 **뷰 리졸버**였다. 컨트롤러가 돌려준 값을 어떤 화면으로 바꿀지 정하는 단계다. 수업 메모에는 뷰를 반환하는 방법이 세 가지로 정리되어 있었다.

1. 반환 타입 `void`: 요청 URL이 곧 뷰 경로가 된다.
2. 반환 타입 `String`: 반환한 문자열이 뷰 경로가 된다.
3. 반환 타입 `ModelAndView`: `setViewName("...")`의 문자열이 뷰 경로가 된다.

그리고 그 문자열 앞에 `redirect:`를 붙이면 forward 대신 redirect가 된다. 이 글은 forward와 redirect가 **데이터 전달**에서 어떻게 다른지 실행 결과로 정리한 기록이다.

## 시작하기도 전에: 컴파일이 안 됐다

정리하려고 실습 프로젝트를 다시 빌드했더니 바로 에러가 났다.

```text
ResolverController.java:65: error: method redirect(RedirectAttributes) is already defined in class ResolverController
    public String redirect(RedirectAttributes rttr) {
                  ^
1 error
```

`/string-redirect`와 `/string-redirect-attr` 두 핸들러를 만들면서 첫 번째 메서드를 복사했다. 그런데 메서드 이름과 매개변수를 그대로 둬서 같은 시그니처의 메서드가 두 개가 됐다. URL 매핑이 달라도 자바 입장에서는 그냥 중복 메서드다. 내용도 둘 다 `addFlashAttribute`로 똑같았다.

`main.html`의 버튼 문구를 보면 원래 의도가 보인다.

```html
<h3>문자열로 redirect 하기</h3>
<button onclick="location.href='string-redirect'">문자열로 뷰 반환하면서 redirect</button>

<h3>문자열로 redirect 하면서 값을 유지하기!</h3>
<button onclick="location.href='string-redirect-attr'">... redirect && flashAttribute</button>
```

첫 번째는 "그냥 redirect하면 값이 사라진다", 두 번째는 "flash로 값을 유지한다"를 보여 주려던 것이다. 그래서 이 의도대로 고쳐서 비교했다.

```java
@GetMapping("/string-redirect")
public String redirect(Model model) {
    System.out.println("회원가입 완료!!!!");
    model.addAttribute("flashMessage", "MODEL-VALUE");   // Model에 담고 redirect
    return "redirect:/";
}

@GetMapping("/string-redirect-attr")
public String redirectAttr(RedirectAttributes rttr) {    // 이름 변경
    System.out.println("회원가입 완료!!!!");
    rttr.addFlashAttribute("flashMessage", "FLASH-VALUE");
    return "redirect:/";
}
```

도착 페이지(`/` → `main.html`)는 `<h3 th:text="${flashMessage}"></h3>`로 값을 출력한다. 값이 구분되도록 영문 표시값을 넣었다.

## forward: 요청 하나 안에서 끝난다

```java
@GetMapping("/string")
public String stringView(Model model) {
    model.addAttribute("forwardMessage", "문자열로 View 반환");
    return "result";
}
```

```text
GET /string
HTTP/1.1 200
<h3>문자열로 View 반환</h3>
```

forward는 서버 **안에서** 요청을 템플릿으로 넘긴다. 브라우저 입장에서는 요청 하나, 응답 하나다. 주소창도 `/string` 그대로다. `Model`은 이 요청 하나 동안 살아 있으니 템플릿에서 값을 꺼낼 수 있다.

## redirect + Model: 값이 사라진다

```text
GET /string-redirect
HTTP/1.1 302
Location: http://localhost:8080/

GET /          (브라우저가 Location을 보고 다시 요청)
<h3></h3>
```

redirect는 서버가 "이 주소로 다시 요청하세요"라는 **302 응답**을 보내고, 브라우저가 **새 요청**을 보내는 방식이다. `Model`은 첫 번째 요청의 것이다. 두 번째 요청에는 새 `Model`이 만들어지니 `MODEL-VALUE`는 없다. 수업 메모 그대로다.

> redirect 시에는 2번의 요청이 발생한다. 그렇기 때문에 최초에 model에 담아둔 값은 재요청 시 소멸이 된다.

`Location` 헤더에도 값이 붙지 않았다. Spring 6부터는 redirect할 때 `Model`의 값을 쿼리스트링으로 옮겨 주지 않는다.

## redirect + flash: 세션을 타고 한 번만

이번엔 flash 버전이다. 쿠키를 저장하면서 요청을 이어 보냈다.

```text
GET /string-redirect-attr
HTTP/1.1 302
Set-Cookie: JSESSIONID=3B1C9054...; Path=/; HttpOnly
Location: http://localhost:8080/;jsessionid=3B1C9054...

GET /          (쿠키 포함)
<h3>FLASH-VALUE</h3>

GET /          (새로고침)
<h3></h3>
```

세 가지가 보인다.

1. **첫 응답에서 `JSESSIONID` 쿠키가 생겼다.** flash 값은 세션에 저장된다. 그래서 세션이 없던 클라이언트에게 세션을 새로 만들어 줬다. `Location`에 `;jsessionid=`가 붙은 건 브라우저가 쿠키를 지원하는지 아직 모르는 첫 응답이라 URL에도 세션 ID를 실어 보낸 것이다.
2. **다음 요청에서 값이 보였다.** 같은 `JSESSIONID`를 들고 온 요청이라 세션에서 flash 값을 꺼내 `Model`에 넣어 줬다.
3. **새로고침하면 사라졌다.** flash 값은 한 번 꺼내면 세션에서 지워진다. 그래서 "flash"(잠깐 반짝)다.

쿠키를 저장하지 않고 같은 흐름을 보내 보니 도착 페이지에서 값이 비어 있었다. 세션을 이어 주는 쿠키가 없으면 flash도 전달되지 않는다.

```mermaid
sequenceDiagram
    participant B as 브라우저
    participant S as 서버
    participant SS as 세션 저장소
    B->>S: GET /string-redirect-attr
    S->>SS: flashMessage 저장
    S-->>B: 302 Location: / + Set-Cookie: JSESSIONID
    B->>S: GET / (Cookie: JSESSIONID)
    SS-->>S: flashMessage 꺼내고 삭제
    S-->>B: 200 <h3>FLASH-VALUE</h3>
    B->>S: GET / (새로고침)
    S-->>B: 200 <h3></h3>
```

메모에는 "redirect 시 전달할 값이 있다면 session과 cookie를 사용해야 한다. Spring에서는 RedirectAttributes를 제공한다"고 적었다. 실행해 보니 `RedirectAttributes`는 세션을 대체하는 게 아니었다. **세션 위에서, 한 번 쓰고 지우는 일을 대신해 주는 도구**였다. [이전 글]({{ site.baseurl }}/posts/servlet-cookie-session-filter/)에서 정리한 "쿠키는 번호표, 세션은 서버의 보관함" 구조가 여기서 그대로 쓰인다.

## 그런데 왜 굳이 redirect할까

forward로 결과 화면을 바로 보여 주면 값 전달도 쉽고 요청도 하나다. 굳이 redirect를 쓰는 이유는 실습 코드의 주석에 있었다.

```java
/* 가정 1. 해당 메서드 내부에서 회원가입이 로직 수행 */
// service.registMember(); insert
System.out.println("회원가입 완료!!!!");
```

이 로그가 몇 번 찍히는지 세어 봤다.

| 흐름 | 요청 | "회원가입 완료" 실행 |
|------|------|----------------------|
| forward | `GET /string` → 새로고침 | **2회** |
| redirect | `GET /string-redirect-attr` → `/` 도착 → 새로고침 2번 | **1회** |

브라우저의 새로고침은 **마지막 요청을 다시 보내는 것**이다. forward 화면에서 마지막 요청은 회원가입을 처리한 그 요청이다. 그래서 새로고침하면 회원가입이 또 실행된다. 실제 `INSERT`였다면 같은 회원이 두 번 들어간다. 실제 폼은 POST라서 브라우저가 "양식 다시 제출" 경고를 띄우지만, 사용자가 확인을 누르면 똑같다.

redirect를 하면 마지막 요청이 결과 페이지(`GET /`)로 바뀐다. 새로고침해도 결과 페이지만 다시 불러온다. 이 패턴을 **PRG(Post/Redirect/Get)**라고 부른다. 처리는 POST로 하고, 결과는 redirect 후 GET으로 보여 준다.

PRG를 쓰면 "가입 완료!" 같은 메시지를 결과 페이지에 전달할 방법이 필요하다. `Model`은 redirect에서 사라지니, 한 번만 보여 주고 사라지는 flash 값이 딱 맞는다.

## 정리

| | forward | redirect + Model | redirect + flash |
|---|---|---|---|
| 요청 수 | 1 | 2 (302 → 재요청) | 2 |
| 주소창 | 처음 URL 그대로 | 새 URL | 새 URL |
| 값 전달 | `Model` 그대로 | **사라짐** | 세션 경유, 다음 요청 **1회만** |
| 새로고침 시 | 처리 로직 재실행 | 결과 페이지만 | 결과 페이지만, 값은 사라짐 |

- 뷰 이름 앞에 `redirect:`를 붙이면 302 응답 후 브라우저가 다시 요청한다.
- `RedirectAttributes.addFlashAttribute()`는 값을 세션에 잠깐 저장했다가 다음 요청에서 꺼내고 지운다. 그래서 세션 쿠키가 있어야 동작한다.
- 상태를 바꾸는 요청 뒤에는 redirect(PRG)로 새로고침 중복 실행을 막는다.
- URL 매핑이 달라도 자바 메서드 시그니처가 같으면 컴파일 에러다. 핸들러를 복사할 때는 메서드 이름도 바꾼다.

## 더 학습하면 좋은 개념

- **`addAttribute` vs `addFlashAttribute`** — `RedirectAttributes.addAttribute()`는 값을 세션이 아니라 쿼리스트링(`?id=3`)으로 붙인다. 새로고침해도 남아야 하는 값(예: 방금 만든 글의 id)에 쓴다.
- **HTTP 302 vs 303 vs 307** — 302는 역사적으로 브라우저마다 해석이 달랐다. "POST 뒤 GET으로 다시 요청하라"를 명확히 하는 303, 메서드를 유지하는 307의 차이를 알면 PRG가 더 정확히 이해된다.
- **세션 없는 환경의 메시지 전달** — 서버 여러 대로 늘리거나 JWT 기반 인증으로 가면 서버 세션에 기대는 flash가 그대로는 동작하지 않는다. 세션 저장소 공유(Spring Session)나 쿼리 파라미터 방식과 비교해 볼 만하다.

## 참고 자료

- [Spring Framework Reference - View Resolution / Redirecting to a URL](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-servlet/viewresolver.html)
- [Spring Framework Reference - Flash Attributes](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-methods/flash-attributes.html)
- [Spring Framework Reference - Redirect Attributes](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-methods/redirecting-passing-data.html)
- [MDN - Redirections in HTTP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Redirections)
