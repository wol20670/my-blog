---
layout: post
title: "에러 페이지는 떴는데 상태 코드는 200이었다: @ControllerAdvice와 인터셉터의 숨은 실패"
date: 2026-10-29 14:10:00 +0900
description: "MVC 둘째 날 @ExceptionHandler, @ControllerAdvice로 예외를 처리하고 HandlerInterceptor로 요청 처리 시간을 쟀다. 실습을 다시 띄워 보니 화면은 모두 기대대로 나왔지만 속은 달랐다. 전역 Default 예외 데모는 의도한 배열 예외가 아니라 매핑을 못 찾은 NoResourceFoundException을 잡고 있었고, 없는 URL까지 전부 200으로 응답했다. 인터셉터는 정적 파일 요청에서 매번 NullPointerException을 던지고 있었다. 각각의 원인과 고친 결과를 정리했다."
categories: [Exploration]
tags: [spring, spring-mvc, exception-handler, interceptor, http-status]
---

## 들어가며

MVC 둘째 날 오전 후반에는 **예외 처리**, 오후에는 **인터셉터**를 배웠다. 둘 다 컨트롤러의 핵심 로직 바깥에서 공통으로 끼어드는 장치다. [AOP 글]({{ site.baseurl }}/posts/spring-aop-around-exception-wrapping/)에서 본 횡단 관심사를 웹 요청 단위로 다루는 도구라고 보면 된다.

실습할 때는 버튼을 누르면 기대한 화면이 떴으니 다 된 줄 알았다. 이번에 정리하면서 `curl`로 **상태 코드와 서버 로그**까지 같이 보니 이야기가 달랐다.

## 예외 처리: 컨트롤러 안 → 전역

```java
@Controller
public class ExceptionTestController {

    @GetMapping("nullpointer")
    public String nullPointer() {
        String str = null;
        System.out.println(str.toLowerCase(Locale.ROOT));   // 고의로 NPE
        return "/";
    }

    @ExceptionHandler(NullPointerException.class)
    public String nullHandler(Model model, NullPointerException e) {
        model.addAttribute("key", e.getMessage());
        return "error/nullPointer";
    }
}
```

`@ExceptionHandler`는 **같은 컨트롤러 안에서** 난 예외만 잡는다. 다른 컨트롤러의 예외까지 잡으려면 `@ControllerAdvice` 클래스에 모은다.

```java
@ControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(NullPointerException.class)
    public String nullHandler(Model model, NullPointerException e) { ... }

    @ExceptionHandler(Exception.class)          // 나머지 전부
    public String defaultException(Model model, Exception e) {
        model.addAttribute("class", e.getClass());
        model.addAttribute("message", e.getMessage());
        return "error/default";
    }

    @GetMapping("global-default")
    public String anyException() {
        int[] iarr = new int[0];
        System.out.println(iarr[1]);            // ArrayIndexOutOfBoundsException 의도
        return "/";
    }
}
```

수업 메모에는 우선순위가 "같은 클래스 내부에 있는 핸들러 > 전역 핸들러"라고 적혀 있다.

## 발견 1: 의도한 예외가 아니라 "매핑 없음"을 잡고 있었다

index 페이지의 버튼 경로로 요청을 보내고 상태 코드와 화면 내용을 같이 봤다.

| 요청 | 상태 | 화면 |
|------|------|------|
| `/nullpointer` | 200 | 많이 놀라셨죠? … `Cannot invoke "String.toLowerCase…"` |
| `/userexception` | 200 | 많이 놀라셨죠? … 아프지 말자 우리 |
| `/global-nullpointer` | 200 | 많이 놀라셨죠? … `Cannot invoke "String.toLowerCase…"` |
| `/global-default` | 200 | Default 예외 페이지 — **`NoResourceFoundException`** … No static resource global-default |
| `/global-userexception` | 200 | Default 예외 페이지 — `NoResourceFoundException` |
| `/no-such-page` | 200 | Default 예외 페이지 — `NoResourceFoundException` |

위 세 줄은 기대대로다. 문제는 `/global-default`다. 화면은 "Default 예외 페이지"로 잘 떴다. 그런데 클래스 이름이 `ArrayIndexOutOfBoundsException`이 아니라 `NoResourceFoundException`이었다. **배열 코드는 실행된 적이 없다.**

원인은 `@GetMapping`을 둔 위치다. `@ControllerAdvice`는 `@Component`의 일종이지만 `@Controller`는 아니다. Spring MVC는 `@Controller`가 붙은 클래스에서만 `@GetMapping` 같은 요청 매핑을 찾는다. 그래서 `/global-default`는 등록되지 않은 URL이 됐다.

등록되지 않은 URL 요청은 마지막으로 정적 리소스 핸들러에게 간다. 여기서도 파일을 못 찾으면 Spring 6.1부터는 `NoResourceFoundException`을 던진다. 이 예외를 전역의 `@ExceptionHandler(Exception.class)`가 잡아서 Default 예외 페이지를 보여 줬다. **의도와 다른 경로로 같은 화면이 나와서** 데모가 동작하는 것처럼 보였던 것이다. 아직 핸들러를 만들지 않은 `/global-userexception`, 아예 없는 `/no-such-page`도 똑같이 처리됐다.

## 발견 2: 전부 200 OK였다

표의 상태 코드 열을 보면 예외든 없는 페이지든 **전부 200**이다.

`@ExceptionHandler`가 뷰 이름을 반환하면 Spring은 그걸 정상 응답처럼 렌더링한다. 상태 코드를 따로 지정하지 않으면 200이다. 사람이 브라우저로 볼 때는 "죄송합니다" 화면이 뜨니 차이를 못 느낀다. 하지만 상태 코드를 보는 쪽에서는 의미가 완전히 달라진다.

- 검색 엔진은 200인 "없는 페이지"를 정상 페이지로 수집한다.
- 모니터링 도구는 5xx 비율로 장애를 감지하는데, 서버 에러가 200으로 나가면 잡히지 않는다.
- `fetch`로 호출하는 프론트엔드는 상태 코드(`response.ok`)로 성공과 실패를 가른다([fetch와 상태 코드]({{ site.baseurl }}/posts/react-fetch-loading-error-state/)). 서버가 200을 주면 에러 화면 HTML을 정상 데이터로 받아 버린다.

### 고친 버전

두 가지를 고쳤다. 요청 매핑은 `@Controller`로 옮기고, 예외 핸들러에는 `@ResponseStatus`로 상태 코드를 붙였다. "없는 페이지"는 따로 잡아서 404로 분리했다.

```java
@Controller
public class GlobalTestController {
    @GetMapping("global-default")               // @ControllerAdvice에서 이동
    public String anyException() { ... }
}

@ControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(NullPointerException.class)
    @ResponseStatus(HttpStatus.INTERNAL_SERVER_ERROR)
    public String nullHandler(...) { ... }

    @ExceptionHandler(NoResourceFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public String notFound(...) { ... }

    @ExceptionHandler(Exception.class)
    @ResponseStatus(HttpStatus.INTERNAL_SERVER_ERROR)
    public String defaultException(...) { ... }
}
```

| 요청 | 상태 | 화면 |
|------|------|------|
| `/nullpointer` | 200 | 많이 놀라셨죠? (컨트롤러 안의 핸들러가 우선) |
| `/global-nullpointer` | **500** | 많이 놀라셨죠? |
| `/global-default` | **500** | **`ArrayIndexOutOfBoundsException`** … Index 1 out of bounds for length 0 |
| `/no-such-page` | **404** | `NoResourceFoundException` |

이제 `/global-default`가 의도한 배열 예외를 보여 주고, 상태 코드도 의미대로 나온다. `/nullpointer`만 여전히 200인 건 `ExceptionTestController` 안의 로컬 핸들러가 전역 핸들러보다 먼저 잡기 때문이다. 메모의 우선순위가 실제로 이렇게 확인된다. 로컬 핸들러에는 `@ResponseStatus`를 안 붙였다.

## 인터셉터: 핸들러 앞뒤에 끼어들기

오후에는 요청 처리 시간을 재는 인터셉터를 만들었다.

```java
@Component
public class TimerInterceptor implements HandlerInterceptor {

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        request.setAttribute("startTime", System.currentTimeMillis());
        return true;   // false면 핸들러까지 가지 않는다
    }

    @Override
    public void postHandle(HttpServletRequest request, HttpServletResponse response,
                           Object handler, @Nullable ModelAndView modelAndView) {
        long startTime = (long) request.getAttribute("startTime");
        modelAndView.addObject("interval", System.currentTimeMillis() - startTime);
    }
}
```

```java
@Configuration
public class WebConfig implements WebMvcConfigurer {
    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(timerInterceptor)
                .addPathPatterns("/*")
                .excludePathPatterns("/css/**")
                .excludePathPatterns("/images/**")
                .excludePathPatterns("/js/**")
                .excludePathPatterns("/video/**");
    }
}
```

핸들러는 `Thread.sleep(2000)`으로 2초를 기다린다. `/stopwatch` 결과는 기대대로였다.

```text
GET /stopwatch → 200
<h3> 핸들러메서드 호출 수행 시간 : 2029</h3>
```

## 발견 3: 화면은 멀쩡한데 로그에는 NPE가 쌓이고 있었다

`/stopwatch` 말고 index 페이지 자체(`/`, `/index.html`)와 브라우저가 자동으로 요청하는 `/favicon.ico`도 보내 봤다.

```text
GET /index.html  → 200
GET /            → 200
GET /favicon.ico → 404
```

응답은 정상이었다. 그런데 서버 로그에는 요청마다 이게 찍혀 있었다.

```text
java.lang.NullPointerException: Cannot invoke "org.springframework.web.servlet.ModelAndView.addObject(String, Object)"
    because "modelAndView" is null
	at com.wanted.interceptor.TimerInterceptor.postHandle(TimerInterceptor.java:36)
```

원인은 경로 패턴이다. `/*`는 **한 단계 경로 전부**와 일치한다. `/index.html`, `/favicon.ico`도 한 단계 경로라서 인터셉터가 붙는다. `/`는 환영 페이지로 `/index.html`에 forward되면서 또 걸린다. 이런 정적 파일 요청은 템플릿을 렌더링하지 않으니 `ModelAndView`가 없다. `postHandle`의 `modelAndView` 매개변수에 `@Nullable`이 붙어 있던 이유가 이거였다.

정적 파일은 `postHandle`이 불리기 전에 이미 응답 본문이 나갔다. 그래서 브라우저에는 200 페이지가 정상으로 보이고, 예외는 로그에만 남는다. 브라우저는 페이지를 열 때마다 favicon을 요청하니, 사용자는 모르는 에러가 계속 쌓이는 구조다.

반대로 `excludePathPatterns("/css/**")` 같은 제외 설정은 이번 상황에 아무 효과가 없었다. `/css/common.css`는 두 단계 경로라서 애초에 `/*`와 일치하지 않는다. **제외하려던 곳은 원래 안 걸리고, 걸리는 곳은 제외 목록에 없었다.**

### 고친 버전

`ModelAndView`가 있을 때만 값을 넣도록 바꿨다.

```java
if (modelAndView != null) {
    modelAndView.addObject("interval", System.currentTimeMillis() - startTime);
}
```

같은 요청을 다시 보내니 로그의 `ERROR`/`NullPointerException`이 0줄이 됐다. 더 근본적으로는 측정이 필요한 경로만 `addPathPatterns("/stopwatch")`처럼 좁히는 게 낫다. "전부 걸고 몇 개 빼기"보다 "필요한 곳에만 걸기"가 이번 같은 실수를 덜 만든다.

## 정리

- `@ExceptionHandler`는 그 컨트롤러 안의 예외만, `@ControllerAdvice`는 전역으로 잡는다. 같은 예외면 컨트롤러 안의 핸들러가 우선이다.
- `@ControllerAdvice`에 둔 `@GetMapping`은 매핑되지 않는다. 요청 매핑은 `@Controller`에 둔다.
- 매핑 없는 URL은 `NoResourceFoundException`이 된다. `@ExceptionHandler(Exception.class)`는 이것까지 잡으니, 404는 따로 분리한다.
- 예외 핸들러가 뷰를 반환하면 기본 상태 코드는 200이다. `@ResponseStatus`로 500/404를 명시한다.
- 인터셉터의 `/*`는 `/index.html`, `/favicon.ico` 같은 정적 요청에도 걸린다. 이때 `postHandle`의 `ModelAndView`는 `null`이다.
- 화면이 기대대로 떴다고 끝이 아니다. 상태 코드와 서버 로그까지 봐야 숨은 실패가 보인다.

## 더 학습하면 좋은 개념

- **필터 vs 인터셉터 vs AOP** — 필터는 서블릿 앞(Spring 바깥), 인터셉터는 `DispatcherServlet`과 핸들러 사이, AOP는 Bean 메서드 호출 단위다. 무엇을 알 수 있고(요청/응답, 핸들러 정보, 메서드 인자) 어디까지 막을 수 있는지가 다르다.
- **`afterCompletion`** — 실습 코드에서는 비워 둔 세 번째 메서드다. 핸들러에서 예외가 나면 `postHandle`은 불리지 않지만 `afterCompletion`은 불린다. 처리 시간 측정은 이쪽이 더 정확하다.
- **`ResponseEntity`와 `ProblemDetail`** — 화면 대신 JSON으로 에러를 응답할 때, 상태 코드와 본문을 함께 명시하는 방법이다. Spring 6의 `ProblemDetail`은 RFC 9457 형식의 표준 에러 응답을 만들어 준다.
- **Spring Boot 기본 에러 페이지(`/error`, `templates/error/404.html`)** — 예외 핸들러가 없을 때 Boot가 상태 코드별 템플릿을 찾아 주는 규칙이다. 상태 코드를 유지한 채 화면만 바꾸는 가장 간단한 방법이다.

## 참고 자료

- [Spring Framework Reference - Exceptions (@ExceptionHandler)](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-exceptionhandler.html)
- [Spring Framework Reference - Controller Advice](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-advice.html)
- [Spring Framework Reference - Interception](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-servlet/handlermapping-interceptor.html)
- [Spring Boot Reference - Error Handling](https://docs.spring.io/spring-boot/reference/web/servlet.html#web.servlet.spring-mvc.error-handling)
- [MDN - HTTP response status codes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status)
