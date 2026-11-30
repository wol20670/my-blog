---
layout: post
title: "@RequestParam은 400을 내고 @ModelAttribute는 null을 넣는다: 요청 매핑과 파라미터 바인딩"
date: 2026-10-28 14:05:00 +0900
description: "Spring Web MVC 첫날, 요청 URL과 HTTP 메서드를 핸들러 메서드에 연결하는 법과 요청 파라미터를 꺼내는 세 가지 방법(WebRequest, @RequestParam, @ModelAttribute)을 배웠다. 다시 실행해 보니 method를 지정하지 않은 @RequestMapping은 DELETE까지 받았고, 검색 폼의 name 속성이 DTO 필드와 달라 @ModelAttribute가 에러 없이 null과 0을 채웠다. 같은 이름 불일치에 @RequestParam은 400을, @ModelAttribute는 침묵을 돌려준다는 차이를 정리했다."
categories: [Exploration]
tags: [java, spring, spring-mvc, data-binding]
---

## 들어가며

Spring Core 다음은 Spring Web MVC였다. 서블릿 수업에서는 URL마다 서블릿을 만들고 `doGet`, `doPost`에서 `request.getParameter()`로 값을 꺼냈다. 이번에는 그 일을 Spring이 어떻게 나눠 맡는지 배웠다.

수업 메모의 첫 주석은 이랬다.

> Spring Boot App은 Tomcat이 내장되어 있다. Servlet은 Http 요청을 받는 즉시 @Controller 어노테이션이 달린 클래스에 요청을 위임한다.

여기서 말하는 서블릿은 내가 만드는 게 아니라 Spring이 하나 만들어 두는 `DispatcherServlet`이다. 모든 요청을 이 서블릿 하나가 받고, URL과 메서드를 보고 알맞은 **핸들러 메서드**로 넘긴다. 첫날은 이 연결(매핑)과, 핸들러 메서드가 요청 값을 받는 방법(바인딩)을 배웠다.

정리하면서 실습 프로젝트를 다시 띄워 요청을 보내 봤다. 그러다 수업 때 보지 못한 결과가 두 가지 나왔다.

## 요청 매핑: URL + HTTP 메서드 → 메서드 하나

```java
@Controller
public class MethodController {

    @RequestMapping("/menu/regist")
    public String registMenu(Model model) {
        model.addAttribute("message", "GET 방식");
        return "mappingResult";
    }

    @RequestMapping(value = "/menu/regist", method = RequestMethod.POST)
    public String postRegistMenu(Model model) {
        model.addAttribute("message", "POST");
        return "mappingResult";
    }

    @GetMapping("/menu/modify")   // = @RequestMapping(method = GET)
    public String getModifyMenu(Model model) { ... }

    @PostMapping("/menu/modify")
    public String postModifyMenu(Model model) { ... }
}
```

반환한 문자열 `"mappingResult"`는 뷰 이름이다. 타임리프가 앞에 `templates/`, 뒤에 `.html`을 붙여 `templates/mappingResult.html`을 찾는다. `Model`에 담은 값은 그 템플릿에서 `${message}`로 꺼낸다.

클래스에도 매핑을 걸 수 있다. 공통 경로를 한 번만 적는 방식이다.

```java
@Controller
@RequestMapping("/order/*")
public class ClassController {

    @GetMapping("/regist")
    public String registOrder(Model model) { ... }

    @GetMapping("/detail/{orderNo}")
    public String pathVariable(Model model, @PathVariable("orderNo") int no) {
        model.addAttribute("message", no + "번 주문 확인");
        return "mappingResult";
    }
}
```

### 실제로 요청을 보내 보니

`curl`로 메서드와 경로를 바꿔 가며 보냈다.

| 요청 | 결과 | 응답 내용 |
|------|------|-----------|
| `GET /menu/regist` | 200 | GET 방식 |
| `POST /menu/regist` | 200 | POST |
| `DELETE /menu/regist` | **200** | **GET 방식** |
| `GET /order/regist` | 200 | GET 방식의 주문 등록 핸들러 메서드 동작. |
| `POST /order/regist` | 405 | Method Not Allowed |
| `GET /order/detail/3` | 200 | 3번 주문 확인 |
| `GET /order/detail/abc` | 400 | Bad Request |
| `GET /order/x/regist` | 404 | Not Found |

세 번째 줄이 의외였다. `DELETE`를 보냈는데 "GET 방식" 화면이 나왔다. `@RequestMapping("/menu/regist")`에는 `method`를 적지 않았다. **`method`를 생략하면 GET 전용이 아니라 모든 HTTP 메서드를 받는다.** POST는 더 구체적인 `method = POST` 매핑이 따로 있어서 그쪽으로 갔을 뿐이다. 그 외 PUT, DELETE, PATCH는 전부 첫 번째 메서드로 들어온다. 메시지는 "GET 방식"이라고 적었지만 실제로는 "POST가 아닌 모든 방식"이었다.

의도대로 GET만 받으려면 `@GetMapping`을 쓰면 된다. 수업 뒷부분에서 `@GetMapping`/`@PostMapping`으로 넘어간 이유가 이거였다. 그러면 `/order/regist`처럼 등록되지 않은 메서드는 405로 거절된다.

나머지 결과도 정리해 둔다.

- 클래스의 `/order/*`와 메서드의 `/regist`는 `/order/regist`로 합쳐진다. `/order/x/regist`처럼 중간에 한 단계를 끼우는 경로는 404다.
- `{orderNo}`를 `int`로 받으니 `abc`는 변환에 실패해서 400이 난다. 컨트롤러 코드까지 오기 전에 거절된다.

## 파라미터 바인딩: 요청 값을 꺼내는 세 가지 방법

같은 메뉴 등록·수정·검색 폼으로 세 가지 방법을 비교했다.

```java
@Controller
@RequestMapping("/request/*")
public class RequestController {

    // 1. WebRequest — 서블릿의 request.getParameter()와 같은 방식
    @PostMapping("regist")
    public String registMenu(Model model, WebRequest request) {
        String menuName = request.getParameter("name");
        int menuPrice = Integer.parseInt(request.getParameter("price"));
        ...
    }

    // 2. @RequestParam — 파라미터 하나를 메서드 인자로 바로 받는다
    @PostMapping("modify")
    public String modifyMenu(Model model,
                             @RequestParam("modifyName") String name,
                             @RequestParam int modifyPrice) { ... }

    // 3. @ModelAttribute — 여러 파라미터를 객체 하나로 묶는다
    @PostMapping("search")
    public String searchMenu(@ModelAttribute("menu") MenuDTO menu) {
        System.out.println("menu = " + menu);
        return "request/searchResult";
    }
}
```

`WebRequest`는 문자열로 꺼내서 직접 `parseInt`해야 한다. `@RequestParam`은 이름으로 찾아 타입 변환까지 해 준다. `@ModelAttribute`는 파라미터 이름과 DTO의 필드(setter) 이름을 맞춰 객체를 채운다. `@ModelAttribute("menu")`로 이름을 주면 그 객체가 `Model`에도 `menu`라는 이름으로 담겨서, 템플릿에서 바로 쓸 수 있다.

`@RequestParam int modifyPrice`처럼 이름을 생략해도 되는 건 Spring Boot의 Gradle 플러그인이 `-parameters` 옵션으로 컴파일해서 매개변수 이름이 클래스 파일에 남기 때문이다.

## 발견: 검색 결과 페이지가 500이었다

검색 폼과 DTO를 나란히 놓으면 이렇다.

```html
<!-- request/search.html -->
<form action="search" method="post">
    검색할 메뉴 이름 : <input type="text" name="menuName"><br>
    검색할 메뉴 가격 : <input type="number" name="menuPrice"><br>
    검색할 메뉴 카테고리 : <select name="categoryCode"> ... </select><br>
    검색할 판매 상태 : <input type="text" name="orderableStatus"><br>
</form>
```

```java
public class MenuDTO {
    private String name;
    private int price;
    private int categoryCode;
    private String orderableStatus;
}
```

폼은 `menuName`, `menuPrice`를 보내는데 DTO 필드는 `name`, `price`다. 이 폼 그대로 요청을 보냈다.

```text
menu = MenuDTO(name=null, price=0, categoryCode=1, orderableStatus=Y)
```

**에러가 나지 않았다.** 이름이 맞는 `categoryCode`, `orderableStatus`만 채워지고, 맞지 않는 두 필드는 기본값(`null`, `0`)으로 남았다. `@ModelAttribute`는 요청 파라미터 중 **DTO에 같은 이름의 setter가 있는 것만** 채운다. 짝이 없는 파라미터는 그냥 무시한다.

그다음 화면에서 500이 났다.

```html
<!-- request/searchResult.html -->
<h3 th:text="${menu.getMenuName()}"></h3>
<h3 th:text="${menu.getMenuPrice()}"></h3>
```

```text
SpelEvaluationException: EL1004E: Method call: Method getMenuName() cannot be found on type com.wanted.handlermethod.MenuDTO
```

템플릿도 폼 쪽 이름(`menuName`)을 기준으로 작성되어 있었다. 하지만 `MenuDTO`에는 `getName()`만 있지 `getMenuName()`은 없다. 바인딩 단계의 조용한 불일치가 화면 단계에서 터진 것이다.

파라미터 이름을 DTO 필드에 맞춰 다시 보내면 제대로 채워진다.

```text
menu = MenuDTO(name=kimchi, price=9000, categoryCode=1, orderableStatus=Y)
```

고치는 방법은 둘 중 하나다. 폼의 `name`을 `name`/`price`로 바꾸거나, DTO 필드를 `menuName`/`menuPrice`로 바꾸거나. 템플릿은 `${menu.name}`처럼 필드 이름(프로퍼티)으로 쓰면 getter를 알아서 찾아 준다.

## 같은 불일치, 다른 반응

수업 메모에는 `@RequestParam`에 대해 이렇게 적혀 있었다.

> View 쪽에서 input 타입의 name 속성에 작성해둔 값과 변수명을 일치시키지 않으면 400 Bad Request가 발생한다.

그래서 `@ModelAttribute`도 이름이 틀리면 에러가 날 거라고 생각했다. 실제로는 그렇지 않았다. 둘을 같은 조건으로 비교해 봤다.

| 상황 | `@RequestParam` | `@ModelAttribute` |
|------|-----------------|-------------------|
| 파라미터 이름이 다름 | **400** (`MissingServletRequestParameterException`) | **200, 해당 필드는 null/0** |
| 숫자 칸에 빈 값 (`modifyPrice=`) | 400 (`MethodArgumentTypeMismatchException`) | — |
| 숫자 칸에 문자 (`price=abc`) | 400 | 400 (`MethodArgumentNotValidException`) |

`@RequestParam`은 기본값이 `required = true`다. "이 이름의 파라미터가 반드시 와야 한다"는 계약이라서, 없으면 바로 거절한다. 반대로 `@ModelAttribute`는 "들어온 파라미터 중 맞는 것으로 객체를 채운다"는 방식이다. 값이 **와서 변환에 실패하면** 400을 내지만, **아예 안 온 필드**는 문제로 보지 않는다.

그래서 `@ModelAttribute`는 이름이 하나 틀려도 아무 신호 없이 지나간다. 이번처럼 템플릿에서 터지면 다행이다. 저장 로직으로 그대로 넘어가면 이름 없는 메뉴가 DB에 들어간다. 필수 값이라면 Bean Validation(`@NotBlank` 등)과 `@Valid`로 **"이 필드는 반드시 채워져야 한다"를 DTO에 명시**해야 같은 400을 받을 수 있다.

## 정리

- `DispatcherServlet` 하나가 모든 요청을 받아 URL + HTTP 메서드로 핸들러 메서드를 고른다.
- `method` 없는 `@RequestMapping`은 모든 HTTP 메서드를 받는다. 의도한 메서드만 받으려면 `@GetMapping`/`@PostMapping`을 쓴다. 그러면 나머지는 405가 된다.
- 클래스 매핑 `/order/*`와 메서드 매핑 `/regist`는 `/order/regist`로 합쳐진다.
- `@RequestParam`은 이름이 틀리면 400을 낸다. `@ModelAttribute`는 이름이 틀린 필드를 조용히 비워 둔다.
- 폼 `name` ↔ DTO 필드 ↔ 템플릿 표현식, 세 곳의 이름이 모두 맞아야 한다. 하나라도 어긋나면 에러가 엉뚱한 곳에서 난다.

## 더 학습하면 좋은 개념

- **Bean Validation(`@Valid`, `@NotBlank`, `@Min`)** — `@ModelAttribute`의 "안 온 필드는 무시" 문제를 막는 표준 방법이다. `BindingResult`로 에러를 받아 폼 화면에 다시 보여 주는 흐름까지 이어진다.
- **`@RequestParam(required = false, defaultValue = ...)`** — 선택 파라미터를 표현하는 방법이다. 검색 조건처럼 있을 수도 없을 수도 있는 값에 쓴다.
- **`@RequestBody`** — 실습 index 페이지에 버튼만 있고 핸들러는 없던 4번이다. 폼 데이터가 아니라 JSON 본문을 객체로 바꾸는 방식이고, React 같은 CSR 화면과 통신할 때 쓴다.
- **HTTP 메서드의 의미(안전성, 멱등성)** — 왜 조회는 GET, 등록은 POST로 나누는지, 왜 GET 핸들러가 DELETE를 받으면 안 되는지에 대한 근거다.

## 참고 자료

- [Spring Framework Reference - Request Mapping](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-requestmapping.html)
- [Spring Framework Reference - @RequestParam](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-methods/requestparam.html)
- [Spring Framework Reference - @ModelAttribute](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-methods/modelattrib-method-args.html)
- [Spring Framework Reference - DispatcherServlet](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-servlet.html)
