---
layout: post
title: "확장자 없는 파일 하나에 500이 났다: MultipartFile 업로드와 '실패하면 지운다'"
date: 2026-10-30 11:11:00 +0900
description: "MVC 셋째 날 MultipartFile로 단일·다중 파일 업로드를 구현했다. 원본 이름 대신 UUID로 저장하고, /uploads/** 요청을 저장 폴더에 연결해 이미지를 다시 보여 줬다. 정리하며 경계 값을 넣어 보니, 확장자 없는 파일이나 파일을 고르지 않은 제출에서 lastIndexOf가 -1을 돌려줘 StringIndexOutOfBoundsException이 났다. 단일 업로드는 IOException만 잡고 있어 500이 됐고, 다중 업로드는 먼저 저장한 파일을 지우는 롤백이 실제로 동작했다."
categories: [Exploration]
tags: [spring, spring-mvc, file-upload, multipart]
---

## 들어가며

MVC 셋째 날 오전은 파일 업로드였다. 실습 화면 맨 위에 이런 안내가 있었다.

> chap06 에서 진행하는 파일관련 처리는 추후에는 권장하지 않는 방식이다. 다만, 현재 우리의 기술 스택 관련에서는 최선의 방식이니 이 부분만 알고 넘어가자!

서버 로컬 폴더에 직접 저장하는 방식이라서 그렇다. 운영 환경에서는 보통 S3 같은 외부 스토리지를 쓴다. 그래도 **업로드 요청이 어떻게 생겼고, 서버가 파일을 어떻게 받아 저장하고 다시 보여 주는지**는 저장 위치와 상관없이 같다.

이 글은 그 흐름을 정리하고, 경계 값을 넣어 실행해 보다가 만난 예외를 기록한 것이다.

## 업로드 흐름

### 1. 폼: `multipart/form-data`

```html
<form action="single-file" method="post" enctype="multipart/form-data">
    파일 : <input type="file" name="singleFile"> <br>
    파일 설명 : <input type="text" name="description"><br>
    <input type="submit">
</form>

<form action="multi-file" method="post" enctype="multipart/form-data">
    파일 : <input type="file" name="multiFile" multiple> <br>
    파일 설명 : <input type="text" name="description"><br>
    <input type="submit">
</form>
```

일반 폼은 `name=값&name=값` 한 줄로 보낸다. 파일은 바이너리라서 그렇게 보낼 수 없다. `enctype="multipart/form-data"`를 주면 본문이 경계 문자열로 나뉜 **여러 파트**가 되고, 파일 파트에는 원본 파일 이름과 내용이 들어간다.

### 2. 컨트롤러: `MultipartFile`로 받아 UUID로 저장

```java
@Value("${file.upload-dir}")     // application.yaml: file.upload-dir: ./uploads
private String uploadDir;

@PostMapping("single-file")
public ModelAndView single(@RequestParam MultipartFile singleFile,
                           @RequestParam String description,
                           ModelAndView mv) {
    try {
        String savedName = save(singleFile);
        mv.addObject("message", "파일 업로드 성공!!");
        mv.addObject("files", "/uploads/" + savedName);
    } catch (IOException e) {
        mv.addObject("message", "파일 업로드 실패.." + e.getMessage());
    }
    mv.setViewName("result");
    return mv;
}

private String save(MultipartFile file) throws IOException {
    String originName = file.getOriginalFilename();                                  // test.PNG
    String ext = originName.substring(originName.lastIndexOf(".")).toLowerCase();    // .png
    String savedName = UUID.randomUUID().toString() + ext;                           // 3f2a...png

    File dir = new File(uploadDir).getAbsoluteFile();
    dir.mkdirs();
    file.transferTo(new File(dir, savedName));
    return savedName;
}
```

원본 이름을 그대로 쓰지 않고 UUID로 바꾸는 이유는 두 가지다. 다른 사용자가 같은 이름(`image.png`)으로 올려도 덮어쓰지 않는다. 그리고 `../../` 같은 경로 문자가 들어간 악의적인 파일 이름이 저장 경로에 섞이지 않는다.

### 3. 저장한 파일을 다시 URL로 열기

`./uploads`는 `static/` 폴더 밖이라서 그대로는 브라우저가 열 수 없다. `WebConfig`에서 URL과 폴더를 연결했다.

```java
@Override
public void addResourceHandlers(ResourceHandlerRegistry registry) {
    registry.addResourceHandler("/uploads/**")
            .addResourceLocations("file:" + uploadDir + "/");
}
```

정상 업로드를 실행해 봤다.

```text
POST /single-file  (cat.PNG)  → 200
<h3>파일 업로드 성공!!</h3>  <img src="/uploads/af62c50f-0277-4958-9935-0327ce202cf1.png">

GET /uploads/af62c50f-0277-4958-9935-0327ce202cf1.png → 200 image/png
```

대문자 확장자 `.PNG`가 `.png`로 바뀌어 저장됐고, `/uploads/...` URL로 다시 열린다.

## 경계 값 넣어 보기

정상 파일만 올려 보고 끝내기엔 `save()`의 이 줄이 마음에 걸렸다.

```java
String ext = originName.substring(originName.lastIndexOf("."));
```

`lastIndexOf(".")`는 점이 없으면 `-1`을 돌려준다. 그럼 `substring(-1)`이 된다. 점이 없는 이름을 두 가지 넣어 봤다.

| 입력 | `originName` | 결과 |
|------|--------------|------|
| 확장자 없는 파일 `README` | `"README"` | **500** `StringIndexOutOfBoundsException: Range [-1, 6) out of bounds for length 6` |
| 파일을 고르지 않고 제출 | `""` | **500** `StringIndexOutOfBoundsException: Range [-1, 0) out of bounds for length 0` |

두 번째가 특히 흔한 경우다. 사용자가 설명만 적고 파일 선택을 깜빡하면, 브라우저는 파일 파트를 **빈 이름, 빈 내용**으로 보낸다. `MultipartFile`은 `null`이 아니라 비어 있는 객체로 들어온다.

### 왜 "업로드 실패" 화면이 아니라 500일까

`single()`에는 실패 처리가 있다. 그런데 `catch (IOException e)`다. `StringIndexOutOfBoundsException`은 `RuntimeException` 계열이라 이 `catch`에 걸리지 않는다. 그대로 컨트롤러 밖으로 나가서 500이 됐다. 준비해 둔 "파일 업로드 실패.." 메시지는 디스크에 쓰다 실패하는 경우에만 나온다. 정작 가장 흔한 실수(파일 미선택)에서는 쓰이지 않는다.

## 다중 업로드의 "실패하면 지운다"

다중 업로드는 구조가 조금 달랐다.

```java
@PostMapping("multi-file")
public ModelAndView multiFileUpload(@RequestParam("multiFile") List<MultipartFile> multipartFile,
                                    String description, ModelAndView mv) {
    List<FileDTO> files = new ArrayList<>();
    List<String> savedFiles = new ArrayList<>();
    try {
        for (MultipartFile file : multipartFile) {
            String savedName = save(file);
            files.add(new FileDTO(file.getOriginalFilename(), savedName, uploadDir, description));
            savedFiles.add("/uploads/" + savedName);
        }
        mv.addObject("message", "멀티 파일 업로드 성공!");
        mv.addObject("files", savedFiles);
    } catch (Exception e) {
        // 예를 들어 5개 파일을 넣었는데 4개는 정상적으로 저장되고, 1개만 안되면?
        // Transaction 의 rollback 처럼 동작하게 만들 것이다.
        for (FileDTO file : files) {
            new File(new File(uploadDir).getAbsoluteFile(), file.getSavedName()).delete();
        }
        mv.addObject("message", "멀티 파일 업로드 실패!");
    }
    ...
}
```

여기는 `catch (Exception e)`라서 `StringIndexOutOfBoundsException`도 잡힌다. 주석대로 롤백이 되는지 확인해 봤다. `a.txt`(정상) → `README`(확장자 없음) → `cat.PNG`(정상) 순서로 세 파일을 보냈다.

```text
업로드 전 uploads 폴더: 파일 1개 (앞에서 올린 cat.png)
POST /multi-file (a.txt, README, cat.PNG) → 200 <h3>멀티 파일 업로드 실패!</h3>
업로드 후 uploads 폴더: 파일 1개
```

`a.txt`는 첫 번째라 저장에 성공했다. 두 번째 `README`에서 예외가 나자 `catch`가 `files` 목록에 있던 `a.txt`를 지웠다. 세 번째는 시도되지 않았다. 폴더에는 이전 파일 1개만 남아서 **"전부 저장되거나, 하나도 안 남거나"**가 지켜졌다.

[MySQL 트랜잭션 글]({{ site.baseurl }}/posts/sql-constraints-transaction-rollback/)에서는 DB가 `ROLLBACK`으로 되돌려 줬다. 파일 시스템에는 그런 기능이 없다. 그래서 "지금까지 성공한 것"을 목록으로 기억했다가 직접 지운다. 이 목록(`files`)이 `save()` **성공 후에** 추가되는 순서도 중요하다. 실패한 파일은 목록에 없으니 지울 대상에도 없다.

## 고친다면

같은 `save()`를 두 핸들러가 공유하니 입력 검증은 `save()` 앞에서 한 번에 하는 게 낫다(예시 코드).

```java
if (file.isEmpty()) {
    throw new IllegalArgumentException("업로드할 파일을 선택해 주세요.");
}
String originName = file.getOriginalFilename();
int dot = originName.lastIndexOf('.');
if (dot < 0) {
    throw new IllegalArgumentException("확장자가 없는 파일은 업로드할 수 없습니다: " + originName);
}
String ext = originName.substring(dot).toLowerCase();
```

`single()`의 `catch`도 `IOException | IllegalArgumentException`으로 넓혀서 사용자에게 실패 메시지를 보여 준다. 업로드할 수 있는 확장자를 `.png`, `.jpg`처럼 **허용 목록**으로 제한하면 아래 보안 문제까지 같이 막는다.

## 덤: 업로드한 HTML이 그대로 열린다

확장자를 검사하지 않으니 `.html` 파일도 올라간다. 올린 파일을 다시 요청해 봤다.

```text
GET /uploads/....html → Content-Type: text/html
```

`<script>`가 들어 있는 HTML을 누군가 올리고 그 링크를 퍼뜨리면, 우리 사이트 주소에서 그 스크립트가 실행된다. 업로드 파일을 같은 도메인에서 그대로 서빙할 때 생기는 **저장형 XSS** 위험이다. 확장자 허용 목록, 별도 도메인에서 서빙, `Content-Disposition: attachment` 같은 대응이 있다.

## 정리

- 파일은 `enctype="multipart/form-data"` 폼으로 보내고, 서버는 `MultipartFile`(여러 개면 `List<MultipartFile>`)로 받는다.
- 저장 이름은 UUID로 바꿔 덮어쓰기와 경로 조작을 막는다. 저장 폴더는 `addResourceHandlers`로 URL에 연결한다.
- `lastIndexOf(".")`는 점이 없으면 `-1`이다. 확장자 없는 파일과 **파일 미선택 제출**(빈 이름)에서 `substring(-1)` 예외가 난다.
- 단일 업로드는 `IOException`만 잡아서 그 예외가 500으로 새어 나갔다. 다중 업로드는 `Exception`을 잡고, 먼저 저장한 파일을 지워 롤백이 실제로 동작했다.
- 확장자를 검사하지 않으면 HTML도 `text/html`로 서빙된다.

## 더 학습하면 좋은 개념

- **`spring.servlet.multipart.max-file-size` 초과 처리** — 실습 설정의 200MB를 넘기면 컨트롤러에 오기도 전에 `MaxUploadSizeExceededException`이 난다. `@ControllerAdvice`로 잡아 안내 화면을 보여 주는 방법을 같이 알아 두면 좋다.
- **파일과 DB의 정합성** — 실무에서는 파일 저장과 함께 `FileDTO` 같은 메타데이터를 DB에 넣는다. 파일은 저장됐는데 DB `INSERT`가 실패하면? 두 저장소를 함께 되돌리는 문제가 생긴다.
- **외부 스토리지(S3)와 Presigned URL** — 수업에서 "추후에는 권장하지 않는" 이유다. 서버 여러 대, 디스크 용량, 배포 시 폴더 유실 문제를 외부 스토리지로 옮겨 푼다.
- **MIME 타입 검사** — 확장자는 이름일 뿐이라 바꿔 붙일 수 있다. 파일 앞부분의 시그니처(매직 넘버)로 실제 형식을 확인하는 방법이 있다.

## 참고 자료

- [Spring Framework Reference - Multipart Resolver](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-servlet/multipart.html)
- [Spring Framework Reference - Multipart (Controller method arguments)](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-controller/ann-methods/multipart-forms.html)
- [Spring Framework Reference - Static Resources](https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-config/static-resources.html)
- [Java SE 21 API - String.lastIndexOf](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/String.html#lastIndexOf(java.lang.String))
- [OWASP - File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
