---
layout: post
title: "주석 하나가 규칙 두 개를 살리고 하나를 죽였다: CSS 선택자, 우선순위, 그리고 순서"
date: 2026-09-03 09:29:00 +0900
description: "CSS 첫 이틀 동안 태그·아이디·클래스 선택자부터 속성, 자손/후손, 반응, 구조, 부정, 문자 선택자와 우선순위까지 배웠다. 실습 페이지를 브라우저로 열어 실제로 적용된 규칙과 계산된 스타일을 확인했더니, 주석 안에 주석을 넣은 탓에 끄려던 ::first-letter는 켜지고 켜 두려던 ::selection은 사라져 있었다. 속성 선택자 6개를 걸어 둔 div 4개는 전부 마지막 규칙의 orchid 하나로 칠해졌고, font: 60px bold의 bold는 굵기가 아니라 글꼴 이름이 됐다."
categories: [Exploration]
tags: [css, selector, specificity]
---

## 들어가며

HTML 다음 날부터 CSS를 배웠다. 첫 이틀은 거의 **선택자**였다. 원하는 요소를 정확히 고르는 방법이다.

| 분류 | 예 |
|------|-----|
| 기본 | `*`, `li`, `#id3`, `.class1` |
| 속성 | `[name=name2]`, `[name~=name1]`, `[class\|=class]`, `[name^=name]`, `[class$=class]`, `[class*=div]` |
| 관계 | `#test1>h4`(자손), `#test1 ul>li`(후손), `+`(바로 다음 형제), `~`(뒤의 형제 전부) |
| 반응·상태 | `:hover`, `:active`, `:focus`, `:checked`, `:enabled`, `:disabled` |
| 구조 | `:first-child`, `:last-child`, `:nth-child(2n-1)`, `:nth-last-child(4)`, `:not(...)` |
| 문자 | `::first-letter`, `::first-line`, `::selection` |

실습 파일마다 색을 잔뜩 칠해 놓고 "선택자가 동작한다"를 확인했었다. 정리하면서 브라우저에서 **실제로 적용된 규칙 목록**과 **계산된 스타일(`getComputedStyle`)**을 읽어 봤다. 그랬더니 내가 의도한 것과 다르게 동작하는 곳이 네 군데 나왔다.

> 확인 방법: 각 파일을 로컬 서버로 띄우고 Playwright로 열어서 `document.styleSheets[0].cssRules`와 `getComputedStyle()` 값을 읽었다.

## 1. 주석 안에 주석을 넣으면

문자 선택자 실습 부분은 이랬다. `::first-letter`와 `::first-line`은 글씨가 너무 커져서 꺼 두고, `::selection`만 켜 두려는 의도였다.

```css
/*
/* 문자 선택자 */
#test3 p::first-letter {
    font: 50px bold;
}
#test3 p::first-line {
    font: 50px bold;
}
*/
#test3 p::selection {
    color: red;
}
```

브라우저가 읽어 들인 규칙 목록의 마지막 부분이다.

```text
#test2 p:not(:nth-child(2n+1))
#test3 p::first-letter
#test3 p::first-line
```

`::first-letter`와 `::first-line`은 **살아 있고**, `::selection`은 **없다.** 정확히 반대가 됐다.

CSS 주석은 `/*`에서 시작해 **처음 만나는 `*/`**에서 끝난다. 안쪽의 `/*`는 그냥 주석 내용일 뿐이라 중첩되지 않는다.

```text
/*                          ← 주석 시작
/* 문자 선택자 */            ← 여기 */에서 주석 끝!
#test3 p::first-letter {…}  ← 살아 있는 규칙
#test3 p::first-line {…}    ← 살아 있는 규칙
*/                          ← 짝 없는 */ → 다음 규칙의 선택자 일부로 읽힘
#test3 p::selection {…}     ← 선택자가 "*/ #test3 p::selection"이 되어 무효 → 규칙 통째로 버려짐
```

CSS도 HTML처럼 에러를 띄우지 않는다. 이해할 수 없는 규칙은 **조용히 버리고** 다음으로 넘어간다. 여러 줄을 끌 때는 안쪽 주석을 지우거나, 블록마다 따로 주석을 단다.

## 2. 같은 우선순위면 마지막 규칙이 이긴다

속성 선택자는 외부 스타일시트 `selector.css`에 여섯 개를 차례로 썼다. 대상은 div 네 개다.

```html
<div name="name1 name5 name6" class="div-class">div1</div>
<div name="name2" class="div-class">div2</div>
<div name="name3" class="div-class">div3</div>
<div name="name4" class="class-div">div4</div>
```

```css
div[name=name2]   { border: 1px; background: orange; }
div[name~=name1]  { background: yellow; }
div[class|=class] { background: green; }
div[name^=name]   { background: blue; }
div[class$=class] { background: white; }
div[class*=div]   { background: orchid; }
```

각 선택자가 어떤 div에 걸리는지 정리하면, 저마다 다른 색이 나와야 할 것 같다. 브라우저가 계산한 배경색은 이랬다.

```text
div1 → rgb(218, 112, 214)
div2 → rgb(218, 112, 214)
div3 → rgb(218, 112, 214)
div4 → rgb(218, 112, 214)
```

넷 다 orchid다. 마지막 규칙 `[class*=div]`(class에 "div"가 들어 있음)가 네 div 모두에 걸리기 때문이다. `div-class`에도, `class-div`에도 "div"가 들어 있다.

여섯 선택자는 모두 "태그 1개 + 속성 1개"라서 **우선순위(명시도)가 똑같다.** 명시도가 같으면 **나중에 쓴 규칙이 이긴다.** 앞의 다섯 규칙도 제대로 선택은 했다. 다만 마지막 규칙이 전부 덮어써서 화면에서는 확인할 수 없었던 것이다. 선택자를 하나씩 확인하려면 각각 다른 속성(테두리, 글자색 등)을 주거나 하나씩 켜 봐야 한다.

같은 줄의 `border: 1px`도 안 보였다.

```text
border-top: 0px none
```

`border`는 두께, 선 종류, 색을 합친 축약형인데, **선 종류(`solid` 등)의 기본값이 `none`**이다. 선 종류가 없으면 두께를 줘도 테두리가 그려지지 않고, 계산된 두께도 0이 된다. `border: 1px solid black`처럼 선 종류까지 적어야 한다.

## 3. `font: 60px bold`의 bold는 굵기가 아니었다

마우스를 올리면 글씨가 커지는 hover 실습이다.

```css
#hover-test:hover {
    font: 60px bold;
}
```

브라우저가 해석한 값을 읽어 봤다.

```text
font-family: bold
font-weight: normal
font-size: 60px
```

`font` 축약형의 순서는 `[style] [weight] size family`다. **크기 뒤에 오는 건 글꼴 이름**이다. 그래서 `bold`는 "bold라는 이름의 글꼴"로 읽혔고, 굵기는 기본값 `normal`이 됐다. 그런 글꼴은 없으니 기본 글꼴로 그려진다. 크기만 맞게 바뀌어서 틀렸다는 걸 몰랐다. 1번의 `::first-letter`(`font: 50px bold`)도 같은 이유로 굵기가 400이었다.

굵게 하려면 순서를 지키거나(`font: bold 60px sans-serif`), 축약하지 않고 쓴다(`font-size: 60px; font-weight: bold;`).

## 4. 아무것도 고르지 않은 `.class`, 두 번 쓴 `#id3`

첫 선택자 실습에서는 클래스 선택자를 이렇게 썼다.

```css
.class { color: chartreuse; background: yellowgreen; }
```

```html
<li class="class1">클래스 테스트1</li>
<li class="class2">클래스 테스트2</li>
...
```

`.class`는 **class 값이 정확히 `class`인** 요소를 고른다. `class1`은 다른 단어다. 확인해 보니 `.class`에 걸리는 요소는 **0개**였다. 대신 같은 페이지의 아이디 선택자는 두 요소를 칠하고 있었다.

```text
#id3 개수: 2
테스트3       → color rgb(0, 128, 0) / background rgb(255, 255, 0)
클래스 테스트3 → color rgb(0, 128, 0) / background rgb(255, 255, 0)
document.getElementById('id3') → "테스트3" (첫 번째만)
```

아이디는 문서에서 하나뿐이어야 하는데 `id="id3"`를 두 번 썼다. CSS의 `#id3`은 두 요소를 다 칠해 줬지만, JS의 `getElementById`는 **첫 번째만** 돌려준다. CSS에서는 동작하는 것처럼 보여서, 나중에 JS를 붙일 때 원인을 찾기 어려운 버그가 된다.

## 우선순위: "계급"보다 점수로

수업에서는 우선순위를 이렇게 정리했다.

> !important > 인라인 선택자 > 아이디 선택자 > 클래스 선택자 > 태그 선택자 > 전체 선택자

실습 결과도 그대로였다.

```html
<div id="test1" class="test1">우선순위테스트</div>
<div id="test2" class="test2" style="background: green;">우선순위테스트</div>
```

```css
#test1 { background: purple; }
.test1 { background: olive; }
#test2 { background: mediumpurple; }
.test2 { background: darkorange !important; }
```

```text
#test1 → rgb(128, 0, 128)   purple (아이디 > 클래스)
#test2 → rgb(255, 140, 0)   darkorange (!important > 인라인 green)
```

다만 2번에서 본 것처럼, 실제로는 선택자 하나가 아니라 **선택자 전체의 명시도**를 비교한다. 아이디 수, 클래스·속성·가상 클래스 수, 태그 수를 세어서 `(1, 0, 0)` 같은 점수로 앞자리부터 비교한다.

| 선택자 | (아이디, 클래스/속성/가상클래스, 태그) |
|--------|------|
| `div[class*=div]` | (0, 1, 1) |
| `#test1>h4` | (1, 0, 1) |
| `#test1 ul>li` | (1, 0, 2) |
| `#test2 p:not(:nth-child(odd))` | (1, 1, 1) |

점수까지 같으면 나중에 쓴 규칙이 이긴다. 그래서 "계급"만 외우면 2번 같은 상황(전부 같은 계급)을 설명할 수 없다. 우선순위는 **명시도 → 같으면 순서**, 이 두 단계로 기억하는 게 정확했다.

## 정리

- CSS 주석은 중첩되지 않는다. 안쪽 `*/`에서 바깥 주석이 끝나 버려서, 끄려던 규칙은 켜지고 다음 규칙은 무효가 됐다.
- CSS는 틀린 규칙을 에러 없이 버린다. 화면만 봐서는 알 수 없으니 적용된 규칙과 계산된 스타일을 직접 확인한다.
- 명시도가 같으면 나중 규칙이 이긴다. 속성 선택자 6개를 건 div 4개는 전부 마지막 규칙의 색이 됐다.
- `border`는 선 종류가 없으면 그려지지 않는다. `font` 축약형은 크기 뒤가 글꼴 이름이라 `60px bold`의 bold는 굵기가 아니다.
- `.class`는 class 값이 정확히 `class`인 요소만 고른다. 아이디는 한 문서에 하나만 쓴다.

## 더 학습하면 좋은 개념

- **캐스케이드(Cascade) 전체 순서** — 출처(브라우저 기본/작성자/사용자), `!important`, 명시도, 순서가 어떤 순서로 비교되는지가 우선순위의 전체 그림이다. `@layer`도 여기에 들어간다.
- **상속(Inheritance)** — `color`는 부모에서 자식으로 상속되지만 `border`, `background`는 안 된다. `* { color: red }`가 상속된 색보다 이기는 이유도 이 규칙에서 나온다.
- **`:is()`와 `:where()`** — 선택자를 묶는 가상 클래스다. `:where()`는 명시도가 0이라 덮어쓰기 쉬운 기본 스타일을 만들 때 쓴다.
- **개발자 도구의 Styles 패널** — 어떤 규칙이 이기고 어떤 규칙이 취소선으로 졌는지 바로 보여 준다. 이번 확인 과정을 클릭 몇 번으로 할 수 있다.

## 참고 자료

- [MDN - CSS selectors](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_selectors)
- [MDN - Specificity](https://developer.mozilla.org/en-US/docs/Web/CSS/Specificity)
- [MDN - Introducing the CSS Cascade](https://developer.mozilla.org/en-US/docs/Web/CSS/Cascade)
- [MDN - Comments (CSS)](https://developer.mozilla.org/en-US/docs/Web/CSS/Comments)
- [MDN - font (shorthand)](https://developer.mozilla.org/en-US/docs/Web/CSS/font)
- [MDN - border (shorthand)](https://developer.mozilla.org/en-US/docs/Web/CSS/border)
