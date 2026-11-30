---
layout: post
title: "IDE에선 되는데 jar에선 500: 타임리프 뷰 이름 앞의 슬래시 하나"
date: 2026-10-30 11:47:00 +0900
description: "타임리프 실습 템플릿에는 주석이 빽빽했다. 주석에 적힌 동작을 하나씩 실제로 돌려 확인하다가 '뷰 이름 앞에 /를 붙이면 jar로 배포했을 때 템플릿을 못 찾을 수 있다'는 한 줄에서 멈췄다. bootRun과 java -jar로 같은 코드를 띄워 보니 정말 200과 500으로 갈렸고, 원인은 templates//lecture/... 경로를 파일 시스템은 받아 주고 jar는 받아 주지 않는 데 있었다."
categories: [Exploration]
tags: [spring, thymeleaf, spring-boot, executable-jar]
mermaid: true
---

## 들어가며

Spring MVC 일곱 번째 챕터는 **타임리프(Thymeleaf)** 문법이었다. 실습 프로젝트는 컨트롤러 하나와 템플릿 네 장(표현식, 제어문, 기타, fragment)이었는데, 템플릿마다 "이렇게 쓰면 이렇게 된다"는 주석이 빽빽하게 달려 있었다.

문법을 그대로 옮겨 적으면 공식 문서를 베끼는 글이 된다. 그래서 이번엔 **주석에 적힌 주장을 하나씩 실제로 돌려서 확인**했다. 원본은 건드리지 않고 복사본을 `bootRun`으로 띄운 뒤 `curl`로 렌더링 결과를 받아 봤다(Spring Boot 4.1.2, spring-core 7.0.10).

## 주석 검증: 대부분은 적힌 그대로였다

| 주석의 주장 | 확인 방법 | 결과 |
|-------------|-----------|------|
| 파라미터 없이 `/lecture/expression`에 들어가면 `param.no[0]`에서 500 | 쿼리스트링 없이 요청 | 500, `EL1012E: Cannot index into a null value` |
| 같은 이름 파라미터는 인덱스로 꺼낸다 | `?no=5&no=6` | `<p>5</p>`, `<p>6</p>` |
| (주석에 없음) 값이 하나뿐이면? | `?title=a&no=5` | 500, `EL1025E: The collection has '1' elements, index '1' is invalid` |
| `th:text`는 escape, `th:utext`는 그대로 | `"hello!<h3>Thymeleaf</h3>"` 전달 | `hello!&lt;h3&gt;…` / `hello!<h3>Thymeleaf</h3>` |
| parser-level 주석 `<!--/* */-->`은 사라진다 | 렌더링 결과 확인 | 빈 줄만 남음 |
| prototype-only 주석 `<!--/*/ /*/-->`은 내용이 보인다 | 렌더링 결과 확인 | `주석내용`이 텍스트로 출력 |
| `th:replace`는 태그째 교체, `th:insert`는 안쪽에 삽입 | fragment 페이지 | `<header class="header">…` / `<footer><footer class="footer">…</footer></footer>` |
| 키 없이 `addObject(obj)`하면 클래스명 첫 글자 소문자가 키 | `${ selectCriteria.pageNo }` | 3번 버튼만 `disabled` |
| `LinkedHashMap`이면 넣은 순서대로 반복 | Map `th:each` | `m01 : 홍길동` → `m04 : 신사임당` |
| 리터럴 치환으로 경로 중간에 `numStat.count` 넣기 | 링크 확인 | `/numbering/1` ~ `/numbering/6` |

`param.no`는 파라미터가 아예 없으면 `null`이고, 하나만 있으면 원소 1개짜리 묶음이다. 그래서 `no[1]`도 500이 난다. 주석은 "파라미터가 없을 때"만 경고했지만, 값이 하나일 때도 똑같이 터진다.

인라인 자바스크립트도 확인했다. `th:inline="javascript"` 안에서 `/*[[${ hello }]]*/ '기본값'`은 이렇게 바뀌었다.

```javascript
let hello = "hello!<h3>Thymeleaf<\/h3>";
```

주석은 따옴표가 붙는다는 것만 짚었는데, 하나 더 보면 `</h3>`의 `/`가 `\/`로 escape돼 있다. 문자열 안에 `</script>`가 들어 있어도 스크립트 블록이 거기서 끝나지 않게 막는 처리다. 자바스크립트에서 `"\/"`는 `"/"`와 같은 값이라 `alert`에는 원래 문자열 그대로 나온다.

여기까지는 전부 주석대로였다. 확인이 안 끝난 건 한 줄이었다.

## 확인이 안 되는 한 줄: "jar로 배포하면 못 찾을 수 있다"

컨트롤러와 fragment 템플릿에 같은 경고가 두 번 나온다.

```java
/*
 * 뷰 이름 앞에 '/'를 붙이면 경로가 "templates//lecture/..."가 되어
 * jar로 배포했을 때 템플릿을 못 찾을 수 있으므로 붙이지 않는다.
 */
mv.setViewName("lecture/expression");
```

```html
<!-- 경로 앞에 '/'를 붙이면 jar 배포 시 템플릿을 못 찾을 수 있으므로 붙이지 않는다. -->
<header th:replace="~{common/header :: headerFragment}">
```

"못 찾을 수 있다"는 표현이 걸렸다. 수업 내내 IntelliJ나 `bootRun`으로만 실행했으니, 이 경고를 직접 겪을 일이 없었다. 그래서 복사본에 슬래시를 붙인 버전을 따로 만들었다.

```java
@Controller
public class SlashController {
    @GetMapping("/exp/view-noslash") public String a() { return "lecture/fragment"; }
    @GetMapping("/exp/view-slash")   public String b() { return "/lecture/fragment"; }
    @GetMapping("/exp/frag-slash")   public String c() { return "exp/fragslash"; }
}
```

```html
<!-- templates/exp/fragslash.html -->
<header th:replace="~{/common/header :: headerFragment}"></header>
```

그리고 같은 코드를 두 가지 방식으로 띄웠다.

| 요청 | `./gradlew bootRun` | `java -jar …SNAPSHOT.jar` |
|------|---------------------|---------------------------|
| `/exp/view-noslash` (`lecture/fragment`) | 200 | 200 |
| `/exp/view-slash` (`/lecture/fragment`) | **200** | **500** |
| `/exp/frag-slash` (`~{/common/header :: …}`) | **200** | **500** |

경고가 그대로 재현됐다. jar 쪽 로그는 이랬다.

```text
TemplateInputException: Error resolving template [/lecture/fragment],
template might not exist or might not be accessible by any of the configured Template Resolvers

TemplateInputException: Error resolving template [/common/header],
template might not exist or might not be accessible by any of the configured Template Resolvers
(template: "exp/fragslash" - line 4, col 9)
```

개발할 때는 아무 문제 없다가 배포한 서버에서만 500이 나는 셈이다. 이런 버그가 제일 늦게 발견된다.

## 원인: `//`를 파일 시스템은 받아 주고, jar는 안 받아 준다

타임리프의 템플릿 리졸버는 뷰 이름 앞뒤에 prefix와 suffix를 그냥 이어 붙인다. Spring Boot 기본값은 `classpath:/templates/`와 `.html`이다.

```text
"lecture/fragment"  → classpath:/templates/lecture/fragment.html
"/lecture/fragment" → classpath:/templates//lecture/fragment.html
```

차이는 `templates` 뒤의 슬래시 두 개뿐이다. 이 경로가 실행 방식에 따라 다르게 처리되는지 따로 확인했다. 템플릿 폴더를 디렉터리 그대로 둔 classpath와 `jar`로 묶은 classpath를 만들고, 같은 경로를 조회했다.

```java
for (String where : new String[]{"dir/", "res.jar"}) {
    URLClassLoader cl = new URLClassLoader(new URL[]{ Paths.get(where).toUri().toURL() }, null);
    for (String p : new String[]{"templates/lecture/fragment.html", "templates//lecture/fragment.html"}) {
        System.out.printf("%s %s ClassLoader=%s ClassPathResource.exists=%s%n",
            where, p, cl.getResource(p) != null, new ClassPathResource(p, cl).exists());
    }
}
```

| classpath | 경로 | `ClassLoader.getResource` | Spring `ClassPathResource.exists()` |
|-----------|------|---------------------------|-------------------------------------|
| 디렉터리 | `templates/lecture/…` | 찾음 | true |
| 디렉터리 | `templates//lecture/…` | **찾음** | **true** |
| jar | `templates/lecture/…` | 찾음 | true |
| jar | `templates//lecture/…` | **못 찾음** | **false** |

```mermaid
flowchart TD
    V["뷰 이름 /lecture/fragment"] --> P["prefix + 이름 + suffix<br/>templates//lecture/fragment.html"]
    P --> D{"classpath가<br/>어떻게 생겼나"}
    D -->|"bootRun / IDE<br/>(build 폴더)"| F["파일 경로로 조회<br/>연속된 / 는 하나로 취급"]
    F --> OK["200"]
    D -->|"java -jar<br/>(BOOT-INF/classes)"| J["jar 엔트리 이름으로 조회<br/>templates//lecture/... 엔트리는 없음"]
    J --> NG["TemplateInputException → 500"]
```

`bootRun`이나 IDE에서는 클래스와 리소스가 빌드 폴더에 파일로 있다. 그래서 리소스 조회가 결국 파일 경로 열기가 되고, 파일 시스템은 `a//b`를 `a/b`와 같은 경로로 본다. 반면 실행 가능한 jar 안의 리소스는 ZIP 엔트리고, 엔트리는 `BOOT-INF/classes/templates/lecture/fragment.html`이라는 **이름 문자열**로 찾는다. 이름이 정확히 일치해야 하니 `templates//lecture/...`는 존재하지 않는 엔트리가 된다.

Spring의 `ClassPathResource`도 이 `//`를 정리해 주지 않았다. 앞의 슬래시 하나를 떼는 처리는 있지만, 중간에 생긴 연속 슬래시는 그대로 넘어간다.

## 정리

- 실습 주석은 대부분 정확했다. 다만 `param.no[1]`처럼 값이 하나뿐인 경우는 주석이 경고하지 않은 500이었다.
- 뷰 이름이나 fragment 경로 앞에 `/`를 붙이면 `templates//...` 경로가 만들어진다. 디렉터리 classpath(`bootRun`, IDE)에서는 동작하고 실행 가능한 jar에서는 `TemplateInputException`이 난다.
- 그래서 `"lecture/fragment"`, `~{common/header :: ...}`처럼 **앞에 `/` 없이** 쓰는 게 맞다. 반대로 `@{/css/common.css}` 같은 링크 표현식의 `/`는 context path 기준 URL이라 별개의 이야기다.
- 개발 환경과 배포 환경에서 classpath의 모양이 다르다. 배포 전에 한 번은 `bootJar`로 묶어서 `java -jar`로 띄워 봐야 이런 차이가 드러난다.

타임리프가 서버에서 HTML을 완성해서 보내는 방식(SSR) 자체는 [SSR/CSR 비교 글]({{ site.baseurl }}/posts/ssr-csr-thymeleaf-react-nextjs/)에서 다룬다.

## 더 학습하면 좋은 개념

- **Spring Boot 실행 가능한 jar 구조**: `BOOT-INF/classes`, `BOOT-INF/lib`, 중첩 jar를 읽는 전용 로더가 있다. "IDE에선 되는데 jar에선 안 된다"류 문제의 대부분이 여기서 나온다.
- **`ClassLoader.getResource`와 `File` API의 차이**: jar 안의 리소스는 `File`로 열 수 없다. `getResource().getFile()`로 경로를 얻어 쓰는 코드가 jar에서 깨지는 것도 같은 이유다.
- **타임리프 템플릿 리졸버 설정** (`spring.thymeleaf.prefix`, `suffix`, `check-template-location`): 뷰 이름이 실제 경로로 바뀌는 규칙을 바꾸거나 시작 시점에 검증할 수 있다.
- **타임리프 escape 규칙** (HTML, JavaScript 인라인): `th:text`, `[[...]]`, `th:inline="javascript"`가 각각 무엇을 escape하는지 알면 XSS를 막는 위치를 정확히 고를 수 있다.

## 참고 자료

- [Thymeleaf 3.1 - Using Thymeleaf](https://www.thymeleaf.org/doc/tutorials/3.1/usingthymeleaf.html)
- [Thymeleaf 3.1 - Thymeleaf + Spring](https://www.thymeleaf.org/doc/tutorials/3.1/thymeleafspring.html)
- [Spring Boot - Template Engines](https://docs.spring.io/spring-boot/reference/web/servlet.html#web.servlet.spring-mvc.template-engines)
- [Spring Boot - The Executable Jar Format](https://docs.spring.io/spring-boot/specification/executable-jar/index.html)
- [Java SE 21 API - ClassLoader.getResource](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/ClassLoader.html#getResource(java.lang.String))
