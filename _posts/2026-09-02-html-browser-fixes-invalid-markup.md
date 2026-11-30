---
layout: post
title: "브라우저는 틀린 HTML에 에러를 내지 않는다: 조용히 고쳐서 보여 줄 뿐"
date: 2026-09-02 10:15:00 +0900
description: "HTML 첫 수업에서 글자, 목록, 표, 영역, 이미지, 미디어, 링크, 폼 태그를 배우고 오후 내내 작은 페이지 30여 개를 만들었다. 다시 브라우저로 열어 DOM을 확인해 보니, p 안에 넣은 h3와 ul은 p 밖으로 쫓겨나 빈 p가 하나 더 생겼고, </th>로 잘못 닫은 칸들은 전부 td로 남아 있었다. input type=\"datetime\"은 text가 됐고, max=10인 수량 칸에는 10을 넣을 수 없었다. 화면은 멀쩡해 보였지만 브라우저가 고친 결과였다."
categories: [Exploration]
tags: [html, dom, form, table]
---

## 들어가며

부트캠프 첫 HTML 수업은 태그를 종류별로 훑는 날이었다. 오전에 글자, 목록, 표, 영역, 이미지, 미디어, 하이퍼링크 태그를 배우고, 오후에는 "자기소개", "배송비 안내", "공연 예매 요금표" 같은 작은 페이지를 30개 넘게 만들었다. 다음 날 아침에는 폼 태그를 배웠다.

| 분류 | 태그 |
|------|------|
| 글자 | `h1`~`h6`, `p`, `pre`, `br`, `hr`, `strong`/`b`, `em`/`i`, `mark`, `sub`/`sup` |
| 목록 | `ul`, `ol`(`type="a"`, `"A"`, `"I"`), `li` |
| 표 | `table`, `caption`, `tr`, `th`, `td`, `colspan`, `rowspan` |
| 영역 | `div`(블록), `span`(인라인) |
| 이미지·미디어 | `img`(`src`, `alt`), `audio`, `video` |
| 링크 | `a`(`href`, `target`, `#id` 앵커) |
| 폼 | `form`(`action`, `method`), `input`, `label`, `select`/`option`, `textarea`, `button` |

만든 페이지들은 브라우저에서 다 멀쩡하게 보였다. 그런데 정리하면서 **브라우저가 실제로 만든 DOM**을 열어 보니, 내가 쓴 HTML과 다른 구조가 몇 군데 있었다.

> 확인 방법: 각 파일을 로컬 서버로 띄우고 Playwright로 열어서 `document.body.innerHTML`, `table.rows`, `input.type` 같은 값을 읽었다. 개발자 도구의 Elements 탭에서 보이는 것과 같은 DOM이다.

## 1. `<p>` 안에 넣은 `<h3>`는 밖으로 쫓겨났다

"우리 가게" 페이지의 내비게이션은 이렇게 썼다.

```html
<p>작은 커피 도구 가게입니다.</p>
<p>
    <h3>이동하기</h3>
    <ul>
        <li><a href="products.html">상품 목록</a></li>
        <li><a href="contact.html">연락처</a></li>
    </ul>
</p>
```

브라우저가 만든 DOM은 이랬다.

```html
<p>작은 커피 도구 가게입니다.</p>
<p> </p>
<h3>이동하기</h3>
<ul>
  <li><a href="products.html">상품 목록</a></li>
  <li><a href="contact.html">연락처</a></li>
</ul>
<p></p>
```

`<p>`는 **문단**이라서 안에 글자와 인라인 요소(`a`, `strong`, `span` 등)만 담을 수 있다. 제목(`h3`)이나 목록(`ul`) 같은 블록 요소가 나오면, 브라우저는 "문단이 여기서 끝났구나" 하고 `<p>`를 자동으로 닫는다. 그래서 첫 번째 `<p>`는 공백만 담고 닫혔다. 그리고 마지막에 남은 `</p>`는 짝이 없으니, 브라우저가 **빈 `<p></p>`를 새로 만들어** 맞춰 줬다.

화면으로는 차이가 거의 없다. 하지만 CSS로 `p { margin: ... }`을 주거나 JS로 `p` 안의 링크를 찾으면, 내가 생각한 구조와 달라서 엉뚱하게 동작한다. 여러 요소를 묶고 싶으면 `<p>`가 아니라 `<div>`(또는 `<nav>`)를 써야 한다.

## 2. `</th>`로 닫은 칸은 `<td>`로 남았다

공연 요금표 실습은 `td`로 열고 `th`로 닫은 칸이 여러 개 있었다.

```html
<td colspan="3">공연요금</th>
...
<td>소인</th>
...
<td>1회</th>
<td>2회</th>
```

브라우저가 만든 표의 각 칸을 태그 이름과 함께 읽어 봤다.

```text
td:공연요금
td:구분 | td:s석 | td:VIP
td:성인 | td:30,000 | td:50,000
td:청소년 | td:40,000 | td:60,000
td:소인 | td:미취학 아동 일반 요금의 50%
td:공연시간 | td:1회 | td:13:00시 ~ 15:00시
td:2회 | td:17:00시 ~ 19:00시
```

전부 `td`다. 여는 태그가 `<td>`였으니 칸은 `td`로 만들어졌고, 짝이 없는 `</th>`는 **그냥 무시됐다.** 칸이 다음 `<td>`나 `</tr>`에서 자동으로 닫히니 표 모양도 정상이다.

"2월 주문 내역" 표도 첫 행이 제목인데 `td`로만 썼다.

```text
table의 자식: CAPTION, TBODY
첫 행: TD:주문 번호, TD:상품, TD:수량
th 개수: 0
```

`<tbody>`는 쓴 적이 없는데 브라우저가 넣었다. `<tr>`은 반드시 `thead`/`tbody`/`tfoot` 중 하나 안에 있어야 해서, 없으면 `tbody`를 만들어 감싼다.

`th`가 0개라는 건 **"이 칸이 열 제목이다"라는 정보가 없다**는 뜻이다. 화면 읽기 프로그램은 `th`를 보고 "주문 번호 열, 1001"처럼 읽어 준다. 제목이 `td`면 그냥 숫자 나열이 된다. 굵게 보이게 하는 건 CSS로도 되지만, 의미는 `th`만 전달할 수 있다.

## 3. 폼: 없는 타입은 text가 되고, max가 꼭 입력 가능한 값은 아니다

폼 실습 파일에서 입력 칸의 실제 타입과 검증 결과를 읽어 봤다.

```html
<input type="number" name="amount" min="0" max="10" value="0" step="3">
<input type="datetime" name="datetime">
<input type="datetime-local" name="datetime-local">
<button>버튼3</button>
```

| 확인 | 결과 |
|------|------|
| `datetime` 칸의 `getAttribute('type')` | `datetime` |
| `datetime` 칸의 실제 `.type` | **`text`** |
| `datetime-local` 칸의 `.type` | `datetime-local` |
| 수량에 `10` 입력 | **무효** — "가장 근접한 유효 값은 9입니다." |
| 수량에 `9` 입력 | 유효 |
| 수량에 `4` 입력 | 무효 — "가장 근접한 유효 값 2개는 3 및 6입니다." |
| `type` 없는 `<button>`의 `.type` | `submit` |

`type="datetime"`은 표준에서 빠진 타입이다. 브라우저는 모르는 타입을 만나면 에러 없이 `text`로 처리한다. 화면에 날짜 선택기 대신 그냥 글자 칸이 나온 이유다. 날짜와 시간은 `datetime-local`을 쓴다.

수량 칸은 `max="10"`인데 10을 넣을 수 없었다. `step="3"`은 "`min`(0)부터 3씩"이라는 뜻이라, 유효한 값은 0, 3, 6, 9뿐이다. `max`는 "여기까지 허용"이 아니라 **"이보다 크면 안 됨"**이다. `step`과 함께 쓰면 실제 최댓값은 9가 된다.

`type` 없는 `<button>`이 `submit`이라는 건 수업 메모 그대로였다. 폼 안에 "취소"나 "목록 보기" 같은 버튼을 둘 때 `type="button"`을 빼먹으면 누를 때마다 폼이 전송된다.

## 브라우저는 왜 에러를 내지 않을까

자바나 SQL은 문법이 틀리면 실행 전에 에러를 낸다. HTML은 다르다. HTML 명세는 **틀린 문서를 어떻게 고쳐 읽을지**까지 정해 두었다. `<p>` 안에서 블록 요소를 만나면 닫고, 짝 없는 닫는 태그는 무시하고, `tr`을 `tbody`로 감싸는 식이다. 그래서 모든 브라우저가 같은 틀린 문서를 같은 DOM으로 고친다. 웹 초창기부터 대충 쓴 HTML이 너무 많아서, 에러를 내는 대신 고쳐 주는 쪽을 택했다.

덕분에 화면은 깨지지 않는다. 대신 **내가 쓴 HTML과 브라우저가 쓰는 DOM이 달라도 알려 주지 않는다.** 오후 실습 이름 중에 "망가진 페이지(broken)", "정리가 필요한 페이지(messy)"가 있었는데, 지금 보니 그 실습의 진짜 교훈은 이것이었다. 고장 난 HTML도 화면에서는 멀쩡해 보인다.

## 정리

- `<p>` 안에는 글자와 인라인 요소만 넣는다. 블록 요소가 나오면 브라우저가 `<p>`를 닫고, 남은 `</p>`는 빈 `<p>`가 된다.
- 짝이 맞지 않는 닫는 태그는 무시된다. `<td>…</th>`는 `td`로 남고, 표 제목의 의미(`th`)는 사라진다.
- `tr`은 브라우저가 자동으로 `tbody`에 넣는다.
- 모르는 `input` 타입은 `text`가 된다. `max`는 `step`과 함께 실제 입력 가능한 최댓값을 다시 계산해야 한다.
- 화면이 멀쩡해도 DOM은 다를 수 있다. 개발자 도구의 Elements 탭(또는 W3C Validator)으로 확인한다.

## 더 학습하면 좋은 개념

- **콘텐츠 모델(Content Model)** — 각 요소가 어떤 요소를 자식으로 가질 수 있는지에 대한 규칙이다. `p`는 phrasing content만, `ul`은 `li`만. 이번 문제의 근거다.
- **시맨틱 태그(`header`, `nav`, `main`, `section`, `article`)** — `div`로만 영역을 나누던 걸 의미 있는 이름으로 바꾸는 태그들이다. "이동하기" 내비게이션은 `<nav>`가 맞는 자리다.
- **접근성: `th`의 `scope`와 `label`의 `for`** — 화면 읽기 프로그램이 표와 폼을 어떻게 읽는지 알면 `th`와 `label`을 왜 써야 하는지 분명해진다.
- **폼 검증 API(`checkValidity`, `:invalid`)** — 이번에 쓴 검증 메시지는 브라우저 내장 기능이다. 서버로 보내기 전에 막아 주지만, 서버에서도 반드시 다시 검증해야 한다.

## 참고 자료

- [HTML Living Standard - The p element (Content model)](https://html.spec.whatwg.org/multipage/grouping-content.html#the-p-element)
- [HTML Living Standard - Parsing HTML documents](https://html.spec.whatwg.org/multipage/parsing.html)
- [MDN - `<input type="number">` (step, min, max)](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input/number)
- [MDN - `<input type="datetime-local">`](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input/datetime-local)
- [MDN - `<th>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/th)
- [W3C Markup Validation Service](https://validator.w3.org/)
