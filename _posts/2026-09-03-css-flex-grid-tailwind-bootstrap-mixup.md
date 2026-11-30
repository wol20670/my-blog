---
layout: post
title: "Tailwind로 다시 만들었는데 카드가 세로로 쌓였다: Flex, Grid, 그리고 잘못 불러온 CSS"
date: 2026-09-03 12:34:00 +0900
description: "상품 카드를 Flexbox와 Grid로 배치하고, 호버 효과와 깜빡이는 배지를 직접 CSS로 만든 뒤 같은 화면을 Tailwind 클래스로 다시 만들었다. 직접 쓴 CSS는 카드 세 장이 가로로 놓였는데, Tailwind 버전은 세로로 쌓이고 썸네일이 화면 너비만큼 늘어났다. 페이지가 불러온 건 Tailwind가 아니라 Bootstrap CSS였다. .flex, .w-44는 Bootstrap에 없고 .border, .p-4는 같은 이름이 있어서 일부만 우연히 적용됐다는 걸 계산된 스타일로 확인했다."
categories: [Exploration]
tags: [css, flexbox, grid, tailwind]
---

## 들어가며

[선택자 글]({{ site.baseurl }}/posts/css-selector-comment-specificity-source-order/)과 같은 날 오전 후반에는 **배치**를 배웠다. 블록과 인라인, Flexbox, Grid로 상품 카드를 늘어놓고, 마지막에는 같은 카드를 Tailwind CSS 클래스로 다시 만들어서 비교했다.

수업 때는 Tailwind 버전 화면이 좀 이상하다고 느끼면서도 넘어갔다. 정리하면서 두 페이지를 브라우저로 열어 카드 위치와 계산된 스타일을 비교해 보니 이유가 분명했다.

> 확인 방법: 각 파일을 로컬 서버로 띄우고 Playwright로 열어서 `getBoundingClientRect()`와 `getComputedStyle()` 값을 읽었다.

## 블록과 인라인: display가 줄바꿈을 정한다

```html
<div class="box-block">div 입니다 — 자기 줄을 통째로 차지합니다</div>
<span class="box-inline">span 입니다 — 옆으로 붙습니다</span>
<span class="box-block-span">같은 span인데 자기 줄을 차지합니다</span>
<div class="box-inline-div">같은 div 인데 옆으로 붙습니다</div>
```

```css
.box-block-span { display: block; }
.box-inline-div { display: inline; }
```

`div`가 아래로 쌓이고 `span`이 옆으로 붙는 건 태그의 성질이 아니라 **기본 `display` 값**(`block`, `inline`)의 성질이다. `display`를 바꾸면 `span`도 자기 줄을 차지하고 `div`도 옆으로 붙는다. 이 생각이 Flex와 Grid로 이어진다. 둘 다 `display`의 값이다.

## Flexbox: 감싸는 상자에게 거는 한 줄 배치

```css
.card-list {
    display: flex;
    flex-direction: row;             /* 주축: 가로 */
    justify-content: space-between;  /* 주축 방향 정렬 */
    align-items: flex-start;         /* 교차축 방향 정렬 */
    gap: 20px;
    flex-wrap: wrap;                 /* 좁아지면 다음 줄로 */
}
```

수업 메모에서 강조한 건 `display: flex`를 **카드가 아니라 카드를 감싸는 상자**에 건다는 점이었다. 감싸는 상자가 플렉스 컨테이너, 안의 카드가 플렉스 아이템이 된다.

`align-items`의 기본값은 `stretch`라서 카드 높이가 전부 같아진다. 실습에서는 `flex-start`를 줘서 각 카드가 **자기 내용만큼만** 높이를 갖게 했다. 그래서 설명이 긴 첫 카드만 아래로 길어진다. 기본값을 알아야 "왜 카드 높이가 다 같지?" 혹은 "왜 하나만 길지?"를 설명할 수 있다.

## Grid: 칸을 먼저 그리고 넣기

```css
.grid-list {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
}
```

메모의 비교가 딱 맞았다. **플렉스는 "한 줄로 세우고 정렬", 그리드는 "칸을 그려 두고 칸에 넣기".** `repeat(3, 1fr)`은 남은 공간을 1:1:1로 나눈 3열이다. 행 수는 정하지 않아도 아이템 6개면 2행이 자동으로 생긴다.

## 직접 쓴 CSS: 호버와 애니메이션

다음 시간에는 카드에 움직임을 넣었다. `style.css`의 주석 몇 개가 핵심이었다.

```css
.card {
    /* transition은 :hover가 아니라 "원래 규칙"에 쓴다.
       여기 써야 마우스를 뗄 때도 부드럽게 돌아온다 */
    transition: all 0.3s;
}

/* .card:hover 는 붙여 쓴다.
   공백을 넣으면(.card :hover) 카드 "안쪽" 요소를 가리키는 완전히 다른 뜻이 된다 */
.card:hover {
    /* 자리는 그대로 두고 그림만 움직인다 — 옆 카드가 비켜주지 않는다 */
    transform: translate(0, -8px) scale(1.05);
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.12);
}
```

`transform`은 레이아웃이 끝난 뒤 **그림만** 옮긴다. 그래서 카드가 1.05배로 커져도 옆 카드가 밀려나지 않는다. `width`를 키웠다면 옆 카드가 밀려났을 것이다. 배지는 `@keyframes blink`로 0%·50%·100% 색을 정해서 깜빡이게 했다.

이 페이지(`06_before_tailwind.html`)를 열어 측정한 결과는 의도 그대로였다.

```text
main display: flex
카드 위치(x,y): 184,71 / 414,71 / 644,71   ← 가로로 3장
카드 padding: 16px, border-radius: 8px
썸네일 너비: 176px
```

## 발견: Tailwind 버전은 Tailwind를 불러오지 않았다

같은 화면을 Tailwind 클래스로 다시 쓴 `07_after_tailwind.html`이다.

```html
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.8/dist/css/bootstrap.min.css" rel="stylesheet" ...>
...
<main class="flex justify-center gap-5">
  <div class="bg-white border border-gray-200 rounded-lg p-4 transition hover:bg-gray-50 hover:-translate-y-2 hover:scale-105 hover:shadow-lg">
    <div class="w-44 h-28 bg-gray-200 rounded"></div>
    ...
```

클래스는 Tailwind인데, `<head>`가 불러온 건 **Bootstrap** CSS였다. 페이지 맨 위에 Bootstrap 버튼 예제(`btn btn-primary` 등)를 붙여 보던 흔적이 남아 있었다. 그 버튼들은 Bootstrap 덕분에 예쁘게 나오니, 페이지 전체가 "CSS 프레임워크가 적용된 것처럼" 보였다.

측정해 보니 이랬다.

```text
불러온 스타일시트: bootstrap.min.css (규칙 1297개)
main display: block                         ← flex가 아님
카드 위치(x,y): 0,107 / 0,270 / 0,408         ← 세로로 쌓임
카드 padding: 24px, border-radius: 0px
카드 border: 1px solid rgb(222, 226, 230)
썸네일 너비: 987px                            ← 화면 너비만큼
```

Bootstrap 스타일시트에 해당 클래스 규칙이 있는지 하나씩 찾아봤다.

| 클래스 | Bootstrap에 있나 | 결과 |
|--------|------------------|------|
| `flex`, `justify-center` | 없음 | 가로 배치 안 됨 (Bootstrap은 `d-flex`) |
| `gap-5` | 있음 | 하지만 `display: flex`가 아니라 효과 없음 |
| `w-44`, `text-2xl`, `font-bold`, `bg-red-600`, `text-red-700`, `rounded-lg`, `rounded-full` | 없음 | 무시됨 |
| `border`, `rounded`, `bg-white`, `text-white`, `mb-4`, `mt-2`, `shadow-lg` | **있음** | 우연히 적용 |
| `p-4` | **있음** | 적용은 되는데 Tailwind 16px가 아니라 Bootstrap **24px** |
| `hover:…` | 없음 | 호버 효과 전부 없음 |

두 프레임워크가 `border`, `p-4`, `mb-4` 같은 **이름을 우연히 공유**해서 일부는 적용되고, 나머지는 조용히 무시됐다. 그래서 "완전히 깨진" 화면이 아니라 "어딘가 이상한" 화면이 됐다. 클래스 이름은 그냥 문자열이다. 그 이름의 규칙을 정의한 CSS가 없으면 브라우저는 아무 일도 하지 않고, 에러도 내지 않는다. [선택자 글]({{ site.baseurl }}/posts/css-selector-comment-specificity-source-order/)의 `.class` 선택자와 같은 이야기다.

같은 클래스라도 프레임워크마다 값이 다르다는 점도 눈에 띈다. `p-4`가 Bootstrap에서는 1.5rem(24px), Tailwind에서는 1rem(16px)이다. 이름이 같다고 같은 스타일이 아니다.

### 고친다면

Bootstrap `<link>`를 빼고 Tailwind를 불러와야 한다. 학습용으로는 Tailwind의 Play CDN 스크립트를 쓴다(예시 코드, 이번에 실행해 보지는 않았다).

```html
<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>
```

Play CDN은 브라우저에서 클래스를 읽어 CSS를 그때그때 만들어 주는 방식이라 개발·학습용이다. 실제 프로젝트에서는 빌드 도구로 사용한 클래스만 담은 CSS 파일을 만든다.

## 직접 CSS vs 유틸리티 클래스

두 파일을 나란히 놓으면 Tailwind의 생각이 보인다.

| | 직접 쓴 CSS (`06`) | Tailwind (`07`) |
|---|---|---|
| 스타일 위치 | `style.css`의 `.card` 규칙 | HTML의 `class` 속성 |
| 호버 | `.card:hover { transform: ... }` | `hover:-translate-y-2 hover:scale-105` |
| 이름 짓기 | `.card`, `.thumb`, `.badge`를 직접 정함 | 이미 정해진 이름 조합 |
| 빠진 것 | — | `@keyframes blink` 배지 애니메이션은 클래스 하나로 옮겨지지 않았음 |

유틸리티 클래스는 "이 요소의 스타일"을 HTML 한 곳에서 다 보여 준다. 대신 **그 클래스들을 정의하는 CSS가 실제로 로딩됐는지**에 전부 기대고 있다. 이번처럼 다른 프레임워크를 불러오면 일부만 맞아떨어져서 더 헷갈린다.

## 정리

- `div`/`span`의 차이는 기본 `display` 값의 차이다. Flex와 Grid도 `display`의 값이다.
- Flex는 감싸는 상자에 건다. `align-items` 기본값 `stretch`는 높이를 맞추고, `flex-start`는 내용만큼 둔다.
- Grid는 `grid-template-columns`로 칸을 먼저 그린다. 행은 아이템 수로 자동으로 정해진다.
- `transform`은 그림만 움직여서 옆 요소가 밀리지 않는다. `transition`은 원래 규칙에 쓴다.
- Tailwind 클래스를 쓴 페이지가 Bootstrap을 불러와서, 카드가 세로로 쌓이고 일부 클래스만 다른 값으로 적용됐다. 클래스 이름은 정의한 CSS가 없으면 조용히 무시된다.

## 더 학습하면 좋은 개념

- **`flex: 1`과 `flex-basis`/`flex-grow`/`flex-shrink`** — 아이템이 남는 공간을 어떻게 나눠 갖는지 정하는 속성들이다. 카드 너비를 같게 맞추는 다음 단계다.
- **`grid-template-columns: repeat(auto-fill, minmax(200px, 1fr))`** — 미디어 쿼리 없이 화면 너비에 따라 열 수가 자동으로 바뀌는 그리드다.
- **Tailwind의 빌드 방식과 콘텐츠 스캔** — 실제 프로젝트에서 Tailwind가 HTML을 읽어 사용한 클래스만 CSS로 만드는 과정이다. 동적으로 만든 클래스 이름이 왜 적용되지 않는지도 여기서 이해된다.
- **CSS 프레임워크 비교(Bootstrap vs Tailwind)** — 미리 만든 컴포넌트(`btn`, `card`)를 주는 방식과, 작은 유틸리티를 조합하는 방식의 차이다.

## 참고 자료

- [MDN - Basic concepts of flexbox](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_flexible_box_layout/Basic_concepts_of_flexbox)
- [MDN - Basic concepts of grid layout](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout/Basic_concepts_of_grid_layout)
- [MDN - transform](https://developer.mozilla.org/en-US/docs/Web/CSS/transform)
- [Tailwind CSS - Play CDN](https://tailwindcss.com/docs/installation/play-cdn)
- [Bootstrap 5.3 - Spacing utilities](https://getbootstrap.com/docs/5.3/utilities/spacing/)
